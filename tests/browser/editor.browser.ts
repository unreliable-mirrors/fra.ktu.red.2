import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { AVAILABLE_MODULATORS, AVAILABLE_SHADERS } from "fra.ktu.red-component/dist/helpers/layers.js";
import { completeScene } from "fra.ktu.red-component/dist/helpers/old_files.js";
import { CAMERAS, Editor, FIXTURES, isFirefox, start, stop, type Picture, type Scene } from "./harness";

beforeAll(start, 30_000);
afterAll(stop, 30_000);

const names = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".red"))
  .map((file) => file.slice(0, -4));
const read = (name: string) => readFileSync(`${FIXTURES}/${name}.red`, "utf8");
const parse = (name: string): Scene => JSON.parse(read(name));
/** As it is saved again: with the fields that were added since, and otherwise the same. */
const completed = (scene: Scene): Scene => {
  const saved = structuredClone(scene);
  completeScene(saved as any);
  return saved;
};

/** A test in a tab of its own, which ends by checking that the page reported no errors. */
function inEditor(name: string, run: (editor: Editor) => Promise<void>, start: typeof test = test.concurrent) {
  start(
    name,
    async () => {
      const editor = await Editor.open();
      try {
        await run(editor);
        expect(editor.errors).toEqual([]);
      } finally {
        await editor.close();
      }
    },
    120_000,
  );
}

/**
 * For a test that records a video. That happens while the scene plays, and beside other tests a slow computer leaves out most
 * of it. So nothing else runs meanwhile.
 */
const inEditorAlone: typeof inEditor = (name, run) => inEditor(name, run, test.serial);

/** In the middle of a frame of a video, as a time that is just between two can be either. */
const during = (frame: number) => (frame + 0.5) / 30;

/** Noise comes out differently for a few pixels, as its coordinates are rounded differently. */
const SAME = 0.005;

describe("saved files", () => {
  test("there is one for each shader and modulator of the library", () => {
    const types = (prefix: string) => names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
    expect(types("shader_").sort()).toEqual([...AVAILABLE_SHADERS].sort());
    expect(types("modulator_").sort()).toEqual([...AVAILABLE_MODULATORS].sort());
    for (const type of AVAILABLE_SHADERS) {
      const scene = parse(`shader_${type}`);
      expect(scene.shaders.map((shader) => shader.type)).toEqual([type]);
      expect(scene.layers.at(-1).shaders.map((shader: any) => shader.type)).toEqual([type]);
    }
    for (const type of AVAILABLE_MODULATORS) {
      expect(parse(`modulator_${type}`).modulators.map((modulator) => modulator.type)).toEqual([type]);
    }
  });

  for (const name of names) {
    inEditor(`${name}: opens, exports what the preview shows, and saves the same`, async (editor) => {
      const scene = parse(name);
      await editor.openFile(read(name));
      await editor.picturesDrawn(scene);
      await editor.stopPlayback();

      const exported = await editor.exportFrame();
      const preview = exported.seen;
      expect(exported.name).toBe(`${scene.name}.png`);
      expect([exported.width, exported.height]).toEqual([scene.width, scene.height]);
      expect([preview.width, preview.height]).toEqual([scene.width, scene.height]);
      expect(preview.differs(exported)).toBeLessThan(SAME);

      const saved = await editor.save();
      expect(saved.name).toBe(`${scene.name}.red`);
      expect(saved.scene).toMatchObject(scene);
      expect(saved.scene).toEqual(completed(scene));
      await editor.openFile(saved.text);
      expect((await editor.save()).scene).toEqual(saved.scene);
    });
  }

  inEditor("the pictures of an old file show", async (editor) => {
    const old = await show(editor, parse("old_picture"));
    await editor.load();
    expect(old.differs(await show(editor, parse("picture")))).toBe(0);
  });

  inEditor("Posterize in an old file looks as before", async (editor) => {
    const scene = parse("old_posterize");
    const old = await show(editor, scene);
    scene.layers[1].shaders[0].threshold = 0.5;
    await editor.load();
    expect(old.differs(await show(editor, scene))).toBeLessThan(SAME);
  });

  inEditor("Bichromatic Split in an old file looks as before, and undo brings that back (#22)", async (editor) => {
    const scene = parse("old_bichromatic_split");
    const old = await show(editor, scene);
    const [shader] = scene.shaders;
    await editor.page.click("shaders-panel shader-item .title");
    await editor.set("shaders-panel", "steps", "3");
    await editor.frames();
    const inSteps = await editor.preview();
    expect(inSteps.differs(old)).toBeGreaterThan(0.1);
    await editor.page.$$eval("shaders-panel .settings > div", (rows) =>
      rows.find((row) => row.firstElementChild?.textContent?.trim() === "flatColors:")!.querySelector("input")!.click(),
    );
    await editor.frames();
    expect((await editor.preview()).colours()).toBeLessThan(inSteps.colours());
    expect((await editor.save()).scene.shaders[0]).toEqual({ ...shader, steps: 3, flatColors: true });
    await editor.click("Undo");
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(old)).toBe(0);
    expect((await editor.save()).scene.shaders[0]).toEqual({ ...shader, steps: 0, flatColors: false });
  });

  inEditor("opening the same file again shows it without the edits, and it can be edited", async (editor) => {
    const scene = parse("picture");
    const move = async () => {
      await editor.page.click("layer-item .title");
      await editor.set("layers-panel", "panX", "0.9");
      await editor.frames();
      return editor.preview();
    };
    const original = await show(editor, scene);
    const moved = await move();
    expect(moved.differs(original)).toBeGreaterThan(0.1);
    const again = await show(editor, scene);
    expect(again.differs(original)).toBe(0);
    expect((await editor.save()).scene).toEqual(completed(scene));
    expect((await move()).differs(moved)).toBe(0);
  });

  inEditor("a file keeps its assignments over a scene with a modulator of the same name", async (editor) => {
    const scene = (id: number, valueA: number) => {
      const scene = parse("modulator_ring");
      const [ring] = scene.modulators;
      Object.assign(ring, { id, valueA, signaledFields: {} });
      scene.layers.at(-1).signaledFields = { panX: `modulator.${ring.name}` };
      return scene;
    };
    const opened = scene(2, 0.9);
    const alone = await show(editor, opened);
    await editor.load();
    await show(editor, scene(1, 0.2));
    const over = await show(editor, opened);
    expect((await editor.save()).scene).toEqual(completed(opened));
    expect(over.differs(alone)).toBe(0);
  });
});

/** Opens a file and waits until it is drawn, at time 0. */
async function show(editor: Editor, scene: Scene): Promise<Picture> {
  await editor.openFile(JSON.stringify(scene));
  await editor.picturesDrawn(scene);
  await editor.stopPlayback();
  return editor.preview();
}

describe("working", () => {
  inEditor("New File, paste a picture, add a shader, undo and redo", async (editor) => {
    await show(editor, parse("shader_negative"));
    await editor.newFile();
    await editor.frames();
    expect(await editor.layers()).toHaveLength(1);
    const empty = await editor.preview();
    expect([empty.width, empty.height]).toEqual([604, 1072]);
    expect(empty.at(302, 536)).toEqual([0, 0, 0, 255]);

    await editor.pastePicture(302, 536);
    const picture = await editor.preview();
    // The gradient is dark on the left and light on the right, with the first circle red.
    expect(picture.at(10, 300)[0]).toBeLessThan(20);
    expect(picture.at(594, 300)[0]).toBeGreaterThan(235);
    expect(picture.at(302, 134)).toEqual([255, 0, 0, 255]);

    await editor.click("negative", "shaders-panel");
    await editor.frames();
    const negative = await editor.preview();
    expect(negative.at(302, 134)).toEqual([0, 255, 255, 255]);
    expect(await editor.history()).toEqual(["AddShader", "LoadFile", "AddLayer"]);

    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(picture)).toBe(0);
    await editor.click("Redo");
    await editor.frames();
    expect((await editor.preview()).differs(negative)).toBe(0);
    for (let i = 0; i < 3; i++) await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(empty)).toBe(0);
    expect(await editor.layers()).toHaveLength(1);
  });

  // Not in others, where it could change what the user of this computer has copied.
  const inFirefox: typeof inEditor = (name, run) => inEditor(name, run, isFirefox ? test.serial : test.skip);
  inFirefox("a copied picture is pasted with Ctrl+V", async (editor) => {
    await editor.page.evaluate(() => {
      const copy = async () => {
        const canvas = new OffscreenCanvas(302, 536);
        const context = canvas.getContext("2d")!;
        context.fillStyle = "red";
        context.fillRect(0, 0, 302, 536);
        await navigator.clipboard.write([new ClipboardItem({ "image/png": await canvas.convertToBlob() })]);
        (window as any).copied = true;
      };
      document.addEventListener("pointerdown", copy, { once: true });
    });
    await editor.page.click("#stop");
    await editor.page.waitForFunction(() => (window as any).copied);
    await editor.page.keyboard.down("Control");
    await editor.page.keyboard.press("v");
    await editor.page.keyboard.up("Control");
    await editor.pictureDrawn("302x536");
    expect((await editor.preview()).at(302, 536)).toEqual([255, 0, 0, 255]);
    expect(await editor.history()).toEqual(["LoadFile", "AddLayer"]);
  });

  inEditor("Export Frame shows a moving scene as it stands", async (editor) => {
    const start = await show(editor, parse("modulator_lfo"));
    for (let i = 0; i < 5; i++) await editor.page.click("#skip-next");
    await editor.frames();
    const later = await editor.preview();
    expect(later.differs(start)).toBeGreaterThan(0.1);
    expect(later.differs(await editor.exportFrame())).toBe(0);
  });

  inEditor("Export Frame leaves the history and redo alone", async (editor) => {
    await editor.pastePicture(48, 64);
    await editor.click("negative", "shaders-panel");
    await editor.click("Undo");
    await editor.exportFrame();
    expect(await editor.history()).toEqual(["LoadFile", "AddLayer"]);
    expect(await editor.page.$$(".history-item.redo")).toHaveLength(1);
  });

  // The library has one list of shaders for layers and one for the whole scene. A shader in only one of them fails here.
  inEditor("a shader looks the same on a picture that fills the scene and on the whole scene", async (editor) => {
    const scene = parse("shader_bichromatic_split");
    scene.shaders = [];
    const onLayer = await show(editor, scene);
    expect(onLayer.colours()).toBeGreaterThan(1);
    scene.shaders = scene.layers[1].shaders;
    scene.layers[1].shaders = [];
    await editor.load();
    expect(onLayer.differs(await show(editor, scene))).toBeLessThan(SAME);
  });

  inEditor("one button hides and shows all shaders of a layer (#28)", async (editor) => {
    const scene = parse("shader_negative");
    const layer = scene.layers[1];
    layer.shaders.push({ ...layer.shaders[0], type: "pixelate", name: "pixelate", id: 9001, pixelSize: 40 });
    const withShaders = await show(editor, scene);
    await editor.page.click(`layer-item:nth-child(1) .title`);
    const button = "toggle-layer-shaders-button span";
    await editor.page.click(button);
    await editor.frames();
    const without = await editor.preview();
    expect(without.differs(withShaders)).toBeGreaterThan(0.1);
    expect((await editor.save()).scene.layers[1].shaders.map((shader: any) => shader.visible)).toEqual([false, false]);
    await editor.page.click(button);
    await editor.frames();
    expect((await editor.preview()).differs(withShaders)).toBe(0);
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(without)).toBe(0);
  });

  for (const on of ["a layer", "the scene"]) {
    /** The scene of this file with its shader only there, and what selects and hides that shader. */
    const only = async (editor: Editor, name: string, ofLayer: object = {}, ofShader: object = {}) => {
      const scene = parse(name);
      const [, layer] = scene.layers;
      for (const shader of [...scene.shaders, ...layer.shaders]) Object.assign(shader, ofShader);
      if (on === "a layer") scene.shaders = [];
      else layer.shaders = [];
      Object.assign(layer, ofLayer);
      const without = structuredClone(scene);
      without.shaders = without.layers[1].shaders = [];
      const plain = await show(editor, without);
      await editor.load();
      const shown = await show(editor, scene);
      if (on === "a layer") await editor.page.click("layer-item:nth-child(1) .title");
      const panel = on === "a layer" ? "layers-panel" : "shaders-panel";
      return { plain, shown, toggle: () => editor.page.click(`${panel} shader-item .icons span:nth-child(3)`) };
    };

    inEditor(`a hidden shader on ${on} is as if it weren't there, in an export and after undo too (#125)`, async (editor) => {
      const { plain, shown, toggle } = await only(editor, "shader_rainbow_halo");
      expect(shown.differs(plain)).toBeGreaterThan(0.1);
      await toggle();
      await editor.frames();
      const exported = await editor.exportFrame();
      expect(exported.seen.differs(plain)).toBe(0);
      expect(exported.differs(plain)).toBe(0);
      await editor.click("Undo");
      await editor.frames();
      expect((await editor.preview()).differs(shown)).toBe(0);
      await editor.click("Redo");
      await editor.frames();
      expect((await editor.preview()).differs(plain)).toBe(0);
    });

    inEditor(`an Onion Skin on ${on} that is shown again begins without copies, and gets new ones (#125)`, async (editor) => {
      const moving = { scale: 0.3, signaledFields: { panX: "scene.elapsedRatio" } };
      const { toggle } = await only(editor, "shader_onion_skin", moving, { front: true });
      await editor.takeOverClock();
      const play = async () => {
        await editor.page.click("#play-pause");
        await editor.pass(1500, 30);
        await editor.page.click("#play-pause");
        await editor.pass(1, 1);
        return editor.preview();
      };
      const withCopies = await play();
      await toggle();
      await editor.pass(1, 1);
      const hidden = await editor.preview();
      expect(hidden.differs(withCopies)).toBeGreaterThan(0.02);
      await editor.click("Undo");
      await editor.pass(1, 1);
      expect((await editor.preview()).differs(hidden)).toBe(0);
      const later = await play();
      await toggle();
      await editor.pass(1, 1);
      expect((await editor.preview()).differs(later)).toBeGreaterThan(0.02);
    });
  }

  // Two flashes per second and 30 frames: one in every 15 frames, and it begins half a frame before number 8.
  inEditorAlone("a strobe flashes in the same frames of the preview, a sequence, a GIF and a video", async (editor) => {
    const scene = parse("shader_strobe");
    scene.layers[1].shaders = [];
    const plain = await show(editor, { ...scene, shaders: [] });
    await editor.load();
    expect((await show(editor, { ...scene, duration: 1 })).differs(plain)).toBe(0);
    const isFlash = (picture: Picture) => picture.colours() === 1 && picture.at(48, 64).join() === "255,255,255,255";
    const flashing = (frame: number) => frame % 15 >= 8;

    const sequence = await editor.exportSequence();
    expect(sequence.map(isFlash)).toEqual(sequence.map((_, frame) => flashing(frame)));
    expect(sequence.filter((picture) => picture.differs(plain) === 0)).toHaveLength(16);

    const { count, pictures } = await editor.exportGif();
    expect(count).toBe(30);
    // The first, middle and last one.
    expect(pictures.map(isFlash)).toEqual([0, 15, 29].map(flashing));

    const isLight = (picture: Picture) => picture.at(4, 4)[0]! > 200;
    const frames = [0, 7, 8, 14, 15, 22, 23, 29];
    expect((await editor.exportVideo(...frames.map(during))).map(isLight)).toEqual(frames.map(flashing));

    // Recorded while it plays, a busy computer leaves frames out: even a whole flash, but not all of them.
    const [first, ...later] = await editor.recordVideo(0, 0.3, 0.4, 0.5, 0.8, 0.9, 1, 60);
    expect(isLight(first!)).toBe(false);
    expect(later.some(isLight)).toBe(true);

    await editor.takeOverClock();
    await editor.page.click("#play-pause");
    // To the middle of each half.
    for (const [ms, flash] of [[125, false], [250, true], [250, false], [250, true]] as const) {
      await editor.pass(ms, 60);
      expect(isFlash(await editor.preview())).toBe(flash);
    }
  });

  // The noise is another one in each frame, so a frame at any other time differs a lot.
  inEditorAlone("a VHS is the same in the frames of the preview, a sequence and a video, and other values can be undone (#130)", async (editor) => {
    const scene = { ...parse("shader_vhs"), duration: 1 };
    const seen = await show(editor, scene);
    const sequence = await editor.exportSequence();
    expect(sequence).toHaveLength(30);
    expect(sequence[0]!.differs(seen)).toBeLessThan(SAME);
    for (const frame of [1, 7, 15, 29]) {
      expect(sequence[frame]!.differs(sequence[frame - 1]!)).toBeGreaterThan(0.1);
    }

    // Its colours are rounded and in blocks, but its noise is that of the same frame and no other.
    const distance = (a: Picture, b: Picture) => {
      let sum = 0;
      for (let y = 0; y < a.height; y++) {
        for (let x = 0; x < a.width; x++) {
          const [first, second] = [a.at(x, y), b.at(x, y)];
          sum += Math.abs(first[1]! - second[1]!);
        }
      }
      return sum;
    };
    const frames = [0, 7, 15, 29];
    const video = await editor.exportVideo(...frames.map(during));
    video.forEach((picture, i) => {
      const distances = sequence.map((other) => distance(picture, other));
      expect(distances.indexOf(Math.min(...distances))).toBe(frames[i]!);
    });

    await editor.page.click("shaders-panel shader-item .title");
    for (const [field, value] of Object.entries({ colourBleed: 2, wobble: 0, trackingSize: 0, trackingSpeed: -1.5, noise: 0, softness: 0 })) {
      await editor.set("shaders-panel", field, String(value));
      await editor.frames();
      expect((await editor.save()).scene.shaders[0][field]).toBe(value);
      await editor.click("Undo");
      await editor.frames();
      expect((await editor.preview()).differs(seen)).toBeLessThan(SAME);
      expect((await editor.save()).scene.shaders[0]).toEqual(scene.shaders[0]);
    }
  });

  inEditor("each other value of Edges shows, and can be undone (#132)", async (editor) => {
    const scene = parse("shader_edges");
    // On nothing, the smooth sides of the lines build up while they are shown.
    scene.shaders[0].background = "colour";
    const seen = await show(editor, scene);

    await editor.page.click("shaders-panel shader-item .title");
    const change = async (field: string, value: string | number, set: () => Promise<unknown>) => {
      await set();
      await editor.frames();
      expect((await editor.save()).scene.shaders[0][field]).toBe(value);
      expect((await editor.preview()).differs(seen)).toBeGreaterThan(SAME);
      await editor.click("Undo");
      await editor.frames();
      expect((await editor.preview()).differs(seen)).toBeLessThan(SAME);
      expect((await editor.save()).scene.shaders[0]).toEqual(scene.shaders[0]);
    };
    for (const [field, value] of Object.entries({ threshold: 0.9, smoothing: 12, thickness: 8 })) {
      await change(field, value, () => editor.set("shaders-panel", field, String(value)));
    }
    await change("background", "picture", () => editor.click("picture", "shaders-panel"));
  });

  inEditorAlone("a Xerox has the same dirt in the preview, a sequence and a video, and other values can be undone (#135)", async (editor) => {
    const scene = { ...parse("shader_xerox"), duration: 1 };
    // Six turns of five frames each.
    scene.shaders = [{ ...scene.shaders[0], newDirt: 6, dirt: 2, drag: 1 }];
    scene.layers.at(-1).shaders = [];
    const seen = await show(editor, scene);
    const sequence = await editor.exportSequence();
    expect(sequence).toHaveLength(30);
    expect(sequence[0]!.differs(seen)).toBeLessThan(SAME);
    expect(sequence[4]!.differs(sequence[0]!)).toBe(0);
    expect(sequence[14]!.differs(sequence[10]!)).toBe(0);
    for (const frame of [5, 10, 15, 20, 25]) {
      expect(sequence[frame]!.differs(sequence[frame - 1]!)).toBeGreaterThan(0.02);
    }

    // Its colours are rounded, but it is nearest to the frames of the same turn.
    const distance = (a: Picture, b: Picture) => {
      let sum = 0;
      for (let y = 0; y < a.height; y++) {
        for (let x = 0; x < a.width; x++) {
          sum += Math.abs(a.at(x, y)[1]! - b.at(x, y)[1]!);
        }
      }
      return sum;
    };
    const frames = [2, 12, 27];
    const video = await editor.exportVideo(...frames.map(during));
    video.forEach((picture, i) => {
      const distances = [2, 7, 12, 17, 22, 27].map((frame) => distance(picture, sequence[frame]!));
      expect(distances.indexOf(Math.min(...distances))).toBe(Math.floor(frames[i]! / 5));
    });

    await editor.page.click("shaders-panel shader-item .title");
    for (const [field, value] of Object.entries({ generations: 2.5, exposure: 0.7, drag: 0, toner: 1, dirt: 0, newDirt: 0 })) {
      await editor.set("shaders-panel", field, String(value));
      await editor.frames();
      expect((await editor.save()).scene.shaders[0][field]).toBe(value);
      await editor.click("Undo");
      await editor.frames();
      expect((await editor.preview()).differs(seen)).toBeLessThan(SAME);
      expect((await editor.save()).scene.shaders[0]).toEqual(scene.shaders[0]);
    }
  });

  inEditor("an Engraving is drawn on a layer and on the scene, and other values are saved, opened and undone (#133)", async (editor) => {
    const scene = parse("shader_engraving");
    const seen = await show(editor, scene);
    await editor.page.click("shaders-panel shader-item .title");
    const numbers = { spacing: 12, angle: -70, curve: -1.5, contrast: 3, crossThreshold: 0.2 };
    for (const [field, value] of Object.entries(numbers)) {
      await editor.set("shaders-panel", field, String(value));
      await editor.frames();
      const { scene: changed } = await editor.save();
      expect(changed.shaders[0][field]).toBe(value);
      const drawn = await editor.preview();
      expect((await show(editor, changed)).differs(drawn)).toBeLessThan(SAME);
      await show(editor, scene);
      await editor.page.click("shaders-panel shader-item .title");
      await editor.set("shaders-panel", field, String(value));
      await editor.click("Undo");
      await editor.frames();
      expect((await editor.preview()).differs(seen)).toBeLessThan(SAME);
      expect((await editor.save()).scene.shaders[0]).toEqual(scene.shaders[0]);
    }
  });

  // The picture arrives when its layer is gone.
  inEditor("New File while a picture is still loading", async (editor) => {
    const newFileAsSoonAsOpened = editor.page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          new MutationObserver((_, observer) => {
            if (document.querySelectorAll("layer-item").length < 2) return;
            observer.disconnect();
            document.querySelector<HTMLElement>("new-state-button button")!.click();
            resolve();
          }).observe(document.querySelector("#uiContainer")!, { childList: true, subtree: true });
        }),
    );
    await editor.openFile(read("picture"), null);
    await newFileAsSoonAsOpened;
    await editor.page.waitForFunction(() => document.querySelectorAll("layer-item").length === 1);
    // The next picture is only drawn after the first has arrived.
    await editor.pastePicture(40, 30);
  });

  inEditor("a layer covers a picture below it, although the picture loads later", async (editor) => {
    const scene = parse("picture");
    scene.layers.push({ ...scene.layers[0], id: 1, name: "cover", color: "#ff00ff" });
    const preview = await show(editor, scene);
    expect(preview.colours()).toBe(1);
    expect(preview.at(0, 0)).toEqual([255, 0, 255, 255]);
  });

  inEditor("a file with a large picture is saved whole", async (editor) => {
    const scene = parse("picture");
    // More than the 2 MB that browsers allow for an address, as Save File puts the file into one.
    scene.assets.large = "data:image/png;base64," + "A".repeat(3_000_000);
    await editor.openFile(JSON.stringify(scene));
    expect((await editor.save()).scene).toEqual(completed(scene));
  });
});

