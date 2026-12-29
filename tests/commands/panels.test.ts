import { resetScene, savedScene, scene, store } from "./scene";
import { AddLayerCommand } from "../../src/editor/commands/layers/add_layer_command";
import { SetLayerFieldCommand } from "../../src/editor/commands/layers/set_layer_field_command";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { EventDispatcher } from "fra.ktu.red-component";
import { executeCommand, redoCommand, undoCommand } from "../../src/ktu/helpers/commands_manager";
import { getTrailFade } from "../../src/editor/helpers/trail_fade";
import { AddShaderCommand } from "../../src/editor/commands/shaders/add_shader_command";
import { ActivateThingCommand } from "../../src/editor/commands/activate_thing_command";
import { ToggleShaderCommand } from "../../src/editor/commands/shaders/toggle_shader_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { EditorUIComponent } from "../../src/editor/ui/editor_ui";
import { formatSeconds } from "../../src/editor/ui/panels/components/running_recordings";

/**
 * The parts of a replaced scene are announced in the order in which somebody first listened to
 * them. The editor draws every item again when the width changes: here that comes first, while
 * the lists still show the old scene.
 */
describe("a new scene while the panels show the old one", () => {
  const drawItems = () => store.touchIds("editorScene");
  let ui: Element;

  beforeEach(() => {
    resetScene();
    EventDispatcher.getInstance().addEventListener("editorScene.width", "update", drawItems);
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
  });
  afterEach(() => {
    ui.remove();
    EventDispatcher.getInstance().removeEventListener("editorScene.width", "update", drawItems);
  });

  const titles = () =>
    [...ui.querySelectorAll("layer-item, shader-item, modulator-item")].map(
      (item) => item.querySelector(".title")?.textContent,
    );

  for (const [thing, id] of Object.entries({ layer: 2, "layer's shader": 22, "scene's shader": 12, modulator: 32 })) {
    test(`with a ${thing} selected`, () => {
      executeCommand(new ActivateThingCommand(id));
      expect(ui.querySelectorAll(".active .settings generic-input").length).toBeGreaterThan(0);
      const keys = EventDispatcher.getInstance().listenerKeys();
      expect(keys.indexOf("editorScene.width")).toBeLessThan(keys.indexOf("editorScene.layers"));

      executeCommand(new NewStateCommand());
      expect(titles()).toEqual([expect.stringMatching(/^background_\d+$/)]);
      // Nothing of the old scene is still waiting for changes.
      expect(EventDispatcher.getInstance().listenerKeys().filter((key) => key.includes(".!"))).toHaveLength(2);
    });
  }
});

describe("the menu of cameras (#27)", () => {
  type Device = Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">;
  let devices: Device[] = [];
  const mediaDevices = Object.assign(new EventTarget(), { enumerateDevices: async () => devices });
  const camera = (deviceId: string, label = ""): Device => ({ kind: "videoinput", deviceId, label });
  let ui: Element;

  beforeAll(() => {
    Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices, configurable: true });
  });
  afterAll(() => {
    delete (navigator as any).mediaDevices;
  });
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
    executeCommand(new AddLayerCommand("camera"));
  });
  afterEach(() => ui.remove());

  const connect = async (...connected: Device[]) => {
    devices = [{ kind: "audioinput", deviceId: "m", label: "Microphone" }, ...connected];
    mediaDevices.dispatchEvent(new Event("devicechange"));
    await Bun.sleep(1);
  };
  const choose = (id: string) => executeCommand(new SetLayerFieldCommand(store.getStore("activeThingId"), "cameraId", id));
  /** Which one is chosen is for the browser tests: happy-dom selects another while options are added. */
  const menu = () => [...ui.querySelectorAll("camera-select option")].map((option) => option.textContent);

  test("names them, by number while the browser hides the names", async () => {
    await connect(camera("a"), camera("b"));
    expect(menu()).toEqual(["Default camera", "Camera 1", "Camera 2"]);
    await connect(camera("a", "Front"), camera("b", "Back"));
    expect(menu()).toEqual(["Default camera", "Front", "Back"]);
  });

  test("keeps one that is not connected, until it is", async () => {
    await connect(camera("a", "Front"));
    choose("b");
    expect(menu()).toEqual(["Default camera", "Front", "Unknown camera (not connected)"]);
    await connect(camera("a", "Front"), camera("b", "Back"));
    expect(menu()).toEqual(["Default camera", "Front", "Back"]);
  });

  test("doesn't say that one is missing while the browser hides them", async () => {
    await connect(camera(""));
    choose("b");
    expect(menu()).toEqual(["Default camera", "Chosen camera"]);
  });

  test("without a picture there is none to take, and it says why (#26)", async () => {
    const why = async () => {
      // It looks every 250 ms.
      await Bun.sleep(300);
      expect(ui.querySelector<HTMLButtonElement>("take-picture-button button")!.disabled).toBe(true);
      return ui.querySelector("take-picture-button .reason")!.textContent!.trim();
    };
    await connect(camera("a", "Front"));
    expect(await why()).toBe("Waiting for the camera");
    await connect();
    expect(await why()).toBe("No camera is connected");
  });
});

