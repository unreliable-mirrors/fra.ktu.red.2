import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { AVAILABLE_MODULATORS, AVAILABLE_SHADERS } from "fra.ktu.red-component/dist/helpers/layers.js";
import { Editor, FIXTURES, start, stop, type Picture, type Scene } from "./harness";

beforeAll(start, 30_000);
afterAll(stop, 30_000);

const names = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".red"))
  .map((file) => file.slice(0, -4));
const read = (name: string) => readFileSync(`${FIXTURES}/${name}.red`, "utf8");
const parse = (name: string): Scene => JSON.parse(read(name));

/** A test in a tab of its own, which ends by checking that the page reported no errors. */
function inEditor(name: string, run: (editor: Editor) => Promise<void>) {
  test.concurrent(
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

/** Noise comes out differently for a few pixels, as its coordinates are rounded differently. */
const SAME = 0.005;

/**
 * What these put over the whole scene shows differently in the preview: see the known bugs at the end.
 * For the masks it depends on which picture loads first.
 */
const PREVIEW_DIFFERS = ["shader_luma_key", "shader_mask_from", "shader_mask_to", "shader_scramble"];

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

      const preview = await editor.preview();
      const exported = await editor.exportFrame();
      expect(exported.name).toBe(`${scene.name}.png`);
      expect([exported.width, exported.height]).toEqual([scene.width, scene.height]);
      expect([preview.width, preview.height]).toEqual([scene.width, scene.height]);
      if (!PREVIEW_DIFFERS.includes(name)) expect(preview.differs(exported)).toBeLessThan(SAME);

      const saved = await editor.save();
      expect(saved.name).toBe(`${scene.name}.red`);
      expect(saved.scene).toEqual(scene);
      await editor.openFile(saved.text);
      expect((await editor.save()).scene).toEqual(scene);
    });
  }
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
    expect((await editor.save()).scene).toEqual(scene);
  });
});

/**
 * A bug that is known and not fixed yet: `observe` gives what it `does`, where it `should` give something else.
 * When the bug is fixed the test fails, and asks to be made an ordinary one.
 */
function knownBug<T>(name: string, { should, does }: { should: T; does: T }, observe: (editor: Editor) => Promise<T>) {
  test.concurrent(
    `known bug: ${name}`,
    async () => {
      const editor = await Editor.open();
      try {
        const seen = await observe(editor);
        if (Bun.deepEquals(seen, should)) throw new Error("This bug is fixed: make this an ordinary test, with inEditor.");
        expect<unknown>(seen).toEqual(does);
      } finally {
        await editor.close();
      }
    },
    120_000,
  );
}

const SCENE_SIGNALS = ["width", "height", "mouseX", "mouseY", "elapsedTime", "elapsedRatio"].map((name) => `scene.${name}`);
const NO_ID = "Cannot read properties of undefined (reading 'id')";

describe("New File (#24)", () => {
  // The old modulator's item in the panel is drawn again after its modulator is gone, which stops the change half-way.
  knownBug(
    "New File fails when the scene has a modulator, and the modulator stays in Signals",
    {
      should: { errors: [], signals: SCENE_SIGNALS },
      does: { errors: [NO_ID], signals: [...SCENE_SIGNALS, "modulator.lfo_2"] },
    },
    async (editor) => {
      await show(editor, parse("modulator_lfo"));
      await editor.newFile();
      await editor.frames();
      return { errors: editor.errors, signals: await editor.signals() };
    },
  );

  // Opening replaces the scene in the same way. The new modulators never start, so nothing in the new scene moves.
  knownBug(
    "opening a file fails when the scene has a modulator, and the new modulators don't run",
    {
      should: { errors: [], signals: [...SCENE_SIGNALS, "modulator.ring_2"] },
      does: { errors: [NO_ID], signals: [...SCENE_SIGNALS, "modulator.lfo_2"] },
    },
    async (editor) => {
      await show(editor, parse("modulator_lfo"));
      await show(editor, parse("modulator_ring"));
      return { errors: editor.errors, signals: await editor.signals() };
    },
  );

  // Both the autosaved scene and the copy for Restore Session have to fit into the browser's 5 MB.
  knownBug(
    "New File can't keep the last session when a picture takes more than half of the storage",
    { should: { quota: 0, restorable: true }, does: { quota: 1, restorable: false } },
    async (editor) => {
      await editor.pastePicture(900, 900, true);
      expect(editor.errors).toEqual([]);
      await editor.newFile();
      await editor.frames();
      return {
        quota: editor.errors.filter((error) => error.includes("'lastSessionState' exceeded the quota")).length,
        restorable: (await editor.page.$(".restore-session-row")) !== null,
      };
    },
  );
});