const SCENE_SIGNALS = ["width", "height", "mouseX", "mouseY", "elapsedTime", "elapsedRatio"].map((name) => `scene.${name}`);

describe("New File and Open File over a scene with something in it (#24)", () => {
  inEditor("New File removes a modulator, also from Signals", async (editor) => {
    await show(editor, parse("modulator_lfo"));
    await editor.newFile();
    await editor.frames();
    expect(await editor.signals()).toEqual(SCENE_SIGNALS);
    expect(await editor.page.$$("modulator-item")).toHaveLength(0);
    expect(await editor.layers()).toHaveLength(1);
    await editor.newFile();
    await editor.click("lfo", "modulators-panel");
    await editor.frames();
    expect(await editor.signals()).toEqual([...SCENE_SIGNALS, "modulator.lfo_1"]);
  });

  inEditor("opening a file replaces the modulators, and the new ones run", async (editor) => {
    await show(editor, parse("modulator_ring"));
    const start = await show(editor, parse("modulator_lfo"));
    expect(await editor.signals()).toEqual([...SCENE_SIGNALS, "modulator.lfo_2"]);
    expect(await editor.page.$$eval("modulator-item .title", (titles) => titles.map((title) => title.textContent))).toEqual(["lfo_2"]);
    for (let i = 0; i < 5; i++) await editor.page.click("#skip-next");
    await editor.frames();
    expect((await editor.preview()).differs(start)).toBeGreaterThan(0.1);
  });

  // Its settings are drawn too when something is selected, and those of a shader on a layer are inside two items.
  const selected = {
    "a layer": ["shader_negative", "layers-panel layer-item:first-child .title"],
    "a shader on a layer": ["shader_mask_to", "layers-panel shader-item .title"],
    "a shader on the scene": ["shader_mask_to", "shaders-panel shader-item .title"],
    "a modulator": ["modulator_lfo", "modulators-panel modulator-item .title"],
  } as const;
  for (const [thing, [file, title]] of Object.entries(selected)) {
    inEditor(`with ${thing} selected`, async (editor) => {
      const select = async () => {
        await show(editor, parse(file));
        if (title.includes("layers-panel shader-item")) await editor.page.click("layers-panel layer-item:first-child .title");
        await editor.page.click(title);
        await editor.page.waitForSelector(`${title.split(" ")[0]} .active .settings`);
      };
      await select();
      await editor.newFile();
      await editor.frames();
      expect(await editor.layers()).toHaveLength(1);
      expect(await editor.page.$$("shader-item, modulator-item, #uiContainer .settings")).toHaveLength(0);

      await select();
      const scene = parse("modulator_ring");
      await show(editor, scene);
      expect(await editor.layers()).toEqual(scene.layers.map((layer) => layer.name).reverse());
      expect(await editor.page.$$("shader-item, #uiContainer .settings")).toHaveLength(0);
      expect((await editor.save()).scene).toEqual(completed(scene));
    });
  }
});

/** What is in the database: the names of the sessions, and the sizes of the media. */
const stored = (editor: Editor) =>
  editor.page.evaluate(async () => {
    const result = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await result(indexedDB.open("fraktured-autosave"));
    const all = (store: string) => result(db.transaction(store).objectStore(store).getAll());
    const names = (await all("sessions")).map(({ scene }) => JSON.parse(scene).name as string);
    const media = (await all("media")).map((content: string) => content.length);
    db.close();
    return { names: names.sort(), media };
  });

/** Waits until the first session of a visitor is stored. */
const isStored = async (editor: Editor, name: string) => {
  await editor.page.waitForFunction(async () => (await indexedDB.databases()).length > 0);
  while (!(await stored(editor)).names.includes(name)) await Bun.sleep(50);
};

describe("the autosave", () => {
  const restore = async (editor: Editor, name: string) => {
    // With two tabs: one that isn't shown can't be clicked.
    await editor.page.bringToFront();
    // Found and clicked in one step: the panel is drawn again when a save ends.
    await editor.page.waitForFunction(() => {
      const button = document.querySelector<HTMLElement>(".restore-session-row button");
      button?.click();
      return !!button;
    });
    await editor.page.waitForFunction(
      (name) => document.querySelector<HTMLInputElement>("#file-info-panel input")?.value === name,
      {},
      name,
    );
  };

  // More than the 5 MB of localStorage, where the autosave was before.
  inEditor("a scene over 5 MB survives a reload right after an edit", async (editor) => {
    await editor.pastePicture(1500, 1500, true);
    await editor.setInfo("Name", "large");
    const { scene, text } = await editor.save();
    expect(text.length).toBeGreaterThan(5_242_880);
    await editor.load();
    expect(await editor.layers()).toHaveLength(1);
    await restore(editor, "large");
    expect((await editor.save()).scene).toEqual(scene);

    // The next session has the same picture, which is stored once.
    await editor.setInfo("Name", "next");
    await editor.load();
    await editor.page.waitForSelector(".restore-session-row");
    const { names, media } = await stored(editor);
    expect(names).toEqual(["large", "next"]);
    expect(media).toHaveLength(1);
  });

  // Now and then it does so with the first save, or one after a pause, also when it is committed.
  inEditor("the first edit survives a reload though the browser drops the save", async (editor) => {
    await editor.page.evaluate(() => {
      IDBTransaction.prototype.commit = function () {
        this.abort();
      };
    });
    await editor.pastePicture(48, 64);
    await editor.setInfo("Name", "first");
    const { scene } = await editor.save();
    await editor.load();
    await restore(editor, "first");
    expect((await editor.save()).scene).toEqual(scene);
  });

  inEditor("New File keeps the last session, also with a large picture", async (editor) => {
    await editor.pastePicture(1300, 1300, true);
    const { scene } = await editor.save();
    await editor.newFile();
    expect(await editor.layers()).toHaveLength(1);
    await restore(editor, scene.name);
    expect((await editor.save()).scene).toEqual(scene);
  });

  inEditor("what is in localStorage is moved", async (editor) => {
    const old = parse("picture");
    await editor.page.evaluate((scene) => {
      // As it was: JSON inside JSON.
      const session = JSON.stringify({ data: scene, dataAt: 1_700_000_000_000 });
      localStorage.setItem("lastSessionState", JSON.stringify(session));
    }, old);
    await editor.load();
    await editor.page.waitForSelector(".restore-session-row");
    expect(await editor.page.$eval(".restore-session-date", (date) => date.textContent)).toContain("2023");
    expect(await editor.page.evaluate(() => localStorage.length)).toBe(0);
    await restore(editor, old.name);
    expect((await editor.save()).scene).toEqual(completed(old));
  });

  inEditor("a picture that can't be stored: it is there, the save before stays, and the panel says so", async (editor) => {
    await editor.setInfo("Name", "good");
    await editor.page.waitForFunction(async () => (await indexedDB.databases()).length > 0);
    await editor.page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        const request = put.apply(this, args);
        if (this.name === "media") this.transaction.abort();
        return request;
      };
    });
    await Bun.sleep(1000);
    await editor.pastePicture(48, 64);
    await editor.page.waitForSelector(".autosave-failed");
    expect(await editor.layers()).toHaveLength(2);
    expect(await stored(editor)).toEqual({ names: ["good"], media: [] });
  });

  inEditor("without a database the editor works, and the panel says so", async (editor) => {
    await editor.page.evaluateOnNewDocument(() => {
      Object.defineProperty(window, "indexedDB", {
        get() {
          throw new DOMException("Not allowed", "SecurityError");
        },
      });
    });
    await editor.load();
    await editor.page.waitForSelector(".autosave-failed");
    await editor.pastePicture(48, 64);
    await editor.newFile();
    expect(await editor.layers()).toHaveLength(1);
  });

  inEditor("two tabs keep a session each", async (editor) => {
    const other = await editor.anotherTab();
    for (const n of [1, 2]) {
      await editor.setInfo("Name", `one ${n}`);
      await other.setInfo("Name", `two ${n}`);
      await Bun.sleep(1000);
    }
    expect((await stored(editor)).names).toEqual(["one 2", "two 2"]);
    expect(other.errors).toEqual([]);
    await other.close();
  });

  inEditor("after a reload each of two tabs offers its own session, and none is lost by the edits of the other", async (editor) => {
    const other = await editor.anotherTab();
    await editor.setInfo("Name", "one");
    await isStored(editor, "one");
    await editor.load();
    await editor.page.waitForSelector(".restore-session-row");
    // Newer than the other's, and reloaded before the half second is over.
    await other.setInfo("Name", "two");
    await other.load();
    await editor.load();
    await other.page.waitForSelector(".restore-session-row");
    await editor.page.waitForSelector(".restore-session-row");
    await editor.page.bringToFront();
    for (const name of ["one a", "one b", "one c"]) {
      await editor.setInfo("Name", name);
      await editor.newFile();
    }
    await restore(editor, "one c");
    await restore(other, "two");
    expect(other.errors).toEqual([]);
    await other.close();
  });

  inEditor("a clock that goes back doesn't change which session is offered", async (editor) => {
    await editor.page.evaluateOnNewDocument(() => {
      const start = Number(sessionStorage.getItem("clock") ?? 1_800_000_000_000) - 60_000;
      sessionStorage.setItem("clock", String(start));
      Date.now = () => start;
    });
    await editor.load();
    await editor.setInfo("Name", "first");
    await isStored(editor, "first");
    for (const name of ["second", "third"]) {
      await editor.load();
      await editor.page.waitForSelector(".restore-session-row");
      await editor.setInfo("Name", name);
    }
    // A new tab doesn't know which ones were of the other.
    const next = await editor.anotherTab();
    await editor.load();
    await next.load();
    await next.page.waitForSelector(".restore-session-row");
    await restore(next, "third");
    await restore(editor, "third");
    expect(next.errors).toEqual([]);
    await next.close();
  });
});