describe("the button for all shaders of a layer (#28)", () => {
  let ui: Element;
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
  });
  afterEach(() => ui.remove());

  const button = () => ui.querySelector<HTMLElement>("layer-item .active toggle-layer-shaders-button span");
  const visible = () => scene().layers[1].shaders.map((shader) => shader.visible);

  test("hides them all, shows them all, and each is one undo", () => {
    store.getStore("editorScene.layers.!2.shaders")[1].visible = false;
    button()!.click();
    expect(visible()).toEqual([false, false, false]);
    expect(button()!.title).toBe("Show all shaders");
    button()!.click();
    expect(visible()).toEqual([true, true, true]);
    undoCommand();
    expect(visible()).toEqual([false, false, false]);
    undoCommand();
    expect(visible()).toEqual([true, false, true]);
    expect(button()!.title).toBe("Hide all shaders");
  });

  test("follows shaders that are hidden one by one", () => {
    for (const id of [21, 22, 23]) {
      expect(button()!.title).toBe("Hide all shaders");
      executeCommand(new ToggleShaderCommand("editorScene.layers.!2.shaders", id));
    }
    expect(button()!.title).toBe("Show all shaders");
  });

  test("isn't there without shaders", () => {
    executeCommand(new ActivateThingCommand(3));
    expect(ui.querySelector("layer-item .active")).not.toBeNull();
    expect(button()).toBeNull();
  });
});

describe("the number fields of a shader", () => {
  let ui: Element;
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
    executeCommand(new AddShaderCommand("rainbow_halo"));
  });
  afterEach(() => ui.remove());

  const halo = () => store.getStore("editorScene.shaders").find((shader: any) => shader.type === "rainbow_halo");
  const input = (field: string) =>
    [...ui.querySelectorAll<HTMLInputElement & { setting?: any }>(".active .settings generic-input")]
      .find((item) => item.setting.field === field)!
      .querySelector("input")!;
  const type = (field: string, value: string) => {
    const element = input(field);
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    return element;
  };

  for (const [field, typed] of Object.entries({ arms: 7, glow: 0.25, twist: -90 })) {
    test(`${field} keeps its number while the field is empty, and shows it again (#79)`, () => {
      type(field, String(typed));
      expect(halo()[field]).toBe(typed);
      const element = type(field, "");
      expect(halo()[field]).toBe(typed);
      element.dispatchEvent(new Event("blur"));
      expect(input(field).value).toBe(String(typed));
    });
  }

  test("the arrows of twist go below 0 (#78)", () => {
    expect(Number(input("twist").min)).toBeLessThan(0);
    expect(input("arms").min).toBe("0");
  });
});

describe("the size of an Anaglyph (#116)", () => {
  let ui: Element;
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
    executeCommand(new AddShaderCommand("anaglyph"));
  });
  afterEach(() => ui.remove());

  const anaglyph = () => store.getStore("editorScene.shaders").find((shader: any) => shader.type === "anaglyph");
  const input = (field: string) =>
    [...ui.querySelectorAll<HTMLInputElement & { setting?: any }>(".active .settings generic-input")]
      .find((item) => item.setting.field === field)!
      .querySelector("input")!;

  test("can be below 0, and undo puts it back", () => {
    const size = input("pixelSize");
    expect(Number(size.min)).toBeLessThan(0);
    size.value = "-10";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    expect(anaglyph().pixelSize).toBe(-10);
    undoCommand();
    expect(anaglyph().pixelSize).toBe(10);
  });

  test("dry/wet has alpha too, as the copies are where the picture is transparent", () => {
    for (const field of ["redDryWet", "greenDryWet", "blueDryWet", "alphaDryWet"]) {
      const amount = input(field);
      amount.value = "0";
      amount.dispatchEvent(new Event("input", { bubbles: true }));
      expect(anaglyph()[field]).toBe(0);
    }
  });
});