describe("other bugs", () => {
  knownBug(
    "a picture that fills the storage is not autosaved, and pasting it throws",
    { should: [], does: ["Failed to execute 'setItem' on 'Storage': Setting the value of 'autosavedState' exceeded the quota."] },
    async (editor) => {
      await editor.pastePicture(1300, 1300, true);
      return editor.errors;
    },
  );

  // The library places a layer by `rotation`, which files from before 9 August 2026 lack.
  knownBug("the pictures of an old file don't show", { should: "as before", does: "black" }, async (editor) => {
    const old = await show(editor, parse("old_picture"));
    await editor.load();
    const now = await show(editor, parse("picture"));
    if (old.differs(now) === 0) return "as before";
    return old.colours() === 1 && old.at(0, 0).join() === "0,0,0,255" ? "black" : "something else";
  });

  // The library rounded at 0.5 before it had `threshold`, and takes a missing one as something else.
  knownBug("Posterize in an old file looks different", { should: "as before", does: "different" }, async (editor) => {
    const scene = parse("old_posterize");
    const old = await show(editor, scene);
    scene.layers[1].shaders[0].threshold = 0.5;
    await editor.load();
    return old.differs(await show(editor, scene)) < SAME ? "as before" : "different";
  });

  // The library keeps what it drew for a layer with the same id, together with the layer's old settings.
  knownBug("opening the same file again shows the edits that it doesn't have", { should: 0.5, does: 0.9 }, async (editor) => {
    const scene = parse("picture");
    const original = await show(editor, scene);
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", "panX", "0.9");
    await editor.frames();
    const moved = await editor.preview();
    expect(moved.differs(original)).toBeGreaterThan(0.1);
    const again = await show(editor, scene);
    expect((await editor.save()).scene).toEqual(scene);
    return again.differs(original) === 0 ? 0.5 : again.differs(moved) === 0 ? 0.9 : NaN;
  });

  // The preview is not cleared between frames, so what is half transparent adds up until it is opaque. The export starts empty.
  knownBug("Luma Key on the whole scene looks different in the export", { should: "same", does: "different" }, async (editor) => {
    const preview = await show(editor, parse("shader_luma_key"));
    return preview.differs(await editor.exportFrame()) < SAME ? "same" : "different";
  });

  // The same cause: the preview keeps the trail.
  knownBug("without a background a moved picture leaves a trail that the export lacks", { should: "same", does: "trail" }, async (editor) => {
    const scene = parse("picture");
    scene.layers.shift();
    scene.layers[0].scale = 0.4;
    await show(editor, scene);
    await editor.page.click("layer-item .title");
    await editor.set("layers-panel", "panX", "0.9");
    await editor.frames();
    return (await editor.preview()).differs(await editor.exportFrame()) === 0 ? "same" : "trail";
  });

  // 6 to 9 % of the pixels: probably because its noise depends on exact coordinates, which an export rounds differently.
  knownBug("Scramble comes out differently in the export", { should: "same", does: "different" }, async (editor) => {
    const preview = await show(editor, parse("shader_scramble"));
    return preview.differs(await editor.exportFrame()) < SAME ? "same" : "different";
  });

  // The settings that take no signal draw something that is not an element.
  for (const modulator of ["random", "compressor"]) {
    knownBug(`the settings of ${modulator} report errors`, { should: "none", does: "errors" }, async (editor) => {
      await editor.click(modulator, "modulators-panel");
      await editor.page.waitForSelector("modulator-item .settings");
      expect(editor.errors.filter((error) => !error.includes("parameter 1 is not of type 'Node'"))).toEqual([]);
      return editor.errors.length > 0 ? "errors" : "none";
    });
  }
});