describe("File Info", () => {
  inEditor("undo shows the old values in the fields", async (editor) => {
    const before = await editor.save();
    await editor.setInfo("Name", "a");
    await editor.setInfo("Name", "ab");
    await editor.setInfo("Width", 300);
    await editor.setInfo("Duration", 2);
    await editor.setInfo("Duration", "");
    expect(await editor.history()).toEqual(["SetSceneField", "ResizeCanvas", "SetSceneField"]);
    for (let i = 0; i < 3; i++) await editor.click("Undo");
    const { name, width, duration } = before.scene;
    expect(await editor.page.$$eval("#file-info-panel input", (inputs) => inputs.map((input) => input.value))).toEqual(
      [name, width, before.scene.height, duration, 0].map(String),
    );
    expect((await editor.save()).scene).toEqual(before.scene);
  });
});

describe("the settings of a new modulator (#58)", () => {
  const settings = {
    random: { hz: 2, salt: 7, factor: 3, offset: 0.25 },
    compressor: { cutoff: 0.75, highCompress: false, highValue: 2, lowCompress: false, lowValue: 0.5, dryWet: 0.25 },
  };
  for (const [type, values] of Object.entries(settings)) {
    inEditor(`${type}: each shows and is saved`, async (editor) => {
      await editor.click(type, "modulators-panel");
      const rows = () =>
        editor.page.$$eval("modulator-item .settings > div", (rows) =>
          rows.map((row) => {
            const input = row.querySelector("input");
            return {
              field: row.firstElementChild!.textContent!.trim().slice(0, -1),
              value: input && (input.type === "checkbox" ? input.checked : Number(input.value)),
              signal: row.querySelector("select") !== null,
            };
          }),
        );
      const before = (await editor.save()).scene.modulators[0];
      const noSignal = ["salt", "highCompress", "lowCompress"];
      const shown = (state: any) =>
        [...(type === "compressor" ? ["signal"] : []), ...Object.keys(values)].map((field) => ({
          field,
          value: field === "signal" ? null : state[field],
          signal: !noSignal.includes(field),
        }));
      expect(await rows()).toEqual(shown(before));

      for (const [field, value] of Object.entries(values)) {
        if (typeof value === "number") await editor.set("modulators-panel", field, String(value));
        else await editor.page.click(`modulator-item .settings > div:nth-child(${shown(before).findIndex((row) => row.field === field) + 1}) input`);
      }
      const after = (await editor.save()).scene.modulators[0];
      expect(after).toEqual({ ...before, ...values });
      // Selecting something else and coming back draws them again.
      await editor.page.click("layer-item .title");
      await editor.page.click("modulator-item .title");
      expect(await rows()).toEqual(shown(after));
      await editor.choose("modulators-panel", type === "compressor" ? "signal" : "hz", "scene.elapsedRatio");
      expect((await editor.save()).scene.modulators[0].signaledFields).toEqual({
        [type === "compressor" ? "signal" : "hz"]: "scene.elapsedRatio",
      });
    });
  }
});

describe("the emulator of a signal (#61)", () => {
  inEditor("the menu shows it after a redraw, undo and redo, and the signal follows it", async (editor) => {
    await show(editor, parse("modulator_lfo"));
    await editor.page.type(".signal-input", "knob");
    await editor.page.keyboard.press("Enter");
    const menu = "bind-emulator-button select";
    const shown = () => editor.page.$eval(menu, (menu) => (menu as HTMLSelectElement).selectedOptions[0]!.textContent);
    await editor.page.waitForSelector(menu);
    expect(await shown()).toBe("No Emulator");
    const lfo = parse("modulator_lfo").modulators[0];
    await editor.page.select(menu, String(lfo.id));
    expect(await shown()).toBe(lfo.name);

    // A new modulator is a new entry in the menu.
    await editor.click("random", "modulators-panel");
    expect(await shown()).toBe(lfo.name);
    await editor.click("Undo");
    expect(await shown()).toBe(lfo.name);
    await editor.click("Undo");
    expect(await shown()).toBe("No Emulator");
    await editor.click("Redo");
    expect(await shown()).toBe(lfo.name);

    // The picture is moved by the signal, and that by the emulator.
    await editor.page.click("layer-item .title");
    await editor.choose("layers-panel", "panX", "signal.knob");
    await editor.frames();
    const start = await editor.preview();
    for (let i = 0; i < 5; i++) await editor.page.click("#skip-next");
    await editor.frames();
    expect((await editor.preview()).differs(start)).toBeGreaterThan(0.1);
  });

  inEditor("it doesn't stay for a scene with the same names and ids (#64)", async (editor) => {
    const scene: Scene = { ...parse("modulator_lfo"), signals: ["knob"] };
    const lfo = scene.modulators[0];
    await show(editor, scene);
    const menu = "bind-emulator-button select";
    const shown = () => editor.page.$eval(menu, (menu) => (menu as HTMLSelectElement).selectedOptions[0]!.textContent);
    const assign = async () => {
      await editor.page.select(menu, String(lfo.id));
      expect(await shown()).toBe(lfo.name);
    };
    await assign();

    // Open File.
    await show(editor, { ...scene, name: "opened" });
    expect(await shown()).toBe("No Emulator");
    await editor.page.click("layer-item .title");
    await editor.choose("layers-panel", "panX", "signal.knob");
    await editor.frames();
    const still = await editor.preview();
    for (let i = 0; i < 5; i++) await editor.page.click("#skip-next");
    await editor.frames();
    expect((await editor.preview()).differs(still)).toBe(0);
    await assign();

    // New File.
    await editor.newFile();
    await editor.page.type(".signal-input", "knob");
    await editor.page.keyboard.press("Enter");
    await editor.page.waitForSelector(menu);
    expect(await shown()).toBe("No Emulator");
  });

  inEditor("it is in the file and in the restored session (#71)", async (editor) => {
    const scene: Scene = { ...parse("modulator_lfo"), signals: ["knob", "idle"] };
    const lfo = scene.modulators[0];
    scene.layers.at(-1).signaledFields = { panX: "signal.knob" };
    const shown = () =>
      editor.page.$$eval("bind-emulator-button select", (menus) =>
        menus.map((menu) => (menu as HTMLSelectElement).selectedOptions[0]!.textContent),
      );
    const moves = async () => {
      await editor.stopPlayback();
      const start = await editor.preview();
      for (let i = 0; i < 5; i++) await editor.page.click("#skip-next");
      await editor.frames();
      return (await editor.preview()).differs(start) > 0.1;
    };
    await show(editor, scene);
    expect(await moves()).toBe(false);
    await editor.page.select("bind-emulator-button select", String(lfo.id));
    expect(await shown()).toEqual([lfo.name, "No Emulator"]);
    const { text, scene: saved } = await editor.save();
    expect(saved).toEqual({ ...completed(scene), emulators: { knob: String(lfo.id) } } as Scene);

    // A visit later.
    await editor.load();
    await editor.page.waitForSelector(".restore-session-row button");
    await editor.click("Restore Session");
    await editor.page.waitForSelector("bind-emulator-button");
    expect(await shown()).toEqual([lfo.name, "No Emulator"]);
    await editor.picturesDrawn(scene);
    expect(await moves()).toBe(true);
    expect((await editor.save()).scene).toEqual(saved);

    await editor.newFile();
    await editor.openFile(text);
    await editor.picturesDrawn(scene);
    expect(await shown()).toEqual([lfo.name, "No Emulator"]);
    expect(await moves()).toBe(true);
  });
});

/** A scene with a camera, as in a file. */
function withCamera(settings: object): Scene {
  const scene = parse("picture");
  const camera = { ...scene.layers[1], id: 5, type: "camera", name: "camera_1", fillCanvas: true, ...settings };
  for (const field of ["imageHash", "timeFrom", "timeLength", "speed"]) delete camera[field];
  return { ...scene, layers: [scene.layers[0], camera], assets: {} };
}

/** Notes the name of each camera that the page gets, and stops at the end of its use. */
async function noteCameras(editor: Editor) {
  await editor.page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const original = devices.getUserMedia;
    const tracks: MediaStreamTrack[] = ((window as any).cameraTracks = []);
    devices.getUserMedia = async function (constraints) {
      const stream = await original.call(this, constraints);
      tracks.push(...stream.getVideoTracks());
      return stream;
    };
  });
}

/** Waits until the page uses this camera and no other. */
const cameraRuns = (editor: Editor, label: string) =>
  editor.page.waitForFunction(
    (label) => {
      const live = (window as any).cameraTracks.filter((track: MediaStreamTrack) => track.readyState === "live");
      return live.length === 1 && live[0].label === label;
    },
    {},
    label,
  );

/** Waits until the menu has the names of all cameras. */
const camerasListed = (editor: Editor) =>
  editor.page.waitForFunction(
    (cameras) => {
      const shown = [...document.querySelectorAll("camera-select option")].map((option) => option.textContent);
      return cameras.every((name) => shown.includes(name));
    },
    {},
    CAMERAS,
  );

const cameraMenu = (editor: Editor) =>
  editor.page.$eval("camera-select select", (menu) => {
    const { options, selectedOptions } = menu as HTMLSelectElement;
    return { chosen: selectedOptions[0]!.textContent, options: [...options].map((option) => option.textContent) };
  });

/** Waits until the button is disabled for this reason, or enabled if that is empty. */
const takePictureIs = (editor: Editor, reason: string) =>
  editor.page.waitForFunction(
    (reason) => {
      const button = document.querySelector<HTMLButtonElement>("take-picture-button button");
      const shown = document.querySelector("take-picture-button .reason")?.textContent?.trim() ?? "";
      return button?.disabled === (reason !== "") && shown === reason;
    },
    {},
    reason,
  );

const openCamera = async (editor: Editor, settings: object) => {
  await editor.openFile(JSON.stringify(withCamera(settings)));
  await editor.page.click("layer-item .title");
  await editor.page.waitForSelector("camera-select select");
};

describe("the camera of a layer (#27)", () => {
  const ADD_CAMERA = "add-layer-button:nth-of-type(3) button";
  const FIRST = CAMERAS[0]!;
  /** Firefox has only one, which is chosen by its name then instead of as the default. */
  const LAST = CAMERAS.at(-1)!;

  inEditor("choosing one, undo, redo and restoring the session", async (editor) => {
    await editor.allowCamera();
    await noteCameras(editor);
    await editor.page.click(ADD_CAMERA);
    await cameraRuns(editor, FIRST);
    await editor.choose("layers-panel", "cameraId", LAST);
    await cameraRuns(editor, LAST);
    expect(await cameraMenu(editor)).toEqual({ chosen: LAST, options: ["Default camera", ...CAMERAS] });
    expect(await editor.history()).toEqual(["SetLayerField", "AddLayer"]);
    const { scene } = await editor.save();
    // It is chosen before its first picture is there.
    // The one of Firefox has a single colour, but not black.
    const isEmpty = (picture: Picture) => picture.colours() === 1 && picture.at(0, 0).join() === "0,0,0,255";
    while (isEmpty(await editor.preview())) await editor.frames();

    await editor.click("Undo");
    await cameraRuns(editor, FIRST);
    expect((await cameraMenu(editor)).chosen).not.toBe(LAST);
    await editor.click("Redo");
    await cameraRuns(editor, LAST);
    expect((await cameraMenu(editor)).chosen).toBe(LAST);

    await editor.load();
    await noteCameras(editor);
    await editor.click("Restore Session");
    await cameraRuns(editor, LAST);
    expect((await editor.save()).scene).toEqual(scene);
    await editor.page.click("layer-item .title");
    await camerasListed(editor);
    expect((await cameraMenu(editor)).chosen).toBe(LAST);
  });

  inEditor("without access there is only the default, and the names come with access", async (editor) => {
    await editor.page.click(ADD_CAMERA);
    // The library asks, and reports the refusal.
    while (editor.errors.length === 0) await editor.frames();
    expect(editor.errors.splice(0)).toEqual([expect.stringContaining("[CameraLayer] Failed to initialize camera NotAllowedError")]);
    expect(await cameraMenu(editor)).toEqual({ chosen: "Default camera", options: ["Default camera"] });
    await takePictureIs(editor, "The camera is not allowed");
    await editor.allowCamera();
    await camerasListed(editor);
    expect((await cameraMenu(editor)).options).toEqual(["Default camera", ...CAMERAS]);
    await takePictureIs(editor, "");
    // Firefox allows its pretended camera to everybody.
  }, isFirefox ? test.skip : undefined);

  inEditor("a browser without cameras: only the default, and a file keeps its camera", async (editor) => {
    await editor.page.evaluateOnNewDocument(() => {
      Object.defineProperty(Navigator.prototype, "mediaDevices", { value: undefined });
    });
    await editor.load();
    await editor.page.click(ADD_CAMERA);
    expect(await cameraMenu(editor)).toEqual({ chosen: "Default camera", options: ["Default camera"] });
    await takePictureIs(editor, "No camera is connected");
    await editor.newFile();
    await openCamera(editor, { cameraId: "elsewhere" });
    await editor.page.waitForFunction(() => document.querySelector("camera-select")!.textContent!.includes("not connected"));
    const missing = "Unknown camera (not connected)";
    expect(await cameraMenu(editor)).toEqual({ chosen: missing, options: ["Default camera", missing] });
    expect((await editor.save()).scene).toEqual(completed(withCamera({ cameraId: "elsewhere" })));
  });

  for (const [file, settings] of Object.entries({ "without the field": {}, "with an unknown camera": { cameraId: "elsewhere" } })) {
    inEditor(`a file ${file} shows the first camera`, async (editor) => {
      await editor.allowCamera();
      await noteCameras(editor);
      await openCamera(editor, settings);
      await cameraRuns(editor, FIRST);
      await camerasListed(editor);
    });
  }

  for (const [camera, cameraId, chosen] of [
    ["a camera that isn't connected", "elsewhere", "Unknown camera (not connected)"],
    ["the default camera", "", "Default camera"],
  ] as const) {
    inEditor(`a file keeps ${camera} (#62)`, async (editor) => {
      await editor.allowCamera();
      await noteCameras(editor);
      await openCamera(editor, { cameraId });
      await cameraRuns(editor, FIRST);
      expect((await editor.save()).scene).toEqual(completed(withCamera({ cameraId })));
      await camerasListed(editor);
      expect((await cameraMenu(editor)).chosen).toBe(chosen);
    });
  }
});