describe("the steps and flat colours of a Bichromatic Split that lacks them (#22)", () => {
  let ui: Element;
  let before: any;
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
    executeCommand(new AddShaderCommand("bichromatic_split"));
    delete split().steps;
    delete split().flatColors;
    executeCommand(new ActivateThingCommand(11));
    executeCommand(new ActivateThingCommand(split().id));
    before = structuredClone(split());
  });
  afterEach(() => ui.remove());

  const split = () => store.getStore("editorScene.shaders").find((shader: any) => shader.type === "bichromatic_split");
  const input = (field: string) =>
    [...ui.querySelectorAll<HTMLInputElement & { setting?: any }>(".active .settings generic-input")]
      .find((item) => item.setting.field === field)!
      .querySelector("input")!;

  test("are set from the panel, and undo takes them away again", () => {
    expect(input("flatColors").checked).toBeFalsy();
    input("steps").value = "4";
    input("steps").dispatchEvent(new Event("input", { bubbles: true }));
    expect(split()).toEqual({ ...before, steps: 4 });
    input("flatColors").checked = true;
    input("flatColors").dispatchEvent(new Event("input", { bubbles: true }));
    expect(split()).toEqual({ ...before, steps: 4, flatColors: true });
    undoCommand();
    undoCommand();
    expect(split()).toStrictEqual(before);
    redoCommand();
    redoCommand();
    expect(split()).toEqual({ ...before, steps: 4, flatColors: true });
  });
});

describe("Trail fade (#91)", () => {
  let ui: Element;
  beforeEach(() => {
    resetScene();
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
  });
  afterEach(() => ui.remove());

  const input = () => ui.querySelector<HTMLInputElement>('input[name="trailFade"]')!;
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const seen = () => [input().value, getTrailFade()];

  test("a scene without it has 0, and keeps up with undo, New File and Open File", () => {
    expect(scene()).not.toHaveProperty("trailFade");
    expect(seen()).toEqual(["0", 0]);
    type("0.05");
    expect(savedScene()).toHaveProperty("trailFade", 0.05);
    undoCommand();
    expect(seen()).toEqual(["0", 0]);
    expect(scene()).not.toHaveProperty("trailFade");
    redoCommand();
    expect(seen()).toEqual(["0.05", 0.05]);
    const file = { ...savedScene(), trailFade: 0.2 };
    executeCommand(new NewStateCommand());
    expect(seen()).toEqual(["0", 0]);
    executeCommand(new NewStateCommand(file));
    expect(seen()).toEqual(["0.2", 0.2]);
  });

  test("stays between 0 and 1, whatever is typed or in a file", () => {
    for (const [typed, fade] of [["7", 1], ["", 1], ["-1", 0]] as const) {
      type(typed);
      input().dispatchEvent(new Event("blur"));
      expect(seen()).toEqual([String(fade), fade]);
    }
    for (const [held, fade] of [[-1, 0], [7, 1], ["0.5", 0], [null, 0]]) {
      store.setStore("editorScene.trailFade", held);
      expect(getTrailFade()).toBe(fade as number);
    }
  });
});

test("the time of a running recording is in minutes and seconds (#104)", () => {
  expect([0, 9, 12, 59, 60, 61, 600].map(formatSeconds)).toEqual(["0:00", "0:09", "0:12", "0:59", "1:00", "1:01", "10:00"]);
});

test("the editor and the library use the same pixi.js", async () => {
  const lock = await Bun.file(`${import.meta.dir}/../../bun.lock`).text();
  expect(lock.match(/"pixi\.js@[^"]+"/g)).toHaveLength(1);
});