describe("a picture from a camera layer (#26)", () => {
  inEditor("looks as the camera did, stays, is saved and is one undo", async (editor) => {
    await editor.allowCamera();
    // The page gets the browser's camera by way of a canvas, so that it can stand still.
    await editor.page.evaluate((isPlain) => {
      const original = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async function (constraints) {
        const video = document.createElement("video");
        video.srcObject = await original.call(this, constraints);
        await video.play();
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d")!;
        const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, "red");
        gradient.addColorStop(1, "blue");
        context.fillStyle = gradient;
        setInterval(() => {
          if ((window as any).still) return;
          context.drawImage(video, 0, 0);
          if (isPlain) context.fillRect(0, 0, canvas.width, canvas.height / 2);
        }, 40);
        return canvas.captureStream();
      };
      // The camera of Firefox shows one colour, which changes.
    }, isFirefox);
    const stand = (still: boolean) =>
      editor.page.evaluate((still) => {
        (window as any).still = still;
        return new Promise<void>((resolve) => setTimeout(resolve, 500));
      }, still);
    const negative = parse("shader_negative").layers.at(-1).shaders[0];
    // All of it is in the scene, also its corners, which have the most colours.
    const settings = { hFlip: true, angle: 30, fillCanvas: false, scale: 0.4, shaders: [negative] };
    await openCamera(editor, settings);
    await takePictureIs(editor, "");

    await stand(true);
    const camera = await editor.preview();
    expect(camera.colours()).toBeGreaterThan(10);
    await editor.click("Take picture");
    await editor.pictureDrawn("1920x1080");
    const picture = await editor.preview();
    let difference = 0;
    for (let i = 0; i < 96 * 128; i++) {
      const [x, y] = [i % 96, Math.floor(i / 96)];
      picture.at(x, y).forEach((value, channel) => (difference += Math.abs(value - camera.at(x, y)[channel]!) / 3));
    }
    expect(difference / (96 * 128)).toBeLessThan(1);

    // The camera goes on below it.
    await stand(false);
    expect((await editor.preview()).differs(picture)).toBe(0);
    const { scene, text } = await editor.save();
    expect(scene.layers.map((layer) => layer.type)).toEqual(["background", "camera", "video"]);
    const { imageHash } = scene.layers[2];
    expect(Object.keys(scene.assets)).toEqual([imageHash]);
    expect(scene.assets[imageHash]).toStartWith("data:image/jpeg;base64,");

    await editor.click("Undo");
    expect(await editor.layers()).toHaveLength(2);
    expect((await editor.save()).scene).toEqual(completed(withCamera(settings)));
    // The camera is seen again. How soon it has moved on by so much depends on the computer.
    while ((await editor.preview()).differs(picture) <= 0.01) await editor.frames();
    await editor.click("Redo");
    expect((await editor.save()).scene).toEqual(scene);

    // The autosave has it, and so does the file.
    await editor.load();
    await editor.click("Restore Session");
    await editor.pictureDrawn("1920x1080");
    expect((await editor.save()).scene).toEqual(scene);
    expect((await editor.preview()).differs(picture)).toBe(0);
    await editor.load();
    await editor.openFile(text);
    await editor.pictureDrawn("1920x1080");
    expect((await editor.preview()).differs(picture)).toBe(0);
  });
});

describe("recording a camera layer (#14)", () => {
  /** Of the brightness, from 0 to 255. */
  const PER_SECOND = 90;

  /** The page gets a camera that is black when a recording begins, and gets lighter as time passes. */
  const openGreyCamera = async (editor: Editor) => {
    await editor.allowCamera();
    // For after a reload, when the page has the browser's cameras again.
    await editor.useSmallCameras();
    await editor.page.evaluate(async (perSecond) => {
      // Firefox names its cameras only after the page had one.
      for (const track of (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks()) track.stop();
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [640, 480];
        const context = canvas.getContext("2d")!;
        const draw = () => {
          const seconds = (Date.now() - ((window as any).recordedFrom ?? Date.now())) / 1000;
          context.fillStyle = `rgb(${[0, 0, 0].fill(seconds * perSecond)})`;
          context.fillRect(0, 0, 640, 480);
        };
        draw();
        setInterval(draw, 30);
        const stream = canvas.captureStream();
        const [track] = stream.getVideoTracks();
        ((window as any).cameraTracks ??= []).push(track);
        // Firefox keeps an event that a page makes from those who listen to a track.
        const original = track!.addEventListener;
        track!.addEventListener = function (type: string, listener: any) {
          original.call(this, type, listener);
          if (type === "ended") (window as any).unplugged = listener;
        };
        return stream;
      };
      // A recorder that takes long to get ready is replaced, and what counts is the last one.
      const original = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function (...args) {
        (window as any).recordedFrom = Date.now();
        original.apply(this, args);
      };
    }, PER_SECOND);
    await openCamera(editor, { fillCanvas: true });
    await takePictureIs(editor, "");
  };
  /** A click in the page itself, as panels are drawn again when something changes. */
  const press = (editor: Editor, text: string, inside = "record-button") =>
    editor.page.waitForFunction(
      (text, inside) => {
        const button = [...document.querySelectorAll<HTMLButtonElement>(`${inside} button`)].find(
          (button) => button.textContent?.trim() === text && !button.disabled,
        );
        button?.click();
        return !!button;
      },
      {},
      text,
      inside,
    );
  const recordedFor = (editor: Editor, ms: number) =>
    editor.page.waitForFunction((ms) => Date.now() - (window as any).recordedFrom >= ms, {}, ms);
  const record = async (editor: Editor, ms: number) => {
    await press(editor, "Record");
    // It counts once the browser is ready.
    await editor.page.waitForFunction(() => /^\d+ of 60 s$/.test(document.querySelector("record-button .seconds")?.textContent?.trim() ?? ""));
    await editor.page.waitForFunction((ms) => Date.now() - (window as any).recordedFrom >= ms, {}, ms);
  };
  const layerCount = (editor: Editor, count: number) =>
    editor.page.waitForFunction((count) => document.querySelectorAll("layer-item").length === count, {}, count);
  /** As from browsers that don't complete the file at the end: without its duration and an index. */
  const recordAsLive = (editor: Editor) =>
    editor.page.evaluate(() => {
      const original = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function () {
        original.call(this, 100);
      };
    });
  /** The recordings of a scene from below to above, as the browser plays them: their duration, and how light they are at a time. */
  const play = (editor: Editor, scene: Scene, time: number) =>
    editor.page.evaluate(
      async (contents, time) => {
        const seen: { duration: number; light: number }[] = [];
        for (const content of contents) {
          const video = document.createElement("video");
          video.muted = true;
          video.src = content;
          await new Promise((resolve, reject) => {
            video.oncanplaythrough = resolve;
            video.onerror = () => reject(new Error("The recording can't be played."));
          });
          const { duration } = video;
          await new Promise((resolve) => {
            video.onseeked = resolve;
            video.currentTime = time;
          });
          const context = new OffscreenCanvas(1, 1).getContext("2d")!;
          context.drawImage(video, 0, 0, 1, 1);
          seen.push({ duration, light: context.getImageData(0, 0, 1, 1).data[0]! });
        }
        return seen;
      },
      scene.layers.filter((layer) => layer.type === "video").map((layer) => scene.assets[layer.imageHash]!),
      time,
    );

  const selectCamera = async (editor: Editor) => {
    await editor.page.evaluate(() => {
      const titles = [...document.querySelectorAll<HTMLElement>("layer-item .title")];
      titles.find((title) => title.textContent === "camera_1")!.click();
    });
    await takePictureIs(editor, "");
  };
  /** Only for what looks at the clock. */
  const passMinute = (editor: Editor) =>
    editor.page.evaluate(() => {
      const original = performance.now;
      performance.now = () => original.call(performance) + 60_000;
    });

  inEditorAlone("it becomes a layer that plays, loops, and is at its time in every export, also from a file", async (editor) => {
    await openGreyCamera(editor);
    await editor.setInfo("Duration", 3);
    await record(editor, 1000);
    // Working goes on meanwhile, also with undo.
    await editor.set("layers-panel", "scale", "2");
    await editor.click("Undo");
    await editor.click("Redo");
    await editor.click("Undo");
    await recordedFor(editor, 2000);
    await press(editor, "Stop");
    const real = (await editor.page.evaluate(() => Date.now() - (window as any).recordedFrom)) / 1000;
    await layerCount(editor, 3);
    expect(await editor.history()).toEqual(["CameraToLayer", "SetSceneField"]);

    const { scene, text } = await editor.save();
    expect(scene.layers.map((layer) => layer.type)).toEqual(["background", "camera", "video"]);
    expect(scene.layers[2]).toMatchObject({ fillCanvas: true, scale: 1, timeFrom: 0, timeLength: -1 });
    expect(scene.assets[scene.layers[2].imageHash]).toStartWith("data:video/webm;base64,");
    const { duration } = (await play(editor, scene, 1))[0]!;
    // A slow computer begins late.
    expect(duration).toBeWithin(real - 1, real + 0.3);

    await editor.click("Undo");
    await layerCount(editor, 2);
    expect(Object.keys((await editor.save()).scene.assets)).toEqual([]);
    await editor.click("Redo");
    await layerCount(editor, 3);
    expect((await editor.save()).scene).toEqual(scene);

    // From the autosave, and from the file.
    await editor.load();
    await press(editor, "Restore Session", ".restore-session-row");
    await layerCount(editor, 3);
    expect((await editor.save()).scene).toEqual(scene);
    await editor.load();
    await editor.openFile(text);
    const light = (picture: Picture) => picture.at(48, 64)[0]!;
    while (light(await editor.preview()) < 60) await editor.frames();
    const sequence = (await editor.exportSequence()).map(light);
    expect(sequence).toHaveLength(90);
    const { pictures } = await editor.exportGif();
    // From its beginning, as the first picture of the camera can come late too.
    const expected = (frame: number) => ((frame / 30) % duration) * PER_SECOND;
    const late = sequence[15]! - expected(15);
    expect(late).toBeWithin(-15, PER_SECOND);
    const wrong = [...sequence, ...pictures.map(light)].filter((value, i) => {
      const frame = [...sequence.keys(), 0, 45, 89][i]!;
      // Right where it starts over it may be either of the two.
      const place = (frame / 30) % duration;
      const isTurn = Math.min(place, duration - place) < 0.1;
      return !isTurn && Math.abs(value - expected(frame) - late) > 0.2 * PER_SECOND;
    });
    // Those that a slow computer left out.
    expect(wrong.length).toBeLessThan(10);
  });

  inEditorAlone("what ends it makes it a layer: no camera, no layer, another camera, or the time", async (editor) => {
    await openGreyCamera(editor);
    await recordAsLive(editor);
    // Unplugged: the browser says so, and the layer takes the next camera.
    await record(editor, 1000);
    await editor.page.evaluate(() => {
      const track: MediaStreamTrack = (window as any).cameraTracks.at(-1);
      track.stop();
      (window as any).unplugged();
    });
    await layerCount(editor, 3);

    await selectCamera(editor);
    await record(editor, 1000);
    await passMinute(editor);
    await layerCount(editor, 4);

    await selectCamera(editor);
    await record(editor, 1000);
    await editor.choose("layers-panel", "cameraId", CAMERAS.at(-1)!);
    await layerCount(editor, 5);

    await selectCamera(editor);
    await record(editor, 1000);
    await editor.page.click("layer-item:has(record-button) .header .icons span:last-child");
    await editor.page.waitForFunction(() => !document.querySelector("camera-select"));
    await layerCount(editor, 5);
    expect((await editor.history()).slice(0, 2)).toEqual(["CameraToLayer", "RemoveLayer"]);

    const { scene } = await editor.save();
    expect(scene.layers.map((layer) => layer.type)).toEqual(["background", "video", "video", "video", "video"]);
    for (const { duration, light } of await play(editor, scene, 0.6)) {
      expect(duration).toBeWithin(0.4, 3);
      expect(light).toBeGreaterThan(5);
    }
  });

  inEditorAlone("another scene doesn't get it, an export comes first, and the page asks before it is left", async (editor) => {
    await openGreyCamera(editor);
    await editor.setInfo("Name", "recorded");
    await editor.setInfo("Duration", 1);
    await record(editor, 700);
    // The time is up in the middle of the export.
    await editor.page.evaluate(() => {
      const isThere = (selector: string) => !!document.querySelector(selector);
      setInterval(() => {
        if (isThere(".export-overlay:not(.hidden)") && document.querySelectorAll("layer-item").length > 2) (window as any).isEarly = true;
      }, 5);
    });
    const exporting = editor.exportSequence();
    await editor.page.waitForSelector(".export-overlay:not(.hidden)");
    await passMinute(editor);
    expect(await exporting).toHaveLength(30);
    await layerCount(editor, 3);
    expect(await editor.page.evaluate(() => (window as any).isEarly)).toBeUndefined();

    await selectCamera(editor);
    await record(editor, 700);
    const asked = new Promise<string>((resolve) =>
      editor.page.once("dialog", async (dialog) => {
        await dialog.dismiss();
        resolve(dialog.type());
      }),
    );
    await editor.page.evaluate(() => location.reload());
    expect(await asked).toBe("beforeunload");

    await editor.newFile();
    await editor.page.waitForFunction(() => document.querySelector<HTMLInputElement>("#file-info-panel input")?.value !== "recorded");
    await layerCount(editor, 1);
    expect((await editor.save()).scene).toMatchObject({ layers: [{ type: "background" }], assets: {} });
    await press(editor, "Restore Session", ".restore-session-row");
    await layerCount(editor, 4);
    const { scene } = await editor.save();
    expect(scene.name).toBe("recorded");
    expect(await play(editor, scene, 0.5)).toHaveLength(2);
    // It is stored, so nothing is asked.
    await editor.load();
  });
});

describe("the recordings that run, beside the playback buttons (#104)", () => {
  /** Two camera layers, of which the second has a long name. */
  const NAMES = ["camera_1", "a_camera_with_a_name_that_is_much_longer_than_the_panel_is_wide"];
  const openTwoCameras = async (editor: Editor) => {
    await editor.allowCamera();
    await editor.useSmallCameras();
    const scene = withCamera({ fillCanvas: false, scale: 0.5 });
    scene.layers.push({ ...scene.layers[1], id: 6, name: NAMES[1], panX: 0.5 });
    await editor.openFile(JSON.stringify(scene));
  };
  const select = (editor: Editor, name: string) =>
    editor.page.evaluate((name) => {
      [...document.querySelectorAll<HTMLElement>("layer-item .title")].find((title) => title.textContent === name)!.click();
    }, name);
  /** Selects the layer, starts its recording, and selects the background. */
  const record = async (editor: Editor, name: string) => {
    await select(editor, name);
    await takePictureIs(editor, "");
    await editor.click("Record", "record-button");
    await select(editor, "background_1");
    await editor.page.waitForFunction(() => !document.querySelector("record-button"));
  };
  const shown = (editor: Editor) =>
    editor.page.$$eval("running-recordings .running-recording", (entries) =>
      entries.map((entry) => ({
        time: entry.querySelector(".running-time")!.textContent!,
        label: entry.querySelector("button")!.getAttribute("aria-label"),
        name: entry.querySelector<HTMLElement>(".layer-name")!.checkVisibility() ? entry.querySelector(".layer-name")!.textContent : "",
      })),
    );
  const runs = (editor: Editor, count: number) =>
    editor.page.waitForFunction(
      (count) => {
        const times = [...document.querySelectorAll("running-recordings .running-time")].map((time) => time.textContent!);
        return times.length === count && times.every((time) => /^0:0[1-9]$|^0:[1-5]\d$/.test(time));
      },
      {},
      count,
    );
  const sizes = (editor: Editor) =>
    editor.page.evaluate(() =>
      ["#file-info-panel", "#skip-previous", "#stop", "#skip-next"].map((selector) => {
        const { x, y, width } = document.querySelector(selector)!.getBoundingClientRect();
        return [x, y, width];
      }),
    );
  const height = (editor: Editor) => editor.page.$eval("running-recordings", (element) => element.getBoundingClientRect().height);

  inEditorAlone("each is shown and stopped whatever is selected, and is gone when it is a layer", async (editor) => {
    await openTwoCameras(editor);
    await editor.stopPlayback();
    expect(await shown(editor)).toEqual([]);
    expect(await height(editor)).toBe(0);
    const before = await sizes(editor);

    await record(editor, NAMES[0]!);
    await runs(editor, 1);
    expect(await shown(editor)).toEqual([{ time: expect.any(String), label: "Stop recording camera_1", name: "" }]);
    expect(await sizes(editor)).toEqual(before);
    await record(editor, NAMES[1]!);
    await runs(editor, 2);
    expect(await shown(editor)).toMatchObject(NAMES.map((name) => ({ label: `Stop recording ${name}`, name })));
    expect(await sizes(editor)).toEqual(before);
    expect(await editor.history()).toEqual([]);

    // The button stays the same one while the time goes on and the scene plays.
    const second = (await editor.page.$$("running-recordings button"))[1]!;
    await editor.page.click("#play-pause");
    await editor.page.click("running-recordings button");
    await editor.page.waitForFunction(() => document.querySelectorAll("layer-item").length === 4);
    await editor.page.waitForFunction(() => document.querySelectorAll("running-recordings button").length === 1);
    expect(await shown(editor)).toMatchObject([{ label: `Stop recording ${NAMES[1]}`, name: "" }]);
    expect(await second.evaluate((button) => button.isConnected && !(button as HTMLButtonElement).disabled)).toBe(true);
    // What was selected stays so.
    expect(await editor.page.$("record-button")).toBeNull();

    await second.click();
    await editor.page.waitForFunction(() => document.querySelectorAll("layer-item").length === 5);
    await editor.page.waitForFunction(() => !document.querySelector(".running-recording"));
    expect(await height(editor)).toBe(0);
    expect(await editor.history()).toEqual(["CameraToLayer", "CameraToLayer"]);
    const { scene } = await editor.save();
    expect(scene.layers.map((layer) => layer.type)).toEqual(["background", "camera", "video", "camera", "video"]);
  });

  inEditorAlone("one that ends during an export says that it is being saved, and one whose layer is deleted goes too", async (editor) => {
    await openTwoCameras(editor);
    await editor.setInfo("Duration", 1);
    await record(editor, NAMES[0]!);
    await runs(editor, 1);
    // The time is up in the middle of the export.
    await editor.page.evaluate(() => {
      setInterval(() => {
        const entry = document.querySelector<HTMLElement>(".running-recording");
        if (entry?.dataset.status !== "saving" || !document.querySelector(".export-overlay:not(.hidden)")) return;
        (window as any).saving = [entry.querySelector(".running-time")!.textContent, entry.querySelector("button")!.disabled];
      }, 5);
    });
    const exporting = editor.exportSequence();
    await editor.page.waitForSelector(".export-overlay:not(.hidden)");
    await editor.page.evaluate(() => {
      const original = performance.now;
      performance.now = () => original.call(performance) + 60_000;
    });
    expect(await exporting).toHaveLength(30);
    expect(await editor.page.evaluate(() => (window as any).saving)).toEqual(["saving", true]);
    await editor.page.waitForFunction(() => document.querySelectorAll("layer-item").length === 4);
    await editor.page.waitForFunction(() => !document.querySelector(".running-recording"));

    await record(editor, NAMES[1]!);
    await runs(editor, 1);
    await select(editor, NAMES[1]!);
    await editor.page.waitForSelector("record-button");
    await editor.page.click("layer-item:has(record-button) .header .icons span:last-child");
    await editor.page.waitForFunction(() => !document.querySelector(".running-recording"));
    expect((await editor.history()).slice(0, 2)).toEqual(["CameraToLayer", "RemoveLayer"]);
  });
});

describe("the anchor and the angle of a layer (#17)", () => {
  /** Red, green, blue and yellow quarters, 32 by 32 in a scene of 96 by 128, with the upper left corner in the middle. */
  async function quarters(editor: Editor, settings: object = {}): Promise<Scene> {
    const url = await editor.page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 40;
      const context = canvas.getContext("2d")!;
      ["#ff0000", "#00ff00", "#0000ff", "#ffff00"].forEach((colour, i) => {
        context.fillStyle = colour;
        context.fillRect((i % 2) * 20, Math.floor(i / 2) * 20, 20, 20);
      });
      return canvas.toDataURL();
    });
    const scene = parse("picture");
    const picture = { ...scene.layers[1], scale: 0.25, anchorX: 0, anchorY: 0, imageHash: "quarters", ...settings };
    return { ...scene, layers: [{ ...scene.layers[0], color: "#000000" }, picture], assets: { quarters: url }, duration: 1 };
  }
  const RED = [255, 0, 0, 255];
  const GREEN = [0, 255, 0, 255];
  const BLACK = [0, 0, 0, 255];

  inEditor("are set, undone, redone, saved and exported", async (editor) => {
    const scene = await quarters(editor, { anchorX: 0.5, anchorY: 0.5 });
    const middle = await show(editor, scene);
    expect([middle.at(40, 56), middle.at(56, 56)]).toEqual([RED, GREEN]);
    await editor.page.click("layer-item .title");
    const set = async (field: string, value: string) => {
      await editor.set("layers-panel", field, value);
      await editor.frames();
      return editor.preview();
    };
    await set("anchorX", "0");
    const corner = await set("anchorY", "0");
    expect([corner.at(56, 72), corner.at(72, 72), corner.at(40, 56)]).toEqual([RED, GREEN, BLACK]);
    const turned = await set("angle", "90");
    expect([turned.at(40, 72), turned.at(40, 88), turned.at(72, 72)]).toEqual([RED, GREEN, BLACK]);

    const { scene: saved } = await editor.save();
    expect(saved.layers[1]).toMatchObject({ anchorX: 0, anchorY: 0, angle: 90, rotation: 0 });
    expect((await editor.exportFrame()).differs(turned)).toBe(0);
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(corner)).toBe(0);
    for (let i = 0; i < 2; i++) await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(middle)).toBe(0);
    expect((await editor.save()).scene).toEqual(completed(scene));
    for (let i = 0; i < 3; i++) await editor.click("Redo");
    await editor.frames();
    expect((await editor.preview()).differs(turned)).toBe(0);
    await editor.load();
    expect((await show(editor, saved)).differs(turned)).toBe(0);
  });

  inEditor("follow signals, in the preview as in a sequence", async (editor) => {
    // With 90 degrees per second.
    const ring = { ...parse("modulator_ring").modulators[0], id: 91, name: "turn", valueA: 0, aFactor: 90, bFactor: 0 };
    const scene = await quarters(editor);
    scene.modulators = [{ ...ring, signaledFields: { valueA: "scene.elapsedTime" } }];
    await show(editor, scene);
    await editor.page.click("layer-item .title");
    await editor.choose("layers-panel", "angle", "modulator.turn");
    await editor.choose("layers-panel", "anchorX", "scene.elapsedRatio");
    const sequence = await editor.exportSequence();
    expect(sequence[0]!.at(56, 72)).toEqual(RED);
    // After half a second it is turned by 45 degrees around the middle of its upper edge.
    expect([sequence[15]!.at(48, 72), sequence[15]!.at(54, 77)]).not.toContainEqual(BLACK);
    expect(sequence[15]!.at(56, 56)).toEqual(BLACK);
    for (let i = 0; i < 15; i++) await editor.page.click("#skip-next");
    await editor.frames();
    expect((await editor.preview()).differs(sequence[15]!)).toBe(0);
  });

  inEditor("place a camera too", async (editor) => {
    await editor.allowCamera();
    await noteCameras(editor);
    const scene = withCamera({ fillCanvas: false, scale: 0.25, panX: 1, panY: 1, anchorX: 0, anchorY: 0, angle: 180 });
    scene.layers[0].color = "#ff00ff";
    await editor.openFile(JSON.stringify(scene));
    await cameraRuns(editor, CAMERAS[0]!);
    const NOTHING = [255, 0, 255, 255];
    // 1920 by 1080 (#102), so 57 by 32 here.
    while (String((await editor.preview()).at(90, 120)) === String(NOTHING)) await editor.frames();
    const picture = await editor.preview();
    for (const [x, y] of [[41, 98], [94, 98], [41, 126]] as const) expect(picture.at(x, y)).not.toEqual(NOTHING);
    for (const [x, y] of [[36, 120], [90, 93], [5, 5]] as const) expect(picture.at(x, y)).toEqual(NOTHING);
  });
});

describe("Export Video, frame by frame (#85)", () => {
  /** A white bar over the whole height, which moves from the left to the right. */
  const moving = async (editor: Editor, settings: object = {}): Promise<Scene> => {
    const bar = await editor.page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 20;
      canvas.height = 400;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white";
      context.fillRect(0, 0, 20, 400);
      return canvas.toDataURL();
    });
    const scene = parse("picture");
    Object.assign(scene.layers[0], { color: "#0000ff" });
    Object.assign(scene.layers[1], { imageHash: "bar", scale: 1, signaledFields: { panX: "scene.elapsedRatio" } });
    return { ...scene, assets: { bar }, duration: 1.2, ...settings };
  };
  /** The centre of the bar. A video has colours at half the size, so its edges are blurred, and the rest has a little red. */
  const place = (picture: Picture): number => {
    const bar = [...Array(picture.width).keys()].filter((x) => picture.at(x, 60)[0]! > 127);
    return (bar[0]! + bar.at(-1)!) / 2;
  };
  /** How many pictures the index of an MP4 file has, and how many of them playing can start at. */
  const counts = (content: Buffer) =>
    [["stsz", 12], ["stss", 8]].map(([name, at]) => content.readUInt32BE(content.indexOf(name!) + Number(at)));
  /** Counts what isn't closed, and sees to it that each frame of the export takes longer than it is shown. */
  const watch = (editor: Editor) =>
    editor.page.evaluate(() => {
      const open = ((window as any).open = { frames: 0, encoders: 0 });
      const Frame = VideoFrame;
      (window as any).VideoFrame = class extends Frame {
        constructor(...args: ConstructorParameters<typeof Frame>) {
          super(...args);
          open.frames++;
          const until = performance.now() + 60;
          while (performance.now() < until);
        }
        close() {
          super.close();
          open.frames--;
        }
      };
      const Encoder = VideoEncoder;
      (window as any).VideoEncoder = class extends Encoder {
        constructor(init: VideoEncoderInit) {
          super({ ...init, error: (error) => (open.encoders--, init.error(error)) });
          open.encoders++;
        }
        close() {
          super.close();
          open.encoders--;
        }
      };
    });
  const open = (editor: Editor) => editor.page.evaluate(() => (window as any).open);

  inEditor("a slow computer leaves out no frame, and each is at its time", async (editor) => {
    await show(editor, await moving(editor));
    const sequence = await editor.exportSequence();
    expect(sequence).toHaveLength(36);
    await watch(editor);
    const file = await editor.videoFile();
    expect(await open(editor)).toEqual({ frames: 0, encoders: 0 });
    expect(file.name).toEndWith(".mp4");
    expect(counts(file.content)).toEqual([36, 1]);
    const shown = [0, 1, 2, 9, 10, 17, 18, 25, 26, 33, 34, 35];
    const { duration, pictures } = await editor.playVideo(file, ...shown.map(during));
    expect(duration).toBeCloseTo(1.2, 2);
    // It moves by 2.7 pixels per frame, except where it is cut off.
    shown.forEach((frame, i) => {
      const expected = place(sequence[frame]!);
      expect([frame, Math.abs(place(pictures[i]!) - expected) < 0.7]).toEqual([frame, true]);
      expect(pictures[i]!.at(expected < 48 ? 90 : 5, 60)[2]!).toBeGreaterThan(235);
    });
  });

  inEditor("a longer one can start in the middle, and the progress is by frame", async (editor) => {
    await show(editor, await moving(editor, { duration: 4.5 }));
    await editor.page.evaluate(() => {
      const texts: Set<string> = ((window as any).texts = new Set<string>());
      setInterval(() => {
        const text = document.querySelector(".export-overlay-subtitle")?.textContent;
        if (text) texts.add(text);
      }, 5);
    });
    expect(counts((await editor.videoFile()).content)).toEqual([135, 3]);
    const texts = await editor.page.evaluate(() => [...(window as any).texts] as string[]);
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.filter((text) => !/^Capturing frame \d+\/135$/.test(text))).toEqual([]);
  });

  /** As if the browser had no H.264. */
  const leaveVp9 = (editor: Editor) =>
    editor.page.evaluate(() => {
      const original = VideoEncoder.isConfigSupported;
      VideoEncoder.isConfigSupported = async (config) =>
        config.codec.startsWith("vp09") ? original.call(VideoEncoder, config) : { supported: false, config };
    });

  for (const codec of ["what the browser has", "VP9"]) {
    inEditor(`the colours are those of the scene (#113): ${codec}`, async (editor) => {
      // Not the strongest greens and blues, as Firefox shows those up to 12 levels off in every video with the limited range.
      const colours = [
        [255, 0, 0],
        [128, 0, 0],
        [64, 192, 64],
        [64, 64, 192],
        [192, 64, 128],
        [0, 0, 0],
        [128, 128, 128],
        [255, 255, 255],
      ];
      const stripes = await editor.page.evaluate((colours) => {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 64;
        const context = canvas.getContext("2d")!;
        colours.forEach((colour, i) => {
          context.fillStyle = `rgb(${colour})`;
          context.fillRect(i * 32, 0, 32, 64);
        });
        return canvas.toDataURL();
      }, colours);
      const scene = parse("picture");
      const layers = [{ ...scene.layers[1], imageHash: "stripes", scale: 1 }];
      await show(editor, { ...scene, layers, assets: { stripes }, width: 256, height: 64, duration: 0.5 });
      if (codec === "VP9") await leaveVp9(editor);
      const [picture] = await editor.exportSequence();
      const [encoded] = await editor.exportVideo(during(10));
      const seen = (picture: Picture) => colours.map((_, i) => picture.at(i * 32 + 16, 32).slice(0, 3));
      expect(seen(picture!)).toEqual(colours);
      const off = seen(encoded!).map((colour, i) => Math.max(...colour.map((level, channel) => Math.abs(level - colours[i]![channel]!))));
      expect(off.filter((by) => by > 10)).toEqual([]);
    });

    inEditor(`an odd size gets one more column and row, and nothing is late: ${codec}`, async (editor) => {
      await show(editor, await moving(editor, { width: 97, height: 127 }));
      if (codec === "VP9") await leaveVp9(editor);
      const sequence = await editor.exportSequence();
      const frames = [0, 3, 12, 20, 30];
      const pictures = await editor.exportVideo(...frames.map(during));
      frames.forEach((frame, i) => {
        const picture = pictures[i]!;
        expect([picture.width, picture.height]).toEqual([98, 128]);
        expect([frame, Math.abs(place(picture) - place(sequence[frame]!)) < 0.7]).toEqual([frame, true]);
      });
      const corner = pictures[2]!.at(97, 127);
      [0, 0, 255].forEach((value, i) => expect(Math.abs(corner[i]! - value)).toBeLessThan(25));
    });
  }

  inEditor("a size that H.264 doesn't have is no problem", async (editor) => {
    await show(editor, await moving(editor, { width: 8, height: 6, duration: 0.2 }));
    const file = await editor.videoFile();
    const { pictures } = await editor.playVideo(file, during(3));
    expect([pictures[0]!.width, pictures[0]!.height]).toEqual([8, 6]);
  });

  inEditor("an encoder that breaks ends the export, and the editor goes on", async (editor) => {
    await show(editor, await moving(editor));
    for (let i = 0; i < 10; i++) await editor.page.click("#skip-next");
    await editor.frames();
    const before = await editor.preview();
    await watch(editor);
    await editor.page.evaluate(() => {
      const original = VideoEncoder.prototype.encode;
      let count = 0;
      VideoEncoder.prototype.encode = function (...args) {
        // The first one is the trial.
        if (++count === 12) throw new Error("The encoder broke.");
        return original.apply(this, args);
      };
    });
    await editor.click("Export Video");
    await editor.page.waitForSelector(".export-overlay:not(.hidden)");
    await editor.exportEnded();
    expect(editor.errors.splice(0).join()).toContain("The encoder broke.");
    expect(await open(editor)).toEqual({ frames: 0, encoders: 0 });
    expect((await editor.preview()).differs(before)).toBe(0);
    expect(counts((await editor.videoFile()).content)[0]).toBe(36);
  });

  inEditorAlone("without a way to encode it is recorded", async (editor) => {
    await show(editor, await moving(editor, { duration: 3 }));
    // First there is no encoder, and then one that only says that it works.
    const [start, end] = await editor.recordVideo(0, 60);
    expect(place(start!)).toBeLessThan(48);
    expect(place(end!)).toBeGreaterThan(60);
    await editor.page.evaluate(() => {
      VideoEncoder.prototype.encode = () => {
        throw new Error("It doesn't work.");
      };
      new MutationObserver(() => {
        const text = document.querySelector(".export-overlay-subtitle")?.textContent;
        if (text?.startsWith("Recording video")) (window as any).isRecording = true;
      }).observe(document.querySelector("#uiContainer")!, { childList: true, subtree: true });
    });
    const [first, last] = await editor.exportVideo(0, 60);
    expect(await editor.page.evaluate(() => (window as any).isRecording)).toBe(true);
    expect(place(first!)).toBeLessThan(48);
    expect(place(last!)).toBeGreaterThan(60);
  });
});

describe("trails (#59)", () => {
  /** A picture of one colour, by itself on a scene without a background. */
  async function plain(editor: Editor, colour: string, settings: object = {}): Promise<Scene> {
    const url = await editor.page.evaluate((colour) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 40;
      const context = canvas.getContext("2d")!;
      context.fillStyle = colour;
      context.fillRect(0, 0, 40, 40);
      return canvas.toDataURL();
    }, colour);
    const scene = parse("picture");
    const picture = { ...scene.layers[1], scale: 0.5, imageHash: "plain", ...settings };
    return { ...scene, layers: [picture], assets: { plain: url }, duration: 1.1 };
  }
  const FAINT = "rgba(255, 255, 255, 0.05)";
  type Place = readonly [number, number];
  const CENTRE: Place = [48, 64];
  const LEFT: Place = [24, 64];
  const RIGHT: Place = [72, 64];
  const ABOVE: Place = [48, 10];
  const clearTrails = (editor: Editor) => editor.click("Clear trails", "#file-info-panel");
  const movePicture = async (editor: Editor, x: string, field = "panX") => {
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", field, x);
    // More than one step, so that it surely stays.
    await Bun.sleep(100);
    await editor.frames();
  };
  const trailOf = async (editor: Editor) => {
    await show(editor, await plain(editor, "red", { panX: 0.25 }));
    await Bun.sleep(100);
    await movePicture(editor, "0.75");
  };

  inEditorAlone("half-transparent parts build up as fast on every screen as in a sequence, a GIF and a video", async (editor) => {
    const scene = await plain(editor, FAINT);
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    expect(sequence).toHaveLength(33);
    const levels = sequence.map((picture) => picture.at(...CENTRE)[0]!);
    expect(levels[0]).toBeWithin(12, 15);
    expect(levels[30]).toBeWithin(190, 215);
    for (let i = 1; i < levels.length; i++) expect(levels[i]!).toBeGreaterThan(levels[i - 1]!);

    const { count, pictures } = await editor.exportGif();
    expect(count).toBe(33);
    [0, 16, 32].forEach((frame, i) => expect(Math.abs(pictures[i]!.at(...CENTRE)[0]! - levels[frame]!)).toBeLessThan(8));

    const shown = [0, 5, 16, 30, 32];
    (await editor.exportVideo(...shown.map(during))).forEach((picture, i) =>
      expect(Math.abs(picture.at(...CENTRE)[0]! - levels[shown[i]!]!)).toBeLessThan(6),
    );

    // Recorded while it plays, and compressed. A busy computer leaves frames out, but never builds up faster.
    // The first recorder of a visit is slow, and the next ones could catch what was on the canvas before.
    for (let i = 0; i < 3; i++) {
      const [start, end] = await editor.recordVideo(0, 60);
      expect(start!.at(...CENTRE)[0]!).toBeWithin(5, levels[4]!);
      expect(end!.at(...CENTRE)[0]!).toBeWithin(levels[16]!, levels[32]! + 6);
    }

    await editor.takeOverClock();
    for (const framesPerSecond of [15, 24, 30, 60, 75, 144]) {
      await clearTrails(editor);
      await editor.pass(1, 1);
      expect((await editor.preview()).at(...CENTRE)[0]!).toBe(levels[0]!);
      await editor.pass(1000, framesPerSecond);
      const seen = (await editor.preview()).at(...CENTRE)[0]!;
      expect([framesPerSecond, Math.abs(seen - levels[30]!) <= 1]).toEqual([framesPerSecond, true]);
    }
  });

  inEditor("a moving picture leaves the same trail in the preview as in a sequence", async (editor) => {
    const scene = await plain(editor, "rgba(255, 128, 0, 0.3)", { signaledFields: { panX: "scene.elapsedRatio" } });
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    await editor.takeOverClock();
    await clearTrails(editor);
    await editor.pass(1, 1);
    await editor.page.click("#play-pause");
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
  });

  inEditor("the preview shows an edit in the next frame, between two steps too", async (editor) => {
    await show(editor, await plain(editor, "red", { panX: 0.25 }));
    await editor.takeOverClock();
    await clearTrails(editor);
    await editor.pass(1, 1);
    await editor.page.click("layer-item .title");
    // Each within a step: only the newest is there.
    for (const [x, seen, gone] of [["0.75", RIGHT, LEFT], ["0.25", LEFT, RIGHT]] as const) {
      await editor.set("layers-panel", "panX", x);
      await editor.pass(5, 200);
      const picture = await editor.preview();
      expect(picture.at(...seen)).toEqual([255, 0, 0, 255]);
      expect(picture.at(...gone)).toEqual([0, 0, 0, 255]);
    }
  });

  inEditor("a large scene builds up into its corners, in the preview and in a sequence", async (editor) => {
    const [width, height] = [640, 480];
    const scene = await plain(editor, "rgba(255, 0, 0, 0.5)", { scale: 2 });
    await show(editor, { ...scene, width, height, duration: 0.1 });
    const places: Place[] = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1], [width / 2, height / 2]];
    const frames = await editor.exportSequence();
    [128, 191].forEach((red, frame) => {
      for (const place of places) expect(Math.abs(frames[frame]!.at(...place)[0]! - red)).toBeLessThan(4);
    });
    await editor.takeOverClock();
    await clearTrails(editor);
    await editor.pass(1000, 60);
    const preview = await editor.preview();
    for (const place of places) expect(preview.at(...place)[0]!).toBeGreaterThan(248);
  });

  inEditor("a moved picture leaves a trail, also after undo, and Export Frame has it", async (editor) => {
    await trailOf(editor);
    const trail = await editor.preview();
    for (const place of [LEFT, RIGHT]) expect(trail.at(...place)).toEqual([255, 0, 0, 255]);
    const exported = await editor.exportFrame();
    expect(exported.differs(trail)).toBe(0);
    expect(exported.raw(...ABOVE)).toEqual([0, 0, 0, 0]);
    expect((await editor.preview()).differs(trail)).toBe(0);
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(trail)).toBe(0);
  });

  inEditor("Luma Key on the whole scene looks the same in the export", async (editor) => {
    const scene = parse("shader_luma_key");
    // What the layer's own key leaves is too dark for the one on the scene to change.
    scene.layers[1].shaders = [];
    await show(editor, scene);
    const exported = await editor.exportFrame();
    expect(exported.seen.differs(exported)).toBeLessThan(SAME);
  });

  inEditor("a half-transparent picture keeps its colour in the export", async (editor) => {
    await show(editor, await plain(editor, "rgba(255, 128, 0, 0.5)"));
    const [first, second] = await editor.exportSequence();
    const near = (seen: number[], wanted: number[]) =>
      seen.forEach((value, i) => expect(Math.abs(value - wanted[i]!)).toBeLessThanOrEqual(2));
    near(first!.raw(...CENTRE), [255, 128, 0, 128]);
    near(second!.raw(...CENTRE), [255, 128, 0, 192]);
    expect(first!.raw(...ABOVE)).toEqual([0, 0, 0, 0]);
  });

  inEditor("a sequence starts clean, builds up a trail, and leaves the preview as it was", async (editor) => {
    const scene = await plain(editor, "red", { panX: 0.25 });
    await show(editor, scene);
    await Bun.sleep(100);
    // Something only the preview has: above.
    await movePicture(editor, "0.05", "panY");
    await movePicture(editor, "0.5", "panY");
    await editor.choose("layers-panel", "panX", "scene.elapsedRatio");
    for (let i = 0; i < 10; i++) await editor.page.click("#skip-next");
    await Bun.sleep(100);
    // A slow computer may not have drawn the last place yet.
    await editor.frames(5);
    const before = await editor.preview();
    expect(before.at(24, 6)).toEqual([255, 0, 0, 255]);
    const time = () => editor.page.$eval("time-renderer", (time) => time.textContent);
    const timeBefore = await time();

    const sequence = await editor.exportSequence();
    expect(sequence[0]!.at(4, 64)).toEqual([255, 0, 0, 255]);
    expect(sequence[0]!.at(60, 64)).toEqual([0, 0, 0, 255]);
    const last = sequence.at(-1)!;
    for (const x of [4, 48, 90]) expect(last.at(x, 64)).toEqual([255, 0, 0, 255]);
    expect(last.at(24, 6)).toEqual([0, 0, 0, 255]);

    expect((await editor.preview()).differs(before)).toBe(0);
    expect(await time()).toBe(timeBefore);
  });

  inEditor("after an export that failed, the preview goes on from where it was", async (editor) => {
    await editor.openFile(JSON.stringify({ ...(await plain(editor, "red", { panX: 0.25 })), duration: 60 }));
    await editor.pictureDrawn("40x40");
    await editor.page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toBlob;
      let count = 0;
      HTMLCanvasElement.prototype.toBlob = function (callback) {
        if (++count === 120) callback(null);
        else original.call(this, callback);
      };
    });
    await movePicture(editor, "0.75");
    // As a number of seconds.
    const time = () => editor.page.$eval("time-renderer", (time) => parseFloat(time.textContent!));
    const before = await time();
    await editor.click("Export Sequence");
    await editor.page.waitForSelector(".export-overlay:not(.hidden)");
    await editor.exportEnded();
    expect(editor.errors.splice(0)).toEqual([expect.stringContaining("The picture is too large.")]);
    const picture = await editor.preview();
    for (const place of [LEFT, RIGHT]) expect(picture.at(...place)).toEqual([255, 0, 0, 255]);
    // It plays on from the time before the export, not from the 4 seconds where that stopped. A slow computer plays for
    // more than a second until here.
    const after = await time();
    expect(after - before).toBeWithin(0, 2.5);
    await Bun.sleep(300);
    expect(await time()).toBeGreaterThan(after);
  });

  // Frame n of the clip is a grey that is 5 / 219 * 255 lighter than the one before.
  inEditor("each frame of a sequence has the video at its time, and the preview goes on", async (editor) => {
    const clip = "data:video/webm;base64," + readFileSync(`${FIXTURES}/clip.webm`).toString("base64");
    const scene = parse("picture");
    Object.assign(scene.layers[1], { fillCanvas: true, imageHash: "clip" });
    await editor.openFile(JSON.stringify({ ...scene, assets: { clip }, duration: 1.2 }));
    while ((await editor.preview()).at(...CENTRE)[0]! < 40) await editor.frames();
    const sequence = await editor.exportSequence();
    expect(sequence).toHaveLength(36);
    const frames = sequence.map((picture) => picture.at(...CENTRE)[0]! / 5.82);
    // Browsers place a time that is just between two frames in one or the other.
    frames.forEach((frame, i) => expect(Math.abs(frame - i)).toBeLessThan(1.6));
    const first = await editor.preview();
    await Bun.sleep(300);
    expect((await editor.preview()).differs(first)).toBeGreaterThan(0.5);
  });

  inEditor("a background turns trails off", async (editor) => {
    const scene = await plain(editor, "red", { panX: 0.25 });
    scene.layers.unshift(parse("picture").layers[0]);
    await show(editor, scene);
    await Bun.sleep(100);
    await movePicture(editor, "0.75");
    const picture = await editor.preview();
    expect(picture.at(...RIGHT)).toEqual([255, 0, 0, 255]);
    expect(picture.at(...LEFT)).toEqual([0, 0, 0, 255]);
  });

  inEditor("New File, Open File and Restore Session wipe the canvas, also in the same size", async (editor) => {
    const empty = { ...parse("picture"), name: "empty", layers: [], assets: {} };
    const isWiped = async () => {
      await editor.frames();
      expect((await editor.preview()).colours()).toBe(1);
      expect((await editor.exportFrame()).raw(...LEFT)).toEqual([0, 0, 0, 0]);
    };
    await trailOf(editor);
    await editor.openFile(JSON.stringify(empty));
    await isWiped();

    // An edited scene without a layer, to restore.
    await editor.setInfo("Name", "restored");
    await trailOf(editor);
    await editor.page.waitForSelector(".restore-session-row button");
    await editor.click("Restore Session");
    await editor.click("Continue", "history-panel");
    await editor.page.waitForFunction(() => document.querySelector<HTMLInputElement>("#file-info-panel input")?.value === "restored");
    await isWiped();

    const scene = await plain(editor, "red");
    await show(editor, { ...scene, width: 604, height: 1072 });
    await editor.newFile();
    await editor.frames();
    await editor.page.click("layer-item .title");
    await editor.page.keyboard.press("Delete");
    await editor.frames();
    expect((await editor.preview()).colours()).toBe(1);
  });

  inEditor("Clear trails wipes them, and is no edit", async (editor) => {
    await trailOf(editor);
    const history = await editor.history();
    const { scene } = await editor.save();
    await clearTrails(editor);
    await editor.frames();
    const picture = await editor.preview();
    expect(picture.at(...LEFT)).toEqual([0, 0, 0, 255]);
    expect(picture.at(...RIGHT)).toEqual([255, 0, 0, 255]);
    expect(await editor.history()).toEqual(history);
    expect((await editor.save()).scene).toEqual(scene);
  });

  inEditor("another size of the scene hides trails, and the old size shows them again", async (editor) => {
    await trailOf(editor);
    await editor.setInfo("Width", 9);
    await editor.frames();
    expect((await editor.preview()).width).toBe(9);
    await editor.setInfo("Width", 96);
    await editor.setInfo("Height", 200);
    await editor.frames();
    const picture = await editor.preview();
    expect([picture.width, picture.height]).toEqual([96, 200]);
    for (const place of [LEFT, RIGHT]) expect(picture.at(...place)).toEqual([255, 0, 0, 255]);
    const exported = await editor.exportFrame();
    expect([exported.width, exported.height]).toEqual([96, 200]);
    expect(exported.differs(picture)).toBe(0);
  });

  inEditor("the frame around a selected layer is on the canvas only, and leaves no trail", async (editor) => {
    await show(editor, await plain(editor, "blue", { panX: 0.25, boundingBox: true }));
    await Bun.sleep(100);
    // The picture is 64 by 64 here.
    const edge = [24, 32] as const;
    expect((await editor.preview()).at(...edge)).toEqual([255, 0, 0, 255]);
    expect((await editor.exportFrame()).at(...edge)).not.toEqual([255, 0, 0, 255]);
    await movePicture(editor, "0.75");
    expect((await editor.preview()).at(...edge)[0]).toBe(0);
    expect((await editor.exportSequence())[3]!.at(72, 32)[0]).toBe(0);
  });

  inEditor("a layer can be selected and dragged on the canvas, at once and with a trail", async (editor) => {
    await show(editor, await plain(editor, "red", { panX: 0.25 }));
    await Bun.sleep(100);
    const box = (await (await editor.page.$(".red-viewer canvas"))!.boundingBox())!;
    const { mouse } = editor.page;
    await mouse.move(box.x + LEFT[0], box.y + LEFT[1]);
    await mouse.down();
    await editor.page.waitForSelector("layer-item .settings");
    await mouse.move(box.x + RIGHT[0], box.y + RIGHT[1], { steps: 3 });
    await mouse.up();
    await editor.frames();
    const { panX } = (await editor.save()).scene.layers[0];
    expect(panX).toBeCloseTo(0.75, 1);
    const picture = await editor.preview();
    for (const place of [LEFT, RIGHT]) expect(picture.at(...place)).toEqual([255, 0, 0, 255]);
  });

  inEditor("Trail fade ends a trail completely, and wipes nothing when it is set (#91)", async (editor) => {
    await show(editor, await plain(editor, "red", { panX: 0.25 }));
    await editor.takeOverClock();
    await editor.pass(100, 30);
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", "panX", "0.75");
    await editor.pass(2000, 30);
    expect((await editor.exportFrame()).raw(...LEFT)).toEqual([255, 0, 0, 255]);

    await editor.setInfo("Trail fade", 0.01);
    await editor.pass(1000, 30);
    const after = await editor.exportFrame();
    expect(after.differs(after.seen)).toBe(0);
    // 0.99 to the power of 30.
    const [red, , , alpha] = after.raw(...LEFT);
    expect([red, Math.abs(alpha! - 189) <= 3]).toEqual([255, true]);
    for (let second = 0; second < 21; second++) await editor.pass(1000, 30);
    const end = await editor.exportFrame();
    expect(end.raw(...LEFT)).toEqual([0, 0, 0, 0]);
    expect(end.raw(...RIGHT)).toEqual([255, 0, 0, 255]);

    // With 1 there is none from the start.
    await editor.setInfo("Trail fade", 1);
    await editor.set("layers-panel", "panX", "0.25");
    await editor.pass(1, 1);
    expect((await editor.exportFrame()).raw(...RIGHT)).toEqual([0, 0, 0, 0]);
  });

  inEditorAlone("with Trail fade every export shows what the preview does, on slow computers too (#91)", async (editor) => {
    const moving = { signaledFields: { panX: "scene.elapsedRatio" } };
    const scene = { ...(await plain(editor, FAINT)), trailFade: 0.05 };
    const [faint] = scene.layers;
    // One that stays above one that moves.
    scene.layers = [{ ...faint, panY: 0.2, ...moving }, { ...faint, id: 90, panY: 0.8 }];
    const STILL: Place = [48, 102];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    // 5 % is added per step, and 9.75 % goes away.
    const alpha = sequence[30]!.raw(...STILL)[3]!;
    expect(Math.abs(alpha - 255 * 0.05 * ((1 - 0.9025 ** 31) / 0.0975))).toBeLessThan(6);

    const { pictures } = await editor.exportGif();
    expect(Math.abs(pictures[2]!.at(...STILL)[0]! - sequence[32]!.at(...STILL)[0]!)).toBeLessThan(8);
    const [last] = await editor.exportVideo(during(32));
    expect(Math.abs(last!.at(...STILL)[0]! - sequence[32]!.at(...STILL)[0]!)).toBeLessThan(6);
    // Longer, as the last picture that a slow computer gets into a recorded video can be much older than its end.
    await show(editor, { ...scene, duration: 3 });
    const [end] = await editor.recordVideo(60);
    // It ends up at 131, and without the fade it would be above 200.
    expect(end!.at(...STILL)[0]!).toBeWithin(100, 145);
    await show(editor, scene);

    await editor.takeOverClock();
    const seen: Picture[] = [];
    for (const framesPerSecond of [30, 2]) {
      await clearTrails(editor);
      await editor.pass(1, 1);
      await editor.pass(1000, framesPerSecond);
      seen.push(await editor.preview());
    }
    expect(Math.abs(seen[0]!.at(...STILL)[0]! - seen[1]!.at(...STILL)[0]!)).toBeLessThanOrEqual(1);
    await clearTrails(editor);
    await editor.pass(1, 1);
    await editor.page.click("#play-pause");
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
  });

  inEditorAlone("Onion Skin has the same copies in every export as in the preview, and each keeps its own (#6)", async (editor) => {
    const scene = { ...(await plain(editor, "red", { scale: 0.15, signaledFields: { panX: "scene.elapsedRatio" } })), trailFade: 1 };
    const onionSkin = parse("shader_onion_skin").shaders[0];
    scene.layers[0].shaders = [{ ...onionSkin, id: 91, copies: 2, spacing: 10, falloff: 0, opacity: 0.5 }];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    // At step 30 it is at 87, and was at 58 and 29 at the steps 20 and 10.
    const levels = (picture: Picture) => [85, 58, 29, 4].map((x) => picture.at(x, 64)[0]!);
    const isNear = (seen: number[], wanted: number[], by: number) =>
      seen.forEach((level, i) => expect(Math.abs(level - wanted[i]!)).toBeLessThanOrEqual(by));
    isNear(levels(sequence[30]!), [255, 128, 128, 0], 2);

    const goOn = async () => {
      await editor.page.click("#skip-next");
      await editor.frames();
    };
    for (let i = 0; i < 15; i++) await goOn();
    const before = await editor.preview();
    expect(before.differs(sequence[15]!)).toBe(0);
    const { pictures } = await editor.exportGif();
    isNear(levels(pictures[2]!), levels(sequence[32]!), 8);
    const [encoded] = await editor.exportVideo(during(30));
    isNear(levels(encoded!), levels(sequence[30]!), 8);
    // In a recording on a slow computer the copies are made late, and the shape can hide much of them at one moment, but not at each.
    // A copy is 19 pixels wide.
    const copied = (await editor.recordVideo(0.5, 0.7, 0.9, 60)).map((picture) => {
      const row = Array.from({ length: 96 }, (_, x) => picture.at(x, 64)[0]!);
      return row.filter((level) => level >= 100 && level < 160).length;
    });
    expect(Math.max(...copied)).toBeGreaterThan(10);
    expect((await editor.preview()).differs(before)).toBe(0);
    for (let i = 0; i < 8; i++) await goOn();
    expect((await editor.preview()).differs(sequence[23]!)).toBe(0);

    await editor.stopPlayback();
    await editor.takeOverClock();
    await editor.page.click("#play-pause");
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
  });

  inEditorAlone("Movement Extraction shows the same in the preview and in every export, and nothing at first (#7)", async (editor) => {
    const scene = { ...(await plain(editor, "red", { scale: 0.15, signaledFields: { panX: "scene.elapsedRatio" } })), trailFade: 1 };
    const movement = parse("shader_movement_extraction").shaders[0];
    scene.layers[0].shaders = [{ ...movement, id: 91, delay: 10, show: "difference", rest: "black" }];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    // At step 30 it is at 87, and was at 58 at step 20 and at 29 at step 10.
    const lit = (picture: Picture) => [85, 58, 29, 4].map((x) => picture.at(x, 64)[0]! > 128);
    const width = (picture: Picture) => Array.from({ length: 96 }, (_, x) => picture.at(x, 64)[0]!).filter((red) => red > 128).length;
    expect(lit(sequence[30]!)).toEqual([true, true, false, false]);
    expect([width(sequence[0]!), width(sequence[9]!)]).toEqual([0, 0]);
    expect(width(sequence[10]!)).toBeGreaterThan(20);

    for (let i = 0; i < 15; i++) {
      await editor.page.click("#skip-next");
      await editor.frames();
    }
    // Time stands still, and the comparison stays.
    await editor.frames(5);
    const before = await editor.preview();
    expect(before.differs(sequence[15]!)).toBe(0);
    const { pictures } = await editor.exportGif();
    expect(lit(pictures[2]!)).toEqual(lit(sequence[32]!));
    const [encoded] = await editor.exportVideo(during(30));
    expect(lit(encoded!)).toEqual(lit(sequence[30]!));
    // It is 19 pixels wide, so more than that means two places. A recording on a slow computer can leave some moments out.
    const widths = (await editor.recordVideo(0.5, 0.7, 0.9, 60)).map(width);
    expect(Math.max(...widths)).toBeGreaterThan(25);
    expect((await editor.preview()).differs(before)).toBe(0);

    await editor.stopPlayback();
    await editor.takeOverClock();
    await editor.page.click("#play-pause");
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
  });

  inEditorAlone("Datamosh drags the same in the preview and in every export, and nothing at first (#129)", async (editor) => {
    const scene = { ...(await plain(editor, "red", { scale: 0.15, signaledFields: { panX: "scene.elapsedRatio" } })), trailFade: 1 };
    const datamosh = parse("shader_datamosh").shaders[0];
    // It never heals, so what is dragged twice as far as the shape moves stays there.
    scene.layers[0].shaders = [{ ...datamosh, id: 91, movementLayerId: undefined, strength: 2, healing: 0 }];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    const width = (picture: Picture) => Array.from({ length: 96 }, (_, x) => picture.at(x, 64)[0]!).filter((red) => red > 128).length;
    // The shape is 19 pixels wide, and at the start half of it is outside.
    expect(width(sequence[0]!)).toBeWithin(8, 12);
    expect(width(sequence[15]!)).toBeGreaterThan(25);
    expect((await editor.exportSequence()).map((picture, i) => picture.differs(sequence[i]!))).toEqual(sequence.map(() => 0));

    for (let i = 0; i < 15; i++) {
      await editor.page.click("#skip-next");
      await editor.frames();
    }
    await editor.frames(5);
    const before = await editor.preview();
    expect(before.differs(sequence[15]!)).toBe(0);
    const { pictures } = await editor.exportGif();
    expect(width(pictures[2]!)).toBeWithin(width(sequence[32]!) - 3, width(sequence[32]!) + 4);
    const [encoded] = await editor.exportVideo(during(15));
    expect(width(encoded!)).toBeWithin(width(sequence[15]!) - 3, width(sequence[15]!) + 4);
    expect((await editor.preview()).differs(before)).toBe(0);

    await editor.stopPlayback();
    await editor.takeOverClock();
    await editor.page.click("#play-pause");
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
  });

  inEditor("Datamosh takes the movement of another layer or of its own picture, and that can be undone (#129)", async (editor) => {
    const scene = await plain(editor, "red", { scale: 0.15 });
    scene.layers.push({ ...scene.layers[0], id: 92, name: "mover", shaders: [] });
    scene.shaders = [{ ...parse("shader_datamosh").shaders[0], id: 91, movementLayerId: undefined }];
    await show(editor, scene);
    const chosen = async () => (await editor.save()).scene.shaders[0]!.movementLayerId ?? null;
    await editor.page.click("shaders-panel shader-item .title");
    const label = "movementLayerId";
    await editor.choose("shaders-panel", label, "mover");
    expect(await chosen()).toBe(92);
    await editor.click("Undo");
    expect(await chosen()).toBeNull();
    await editor.choose("shaders-panel", label, "mover");
    expect(await chosen()).toBe(92);
    await editor.choose("shaders-panel", label, "Itself");
    expect(await chosen()).toBeNull();
  });

  inEditorAlone("Feedback shows the same in the preview and in every export, begins afresh in each, and can be undone (#131)", async (editor) => {
    const scene = { ...(await plain(editor, "red", { scale: 0.15, signaledFields: { panX: "scene.elapsedRatio" } })), trailFade: 1 };
    const feedback = parse("shader_feedback").shaders[0];
    scene.shaders = [{ ...feedback, id: 91, zoom: 1, turn: 0 }];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    // The shape is 19 pixels wide. At step 30 it is at 87, and it left the other places after 23, 13 and 3 steps.
    const levels = (picture: Picture) => [85, 58, 29, 4].map((x) => picture.at(x, 64)[0]!);
    const isNear = (seen: number[], wanted: number[], by: number) =>
      seen.forEach((level, i) => expect(Math.abs(level - wanted[i]!)).toBeLessThanOrEqual(by));
    expect(levels(sequence[0]!)).toEqual([0, 0, 0, 255]);
    const [now, soon, later, last] = levels(sequence[30]!) as [number, number, number, number];
    expect(now).toBe(255);
    expect(soon).toBeWithin(140, 220);
    expect(later).toBeWithin(60, soon - 30);
    expect(last).toBeWithin(20, later - 15);
    expect((await editor.exportSequence()).map((picture, i) => picture.differs(sequence[i]!))).toEqual(sequence.map(() => 0));

    for (let i = 0; i < 15; i++) {
      await editor.page.click("#skip-next");
      await editor.frames();
    }
    // Time stands still, and nothing goes on.
    await editor.frames(5);
    const before = await editor.preview();
    expect(before.differs(sequence[15]!)).toBe(0);
    const { pictures } = await editor.exportGif();
    isNear(levels(pictures[2]!), levels(sequence[32]!), 8);
    const [encoded] = await editor.exportVideo(during(30));
    isNear(levels(encoded!), levels(sequence[30]!), 8);
    expect((await editor.preview()).differs(before)).toBe(0);

    await editor.page.click("shaders-panel shader-item .title");
    await editor.set("shaders-panel", "shiftY", "-20");
    await editor.frames();
    expect((await editor.preview()).differs(before)).toBeGreaterThan(0.005);
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(before)).toBe(0);
    expect((await editor.save()).scene.shaders).toEqual(scene.shaders);

    // The steps are as long however often it is drawn. At 15 frames per second each second step is made up for.
    await editor.stopPlayback();
    await editor.takeOverClock();
    for (const [framesPerSecond, by] of [[60, 0], [15, 12]] as const) {
      await editor.page.click("#play-pause");
      await editor.pass(1000, framesPerSecond);
      isNear(levels(await editor.preview()), levels(sequence[30]!), by);
      await editor.page.click("#stop");
      await editor.pass(1, 1);
    }
  });

  inEditorAlone("Time Slice shows the same in the preview and in every export, begins afresh in each, and can be undone (#134)", async (editor) => {
    const scene = { ...(await plain(editor, "red", { scale: 0.15, signaledFields: { panX: "scene.elapsedRatio" } })), trailFade: 1 };
    const timeSlice = parse("shader_time_slice").shaders[0];
    // Two halves: the upper one shows now, and the lower one 20 steps ago.
    scene.shaders = [{ ...timeSlice, id: 91, length: 20, sliceSize: 64 }];
    await show(editor, scene);
    const sequence = await editor.exportSequence();
    // At step 10 the shape is at 29, and at step 30 at 87.
    const levels = (picture: Picture) => [[29, 60], [29, 68], [87, 60], [87, 68]].map(([x, y]) => picture.at(x!, y!)[0]!);
    const isNear = (seen: number[], wanted: number[]) =>
      seen.forEach((level, i) => expect(Math.abs(level - wanted[i]!)).toBeLessThanOrEqual(8));
    expect(levels(sequence[10]!)).toEqual([255, 0, 0, 0]);
    expect(levels(sequence[30]!)).toEqual([0, 255, 255, 0]);
    expect((await editor.exportSequence()).map((picture, i) => picture.differs(sequence[i]!))).toEqual(sequence.map(() => 0));

    for (let i = 0; i < 15; i++) {
      await editor.page.click("#skip-next");
      await editor.frames();
    }
    // Time stands still, and nothing goes on.
    await editor.frames(5);
    const before = await editor.preview();
    expect(before.differs(sequence[15]!)).toBe(0);
    const { pictures } = await editor.exportGif();
    isNear(levels(pictures[2]!), levels(sequence[32]!));
    const [encoded] = await editor.exportVideo(during(30));
    isNear(levels(encoded!), levels(sequence[30]!));
    expect((await editor.preview()).differs(before)).toBe(0);

    await editor.page.click("shaders-panel shader-item .title");
    await editor.set("shaders-panel", "length", "0");
    await editor.frames();
    expect((await editor.preview()).differs(before)).toBeGreaterThan(0.005);
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(before)).toBe(0);
    await editor.click("brightness", "shaders-panel");
    expect((await editor.save()).scene.shaders[0]!.delayBy).toBe("brightness");
    await editor.click("Undo");
    await editor.frames();
    expect((await editor.preview()).differs(before)).toBe(0);
    expect((await editor.save()).scene.shaders).toEqual(scene.shaders);

    // The steps are as long however often it is drawn.
    await editor.stopPlayback();
    await editor.takeOverClock();
    for (const framesPerSecond of [60, 15]) {
      await editor.page.click("#play-pause");
      await editor.pass(1000, framesPerSecond);
      expect((await editor.preview()).differs(sequence[30]!)).toBe(0);
      await editor.page.click("#stop");
      await editor.pass(1, 1);
    }
  });
});

describe("trails under a background with alpha (#90)", () => {
  type Place = readonly [number, number];
  /** Where the white and the black half of the shape are, and where it never is. */
  const PLACES: Place[] = [[40, 64], [56, 64], [48, 5]];
  /** A shape, half white and half black, over a background that lets so much of what was there before through. */
  async function fading(editor: Editor, color: string, alpha: number, settings: object = {}): Promise<Scene> {
    const url = await editor.page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 40;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white";
      context.fillRect(0, 0, 40, 40);
      context.fillStyle = "black";
      context.fillRect(20, 0, 20, 40);
      return canvas.toDataURL();
    });
    const scene = parse("picture");
    const [adjustment] = parse("shader_adjustment").layers[1].shaders;
    const background = { ...scene.layers[0], color, shaders: [{ ...adjustment, alpha }] };
    const shape = { ...scene.layers[1], scale: 0.5, imageHash: "plain", ...settings };
    return { ...scene, layers: [background, shape], assets: { plain: url } };
  }
  const hideShape = async (editor: Editor) => {
    // The upper layer is the first in the list.
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", "panX", "9");
  };
  const expectColour = (picture: Picture, places: Place[], colour: number[]) => {
    for (const place of places) {
      const off = picture.at(...place).slice(0, 3).map((value, i) => Math.abs(value - colour[i]!));
      expect({ place, off, gone: Math.max(...off) <= 1 }).toMatchObject({ gone: true });
    }
  };
  const COLOURS = { "#000000": [0, 0, 0], "#ffffff": [255, 255, 255], "#c04080": [192, 64, 128] };

  // So many seconds take a white shape over black below half a level.
  for (const [alpha, seconds] of [[0.01, 22], [0.02, 11], [0.05, 5], [0.2, 2]] as const) {
    inEditor(`at ${alpha * 100} % nothing is left of a shape, and the background has its own colour`, async (editor) => {
      for (const [index, [colour, wanted]] of Object.entries(COLOURS).entries()) {
        if (index > 0) await editor.load();
        await show(editor, await fading(editor, colour, alpha));
        await editor.takeOverClock();
        await editor.pass(100, 30);
        const before = await editor.preview();
        expect(PLACES.slice(0, 2).map((place) => before.at(...place))).toEqual([[255, 255, 255, 255], [0, 0, 0, 255]]);
        await hideShape(editor);
        // Each step by itself, as that is where a fade can get stuck.
        for (let second = 0; second < seconds; second++) await editor.pass(1000, 30);
        expectColour(await editor.preview(), PLACES, wanted);
        expectColour(await editor.exportFrame(), PLACES, wanted);
      }
    });
  }

  inEditor("more shaders after that leave the background its own colour, on the layer and on the scene (#96)", async (editor) => {
    const neutral = parse("shader_adjustment").shaders;
    for (const place of ["layer", "scene"]) {
      if (place === "scene") await editor.load();
      const scene = await fading(editor, "#c04080", 0.01);
      const [background] = scene.layers;
      if (place === "layer") background.shaders.push(...neutral);
      else scene.shaders = neutral;
      await show(editor, { ...scene, layers: [background] });
      await editor.takeOverClock();
      // It builds up from nothing, which takes a while at 1 %.
      await editor.pass(22_000, 1);
      expectColour(await editor.preview(), [PLACES[2]!], COLOURS["#c04080"]);
      expectColour(await editor.exportFrame(), [PLACES[2]!], COLOURS["#c04080"]);
    }
  });

  inEditor("a slow computer fades as fast as others", async (editor) => {
    await show(editor, await fading(editor, "#c04080", 0.02));
    await editor.takeOverClock();
    const seen: Picture[] = [];
    for (const framesPerSecond of [30, 2]) {
      await editor.click("Clear trails", "#file-info-panel");
      await editor.pass(1, 1);
      await editor.pass(1000, framesPerSecond);
      seen.push(await editor.preview());
    }
    const [each, many] = seen.map((picture) => picture.at(...PLACES[2]!));
    expect(each![0]).toBeWithin(60, 110);
    each!.forEach((value, i) => expect(Math.abs(value - many![i]!)).toBeLessThanOrEqual(1));
  });

  inEditor("a sequence fades as the preview does, until nothing is left", async (editor) => {
    const moving = { signaledFields: { panX: "scene.elapsedRatio" } };
    await show(editor, { ...(await fading(editor, "#c04080", 0.2, moving)), duration: 2.5 });
    const sequence = await editor.exportSequence();
    const last = sequence.at(-1)!;
    // The black half of the shape is there at first, and leaves within the first half.
    expect(sequence[0]!.at(8, 64)).toEqual([0, 0, 0, 255]);
    expectColour(last, [[8, 64]], [192, 64, 128]);
    await editor.takeOverClock();
    await editor.click("Clear trails", "#file-info-panel");
    await editor.pass(1, 1);
    await editor.page.click("#play-pause");
    await editor.pass(2000, 60);
    expect((await editor.preview()).differs(sequence[60]!)).toBe(0);
  });

  const withoutFloats = () => {
    const original = WebGL2RenderingContext.prototype.getExtension as Function;
    (WebGL2RenderingContext.prototype as any).getExtension = function (name: string) {
      return name === "EXT_float_blend" ? null : original.call(this, name);
    };
  };

  inEditor("without floats Trail fade leaves no ghost either, and hidden trails wait (#91)", async (editor) => {
    await editor.page.evaluateOnNewDocument(withoutFloats);
    await editor.load();
    const scene = await fading(editor, "#000000", 1);
    await show(editor, { ...scene, layers: scene.layers.slice(1), trailFade: 0.01 });
    await editor.takeOverClock();
    await editor.pass(100, 30);
    await hideShape(editor);
    await editor.pass(1000, 30);
    const each = await editor.exportFrame();
    expect(each.raw(...PLACES[0]!)[3]!).toBeWithin(120, 230);
    // The right half waits meanwhile.
    await editor.setInfo("Width", 48);
    for (let second = 0; second < 8; second++) await editor.pass(1000, 2);
    await editor.setInfo("Width", 96);
    await editor.pass(1, 1);
    const half = await editor.exportFrame();
    expect(half.raw(...PLACES[0]!)).toEqual([0, 0, 0, 0]);
    expect(half.raw(...PLACES[1]!)[3]!).toBeWithin(100, 230);
    for (let second = 0; second < 8; second++) await editor.pass(1000, 30);
    expect((await editor.exportFrame()).raw(...PLACES[1]!)).toEqual([0, 0, 0, 0]);
  });

  // The first can't do it, and the second says that it can.
  for (const [card, prepare] of [
    ["without floats", withoutFloats],
    ["that draws nothing into floats", () => {
      const original = WebGL2RenderingContext.prototype.readPixels as Function;
      (WebGL2RenderingContext.prototype as any).readPixels = function (...args: any[]) {
        if (!(args[6] instanceof Float32Array)) original.apply(this, args);
      };
    }],
  ] as const) {
    inEditor(`a graphics card ${card} shows trails as before, with a ghost`, async (editor) => {
      await editor.page.evaluateOnNewDocument(prepare);
      await editor.load();
      await show(editor, { ...(await fading(editor, "#000000", 0.05)), shaders: parse("shader_adjustment").shaders });
      await editor.takeOverClock();
      await editor.pass(100, 30);
      const shape = await editor.preview();
      expect(shape.at(...PLACES[0]!)).toEqual([255, 255, 255, 255]);
      expect(shape.differs(await editor.exportFrame())).toBe(0);
      await hideShape(editor);
      for (let second = 0; second < 5; second++) await editor.pass(1000, 30);
      // It fades, but stops early.
      expect((await editor.preview()).at(...PLACES[0]!)[0]!).toBeWithin(5, 15);
    });
  }
});

describe("a scene in which nothing changes isn't drawn (#127)", () => {
  /** With `takeOverClock`: long enough for it to stand still, and short enough that it isn't looked at again right after. */
  const settle = async (editor: Editor) => {
    await editor.pass(1700, 60);
    // The graphics card answers between two ticks.
    for (let i = 0; i < 20; i++) {
      await Bun.sleep(5);
      await editor.pass(20, 50);
    }
  };
  /** In half a second at most one drawing, of the scene and of the picture that it becomes. */
  const isStill = async (editor: Editor) => {
    await editor.drawCalls();
    await editor.pass(500, 60);
    const still = await editor.drawCalls();
    await editor.pass(1000, 60);
    // Once in each second it is looked at again.
    return { still, again: await editor.drawCalls() };
  };
  const expectStill = async (editor: Editor, name = "") => {
    const { still, again } = await isStill(editor);
    expect([name, still < 60, again > 0, again < 120]).toEqual([name, true, true, true]);
  };
  const wake = (editor: Editor) => editor.page.evaluate(() => void window.dispatchEvent(new Event("focus")));
  const wipe = (editor: Editor) =>
    editor.page.$eval(".red-viewer canvas", (canvas) => {
      const gl = (canvas as HTMLCanvasElement).getContext("webgl2")!;
      gl.clear(gl.COLOR_BUFFER_BIT);
    });

  inEditor("paused and playing, and every edit is seen in the next frame", async (editor) => {
    const original = await show(editor, parse("picture"));
    await editor.takeOverClock();
    await settle(editor);
    await expectStill(editor, "paused");
    await editor.page.click("#play-pause");
    await settle(editor);
    await expectStill(editor, "playing");
    await editor.page.click("#play-pause");
    await editor.page.click("layer-item .title");

    let before = original;
    const changes = async (what: string, action: () => Promise<unknown>) => {
      await settle(editor);
      await action();
      await editor.pass(17, 60);
      const after = await editor.preview();
      expect([what, after.width !== before.width || after.differs(before) > 0.001]).toEqual([what, true]);
      await settle(editor);
      expect([what, (await editor.preview()).differs(after)]).toEqual([what, 0]);
      before = after;
    };
    await changes("a setting", () => editor.set("layers-panel", "panX", "0.9"));
    await changes("undo", () => editor.click("Undo"));
    expect(before.differs(original)).toBe(0);
    await changes("redo", () => editor.click("Redo"));
    await changes("a shader", () => editor.click("negative", "shaders-panel"));
    await changes("undo of a shader", () => editor.click("Undo"));
    await changes("another size", () => editor.setInfo("Width", 80));
    await changes("the first size", () => editor.setInfo("Width", original.width));
  });

  inEditor("the mouse, the time and modulators wake it", async (editor) => {
    const scene = parse("picture");
    const following = (signal: string, modulators: any[] = []) => ({
      ...structuredClone(scene),
      layers: [scene.layers[0], { ...scene.layers[1], signaledFields: { panX: signal } }],
      modulators,
    });
    await show(editor, following("scene.mouseX"));
    const box = (await (await editor.page.$(".red-viewer canvas"))!.boundingBox())!;
    await editor.page.mouse.move(box.x + 10, box.y + 20);
    await Bun.sleep(1500);
    const left = await editor.preview();
    await editor.page.mouse.move(box.x + 80, box.y + 20);
    await editor.frames(3);
    expect((await editor.preview()).differs(left)).toBeGreaterThan(0.1);

    const [lfo] = parse("modulator_lfo").modulators;
    for (const opened of [following("scene.elapsedRatio"), following(`modulator.${lfo.name}`, [{ ...lfo, hz: 1 }])]) {
      const paused = await show(editor, opened);
      await Bun.sleep(1200);
      await editor.page.click("#play-pause");
      await Bun.sleep(300);
      const playing = await editor.preview();
      expect(playing.differs(paused)).toBeGreaterThan(0.01);
      await Bun.sleep(200);
      expect((await editor.preview()).differs(playing)).toBeGreaterThan(0.01);
    }
  });

  inEditor("what loads late, a video after seeking and a camera are seen", async (editor) => {
    await editor.newFile();
    await editor.stopPlayback();
    await Bun.sleep(1200);
    await editor.pastePicture(302, 536);
    expect((await editor.preview()).colours()).toBeGreaterThan(50);

    const clip = "data:video/webm;base64," + readFileSync(`${FIXTURES}/clip.webm`).toString("base64");
    const scene = parse("picture");
    Object.assign(scene.layers[1], { fillCanvas: true, imageHash: "clip" });
    await editor.openFile(JSON.stringify({ ...scene, assets: { clip }, duration: 1.2 }));
    const grey = async () => (await editor.preview()).at(48, 64)[0]!;
    await editor.page.click("#play-pause");
    while ((await grey()) < 40) await editor.frames();
    await editor.stopPlayback();
    while ((await grey()) > 12) await editor.frames();
    await Bun.sleep(1200);
    for (let i = 0; i < 10; i++) await editor.page.click("#skip-next");
    while ((await grey()) < 40) await editor.frames();

    // The picture of the camera that the browser pretends to have moves all the time, also while the scene is paused.
    if (isFirefox) return;
    await editor.useSmallCameras();
    await editor.allowCamera();
    await editor.newFile();
    await editor.stopPlayback();
    await editor.page.click("add-layer-button:nth-of-type(3) button");
    while ((await editor.preview()).colours() < 2) await editor.frames();
    await Bun.sleep(1500);
    const first = await editor.preview();
    await Bun.sleep(700);
    expect((await editor.preview()).differs(first)).toBeGreaterThan(0.001);
  });

  inEditor("a trail goes on fading, and then the preview stands still", async (editor) => {
    const scene = parse("picture");
    scene.layers.shift();
    Object.assign(scene.layers[0], { scale: 0.3, panX: 0.2 });
    await show(editor, { ...scene, trailFade: 0.03 });
    await editor.takeOverClock();
    await editor.pass(200, 60);
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", "panX", "0.8");
    let last = Infinity;
    const trail = async () => {
      const picture = await editor.preview();
      let sum = 0;
      for (let y = 0; y < picture.height; y++) for (let x = 0; x < 30; x++) sum += picture.at(x, y)[1]!;
      return sum;
    };
    for (let i = 0; i < 5; i++) {
      await editor.pass(700, 60);
      const now = await trail();
      expect(now).toBeLessThan(last);
      last = now;
    }
    await editor.pass(10_000, 60);
    expect(await trail()).toBe(0);
    await settle(editor);
    await expectStill(editor);
  });

  inEditor("it is drawn again after a while, when the tab comes back, and when the graphics card does", async (editor) => {
    const scene = parse("shader_blur");
    const original = await show(editor, scene);
    await editor.takeOverClock();
    await settle(editor);
    await wipe(editor);
    expect((await editor.preview()).differs(original)).toBeGreaterThan(0.5);
    await editor.pass(1000, 60);
    expect((await editor.preview()).differs(original)).toBe(0);
    await settle(editor);
    await wipe(editor);
    await editor.page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
    await editor.pass(17, 60);
    expect((await editor.preview()).differs(original)).toBe(0);

    await settle(editor);
    const loseAndRestore = async () => {
      const canvas = document.querySelector<HTMLCanvasElement>(".red-viewer canvas")!;
      const extension = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
      const restored = new Promise((resolve) => canvas.addEventListener("webglcontextrestored", resolve, { once: true }));
      extension.loseContext();
      (window as any).pass(17);
      await new Promise((resolve) => setTimeout(resolve, 100));
      extension.restoreContext();
      await restored;
    };
    await editor.page.evaluate(loseAndRestore);
    await editor.pass(100, 60);
    expect((await editor.preview()).differs(original)).toBe(0);
    editor.errors = editor.errors.filter((error) => !/context/i.test(error));
  });

  // In groups, as each takes a while without a graphics card.
  const groups = 4;
  for (let group = 0; group < groups; group++) {
    inEditor(`the preview of every shader is up to date while it plays (${group + 1} of ${groups})`, async (editor) => {
      for (const type of AVAILABLE_SHADERS.filter((_, i) => i % groups === group)) {
        await editor.load();
        await show(editor, parse(`shader_${type}`));
        await editor.takeOverClock();
        await editor.page.click("#play-pause");
        // Its time went on since it was drawn last, if it was thought to be still.
        await editor.pass(1450, 20);
        const seen = await editor.preview();
        await wake(editor);
        await editor.page.click("#play-pause");
        await editor.pass(1, 1);
        expect([type, (await editor.preview()).differs(seen)]).toEqual([type, 0]);
      }
    });
  }
});
