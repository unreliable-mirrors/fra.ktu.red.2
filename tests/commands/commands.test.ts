import { resetScene, savedScene, scene, snapshot, store } from "./scene";
import { addCamera, exporting, notUndoable, undoable } from "./cases";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  AVAILABLE_LAYERS,
  AVAILABLE_MODULATORS,
  AVAILABLE_SHADERS,
  EventDispatcher,
  type SceneState,
} from "fra.ktu.red-component";
import { subscribeToModulatorUpdates } from "fra.ktu.red-component/dist/managers/modulator_manager";
import {
  canRedo,
  canUndo,
  executeCommand,
  redoCommand,
  undoCommand,
} from "../../src/ktu/helpers/commands_manager";
import {
  exportFrame,
  exportSequence,
} from "../../src/editor/helpers/export_manager";
import type { ICommand } from "../../src/editor/commands/icommand";
import { ActivateThingCommand } from "../../src/editor/commands/activate_thing_command";
import { AddLayerCommand } from "../../src/editor/commands/layers/add_layer_command";
import { CameraToLayerCommand } from "../../src/editor/commands/layers/camera_to_layer_command";
import { DuplicateLayerCommand } from "../../src/editor/commands/layers/duplicate_layer_command";
import { MoveLayerDownCommand } from "../../src/editor/commands/layers/move_layer_down_command";
import { MoveLayerUpCommand } from "../../src/editor/commands/layers/move_layer_up_command";
import { RemoveLayerCommand } from "../../src/editor/commands/layers/remove_layer_command";
import { SetLayerFieldCommand } from "../../src/editor/commands/layers/set_layer_field_command";
import { LoadFileCommand } from "../../src/editor/commands/load_file_command";
import { AddModulatorCommand } from "../../src/editor/commands/modulators/add_modulator_command";
import { AssignSignalCommand } from "../../src/editor/commands/modulators/assign_signal_command";
import { DuplicateModulatorCommand } from "../../src/editor/commands/modulators/duplicate_modulator_command";
import { RemoveModulatorCommand } from "../../src/editor/commands/modulators/remove_modulator_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { SaveStateCommand } from "../../src/editor/commands/save_state_command";
import { AddShaderCommand } from "../../src/editor/commands/shaders/add_shader_command";
import { DuplicateShaderCommand } from "../../src/editor/commands/shaders/duplicate_shader_command";
import { MoveShaderDownCommand } from "../../src/editor/commands/shaders/move_shader_down_command";
import { MoveShaderUpCommand } from "../../src/editor/commands/shaders/move_shader_up_command";
import { SetShaderFieldCommand } from "../../src/editor/commands/shaders/set_shader_field_command";

beforeEach(resetScene);

describe("every command has a test", () => {
  const folder = join(import.meta.dir, "../../src/editor/commands");
  const files = [...new Bun.Glob("**/*.{ts,tsx}").scanSync(folder)]
    .filter((file) => file !== "icommand.ts")
    .sort();
  const found: string[] = [];

  for (const file of files) {
    test(file.replaceAll("\\", "/"), async () => {
      const commands = Object.values(await import(join(folder, file))).filter(
        (value): value is new (...args: never[]) => ICommand =>
          typeof value === "function" && "execute" in (value.prototype ?? {}),
      );
      expect(commands).not.toBeEmpty();

      for (const command of commands) {
        found.push(command.name);
        const made = [
          ...(undoable[command.name] ?? []).map((c) => {
            resetScene();
            c.arrange?.();
            return c.command();
          }),
          ...[notUndoable[command.name]?.(), exporting[command.name]?.()],
        ].filter((c) => c !== undefined);

        // Nothing made: the command is missing in cases.ts.
        expect(made, `cases for ${command.name}`).not.toBeEmpty();
        for (const instance of made) {
          expect(instance).toBeInstanceOf(command);
          expect(instance.undoable !== false, "undoable").toBe(
            !(command.name in { ...notUndoable, ...exporting }),
          );
        }
      }
    });
  }

  test("and no test is left of a command that is gone", () => {
    expect(found.sort()).toEqual(
      Object.keys({ ...undoable, ...notUndoable, ...exporting }).sort(),
    );
  });
});

describe("undo and redo", () => {
  for (const [command, cases] of Object.entries(undoable)) {
    for (const c of cases) {
      const undoTest = c.undoFails ? test.failing : test;
      const redoTest = c.redoFails ? test.failing : test;

      undoTest(`undo ${command}: ${c.name}`, () => {
        c.arrange?.();
        const before = snapshot();
        executeCommand(c.command());
        undoCommand();
        expect(snapshot()).toEqual(before);
        redoCommand();
        undoCommand();
        expect(snapshot()).toEqual(before);
      });

      redoTest(`redo ${command}: ${c.name}`, () => {
        c.arrange?.();
        const before = snapshot();
        executeCommand(c.command());
        const after = snapshot();
        expect(after).not.toEqual(before);
        undoCommand();
        redoCommand();
        expect(snapshot()).toEqual(after);
      });
    }
  }

  test("undo Add* gives back the number used in the name", () => {
    const before = savedScene();
    executeCommand(new AddLayerCommand("background"));
    undoCommand();
    expect(savedScene()).toEqual(before);
  });

  test("the number in the name: no two things get the same one", () => {
    const add = [
      () => new AddLayerCommand("background"),
      () => new AddShaderCommand("blur"),
      () => new AddShaderCommand("blur", 2),
      () => new AddModulatorCommand("lfo"),
    ];
    const before = savedScene();
    add.forEach((make) => executeCommand(make()));
    const after = savedScene();
    expect(after.counter).toBe(24);
    add.forEach(() => undoCommand());
    expect(savedScene()).toEqual(before);
    add.forEach(() => redoCommand());
    expect(savedScene()).toEqual(after);

    undoCommand();
    undoCommand();
    add.forEach((make) => executeCommand(make()));
    const names = [
      ...scene().layers.flatMap((layer) => [layer, ...layer.shaders]),
      ...scene().shaders,
      ...scene().modulators,
    ].map((thing) => thing.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("undo Add* leaves the number of a file without one missing", () => {
    delete (scene() as Partial<SceneState>).counter;
    const before = savedScene();
    executeCommand(new AddModulatorCommand("lfo"));
    undoCommand();
    expect(savedScene()).toEqual(before);
    redoCommand();
    expect(scene().counter).toBe(1);
  });

  test("undo LoadFileCommand takes the file out of the scene", () => {
    const before = savedScene();
    executeCommand(
      new LoadFileCommand("editorScene", 2, "data:image/png;base64,AAAA"),
    );
    const after = savedScene();
    undoCommand();
    expect(savedScene()).toEqual(before);
    redoCommand();
    expect(savedScene()).toEqual(after);
  });

  test("undo LoadFileCommand keeps a file that another layer uses", () => {
    const load = (id: number) =>
      new LoadFileCommand("editorScene", id, "data:image/png;base64,AAAA");
    executeCommand(load(2));
    const before = savedScene();
    executeCommand(load(3));
    undoCommand();
    expect(savedScene()).toEqual(before);
    expect(Object.keys(scene().assets)).toHaveLength(1);
  });

  test("undo LoadFileCommand keeps a file that undoing a removal needs", () => {
    const load = (id: number) =>
      new LoadFileCommand("editorScene", id, "data:image/png;base64,AAAA");
    executeCommand(load(2));
    const before = savedScene();
    executeCommand(new RemoveLayerCommand(scene().layers[1]));
    executeCommand(load(3));
    undoCommand();
    undoCommand();
    expect(savedScene()).toEqual(before);
  });

  test("undo LoadFileCommand keeps the picture if there was nothing to load", () => {
    executeCommand(
      new LoadFileCommand("editorScene", 2, "data:image/png;base64,AAAA"),
    );
    const before = savedScene();
    executeCommand(new LoadFileCommand("editorScene", 2, "https://a.b/c.png"));
    undoCommand();
    expect(savedScene()).toEqual(before);
  });
});

// #50: while a scene is shown, the library takes a removed modulator off every field by itself.
describe("removing a modulator while the library shows the scene", () => {
  beforeEach(() => {
    store.setStore("application", { ticker: { add() {} } });
    subscribeToModulatorUpdates("editorScene");
    store.touch("editorScene.modulators");
  });
  afterEach(() => {
    delete EventDispatcher.getInstance()._listeners["editorScene.modulators"];
    store.setStore("instances", {});
    store.setStore("application", undefined);
  });

  for (const c of undoable.RemoveModulatorCommand) {
    test(`${c.name}: undone and redone`, () => {
      c.arrange?.();
      store.touch("editorScene.modulators");
      const before = snapshot();
      executeCommand(c.command());
      const after = snapshot();
      expect(JSON.stringify(after)).not.toContain('"modulator.');
      for (let i = 0; i < 2; i++) {
        undoCommand();
        expect(snapshot()).toEqual(before);
        redoCommand();
        expect(snapshot()).toEqual(after);
      }
    });
  }

  test("a layer that was removed before keeps its assignment", () => {
    const [modulator] = scene().modulators;
    scene().layers[2].signaledFields.panX = "modulator." + modulator.name;
    const before = snapshot();
    executeCommand(new RemoveLayerCommand(scene().layers[2]));
    executeCommand(new RemoveModulatorCommand(modulator));
    undoCommand();
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  test("what followed it is drawn again, after every step", () => {
    const [modulator] = scene().modulators;
    scene().layers[2].signaledFields.panX = "modulator." + modulator.name;
    const seen: (string | undefined)[] = [];
    const see = (layer: any) => seen.push(layer.signaledFields.panX);
    const dispatcher = EventDispatcher.getInstance();
    dispatcher.addEventListener("editorScene.layers.!3", "update", see);
    const last = (step: () => void) => {
      seen.length = 0;
      step();
      return seen.at(-1) ?? (seen.length ? "nothing" : "not drawn");
    };
    try {
      const command = new RemoveModulatorCommand(modulator);
      expect(last(() => executeCommand(command))).toBe("nothing");
      expect(last(undoCommand)).toBe("modulator." + modulator.name);
      expect(last(redoCommand)).toBe("nothing");
    } finally {
      dispatcher.removeEventListener("editorScene.layers.!3", "update", see);
    }
  });
});

describe("what the commands do", () => {
  test("every layer, shader and modulator of the library can be added", () => {
    for (const type of AVAILABLE_LAYERS) {
      executeCommand(new AddLayerCommand(type));
      expect(scene().layers.at(-1)!.type).toBe(type);
    }
    for (const type of AVAILABLE_SHADERS) {
      executeCommand(new AddShaderCommand(type));
      expect(scene().shaders.at(-1)!.type).toBe(type);
    }
    for (const type of AVAILABLE_MODULATORS) {
      executeCommand(new AddModulatorCommand(type));
      expect(scene().modulators.at(-1)!.type).toBe(type);
    }
  });

  test("moving a layer past either end changes nothing, nor does its undo", () => {
    const before = snapshot();
    for (const command of [
      new MoveLayerDownCommand(1),
      new MoveLayerUpCommand(3),
    ]) {
      executeCommand(command);
      expect(snapshot()).toEqual(before);
      undoCommand();
      expect(snapshot()).toEqual(before);
    }
  });

  // The buttons are guarded, so this doesn't happen by clicking.
  test("moving the last shader up changes nothing", () => {
    const before = snapshot();
    executeCommand(new MoveShaderUpCommand(13));
    expect(snapshot()).toEqual(before);
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  // The buttons are guarded here too.
  test("undoing a move down of the first shader changes nothing", () => {
    const before = snapshot();
    executeCommand(new MoveShaderDownCommand(11));
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  test("ActivateThingCommand selects, and stays out of the history", () => {
    executeCommand(new ActivateThingCommand(3));
    expect(store.getStore("activeThingId")).toBe(3);
    expect(canUndo()).toBe(false);
  });

  test("NewStateCommand starts afresh and empties the history", () => {
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.1));
    executeCommand(new SetLayerFieldCommand(2, "panY", 0.1));
    undoCommand();
    executeCommand(new NewStateCommand());
    expect(scene().layers.map((layer) => layer.type)).toEqual(["background"]);
    expect(scene().shaders).toEqual([]);
    expect(store.getStore("activeThingId")).toBeNull();
    expect(canUndo()).toBe(false);
    expect(canRedo()).toBe(false);
  });

  test("NewStateCommand opens the scene that it is given", () => {
    const opened: SceneState = { ...savedScene(), name: "opened" };
    executeCommand(new NewStateCommand(opened));
    expect(scene()).toBe(opened);
  });

  test("SaveStateCommand downloads the scene, and leaves scene and history alone", () => {
    const links: HTMLAnchorElement[] = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      links.push(this);
    };
    const before = savedScene();
    try {
      executeCommand(new SaveStateCommand());
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
    expect(links.map((link) => link.download)).toEqual(["test.red"]);
    const content = links[0].getAttribute("href")!;
    expect(
      JSON.parse(decodeURIComponent(content.slice(content.indexOf(",") + 1))),
    ).toEqual(before);
    expect(savedScene()).toEqual(before);
    expect(canUndo()).toBe(false);
  });

  test("the export commands export, and leave the scene alone", () => {
    // Both are mocks, see setup.ts.
    const before = savedScene();
    for (const make of Object.values(exporting)) {
      executeCommand(make());
    }
    expect(exportFrame).toHaveBeenCalledWith("editorScene");
    expect(exportSequence).toHaveBeenCalledWith("editorScene", "zip");
    expect(savedScene()).toEqual(before);
  });
});

// #21: also what is nested, at any depth.
describe("a copy is independent of its original", () => {
  test("own fields", () => {
    executeCommand(new DuplicateLayerCommand(2));
    const [, original, copy] = scene().layers;
    executeCommand(new SetLayerFieldCommand(copy.id, "panX", 0.1));
    expect((original as any).panX).toBe(0.5);
  });

  test("DuplicateLayerCommand: a field of a shader (#21)", () => {
    executeCommand(new DuplicateLayerCommand(2));
    const [, original, copy] = scene().layers;
    executeCommand(
      new SetShaderFieldCommand(
        copy.shaders[0].id,
        "pixelSize",
        99,
        `editorScene.layers.!${copy.id}.shaders`,
      ),
    );
    expect((copy.shaders[0] as any).pixelSize).toBe(99);
    expect((original.shaders[0] as any).pixelSize).toBe(10);
  });

  test("DuplicateLayerCommand: an added shader (#21)", () => {
    executeCommand(new DuplicateLayerCommand(2));
    const [, original, copy] = scene().layers;
    executeCommand(new AddShaderCommand("blur", copy.id));
    expect(copy.shaders).toHaveLength(4);
    expect(original.shaders).toHaveLength(3);
  });

  test("DuplicateLayerCommand: an assigned signal (#21)", () => {
    executeCommand(new DuplicateLayerCommand(2));
    const [, original, copy] = scene().layers;
    executeCommand(
      new AssignSignalCommand(
        copy.id,
        "panX",
        "signal.a",
        "editorScene.layers",
      ),
    );
    expect(original.signaledFields).toEqual({});
  });

  test("DuplicateShaderCommand: an assigned signal", () => {
    executeCommand(new DuplicateShaderCommand(11));
    executeCommand(
      new AssignSignalCommand(
        scene().shaders.at(-1)!.id,
        "pixelSize",
        "signal.a",
        "editorScene.shaders",
      ),
    );
    expect(scene().shaders[0].signaledFields).toEqual({});
  });

  test("DuplicateModulatorCommand: an assigned signal", () => {
    executeCommand(new DuplicateModulatorCommand(31));
    executeCommand(
      new AssignSignalCommand(
        scene().modulators[1].id,
        "hz",
        "signal.a",
        "editorScene.modulators",
      ),
    );
    expect(scene().modulators[0].signaledFields).toEqual({});
  });

  test("DuplicateLayerCommand: no object belongs to both, and no id is used twice", () => {
    scene().layers[1].shaders[0].signaledFields.pixelSize = "signal.a";
    executeCommand(new DuplicateLayerCommand(2));
    const [, original, copy] = scene().layers;

    const objects = (value: unknown): object[] =>
      value && typeof value === "object"
        ? [value, ...Object.values(value).flatMap(objects)]
        : [];
    const own = new Set(objects(original));
    expect(objects(copy).filter((object) => own.has(object))).toEqual([]);

    const ids = [
      ...scene().layers.flatMap((l) => [l, ...l.shaders]),
      ...scene().shaders,
      ...scene().modulators,
    ].map((thing) => thing.id);
    expect(new Set(ids).size).toBe(ids.length);

    // Besides ids and the name of the layer, they are the same.
    const withoutIds = (layer: typeof copy) => ({
      ...layer,
      id: 0,
      name: "",
      shaders: layer.shaders.map((shader) => ({ ...shader, id: 0 })),
    });
    expect(withoutIds(copy)).toEqual(withoutIds(original));
  });

  test("DuplicateLayerCommand: a mask keeps its layer, unless that is the copied one", () => {
    const [mask, self] = scene().layers[1].shaders as any[];
    mask.baseLayerId = 3;
    self.maskLayerId = 2;
    executeCommand(new DuplicateLayerCommand(2));
    const copy = scene().layers[2];
    expect((copy.shaders[0] as any).baseLayerId).toBe(3);
    expect((copy.shaders[1] as any).maskLayerId).toBe(copy.id);
    expect(self.maskLayerId).toBe(2);
  });

  test("DuplicateLayerCommand: an RGBlend keeps its layer, unless that is the copied one", () => {
    const [other, self] = scene().layers[1].shaders as any[];
    other.blendLayerId = 3;
    self.blendLayerId = 2;
    executeCommand(new DuplicateLayerCommand(2));
    const copy = scene().layers[2];
    expect((copy.shaders[0] as any).blendLayerId).toBe(3);
    expect((copy.shaders[1] as any).blendLayerId).toBe(copy.id);
    expect(self.blendLayerId).toBe(2);
  });

  test("DuplicateLayerCommand: a Datamosh keeps its layer, unless that is the copied one or itself", () => {
    const [other, self, none] = scene().layers[1].shaders as any[];
    other.movementLayerId = 3;
    self.movementLayerId = 2;
    executeCommand(new DuplicateLayerCommand(2));
    const copy = scene().layers[2];
    expect(copy.shaders.map((shader: any) => shader.movementLayerId)).toEqual([3, copy.id, undefined]);
    expect(self.movementLayerId).toBe(2);
    expect(none.movementLayerId).toBeUndefined();
  });

  test("DuplicateModulatorCommand: two copies have two names, for the signals", () => {
    executeCommand(new DuplicateModulatorCommand(31));
    executeCommand(new DuplicateModulatorCommand(31));
    const names = scene().modulators.map((modulator) => modulator.name);
    expect(new Set(names).size).toBe(5);
  });
});

describe("a picture from a camera layer (#26)", () => {
  const JPEG = "data:image/jpeg;base64,AAAA";
  const take = (content = JPEG) => executeCommand(new CameraToLayerCommand(2, content, "picture"));

  test("is a layer right above it, in the same place, with its signals and copies of its shaders", () => {
    addCamera();
    const camera = scene().layers[1] as any;
    Object.assign(camera, { panX: 0.1, anchorY: 0.9, scale: 2, angle: 30, rotation: 1, hFlip: true, fillCanvas: true });
    camera.signaledFields = { panY: "signal.a" };
    camera.shaders[0].signaledFields = { pixelSize: "signal.b" };
    camera.shaders[1].maskLayerId = 2;
    camera.shaders[2].baseLayerId = 3;
    const before = structuredClone(camera);
    take();

    const { layers, assets, counter } = scene();
    expect(layers.map(({ id }) => id)).toEqual([1, 2, expect.any(Number), 3]);
    expect(layers[1] as any).toEqual(before);
    const { id, imageHash, shaders, ...rest } = layers[2] as any;
    const { id: _id, shaders: _shaders, cameraId: _cameraId, ...place } = before;
    expect(rest).toEqual({
      ...place,
      type: "video",
      name: `two_picture_${counter}`,
      timeFrom: 0,
      timeLength: -1,
      speed: 1,
    });
    expect(assets).toEqual({ [imageHash]: JPEG });
    expect(store.getStore("activeThingId")).toBe(id);

    const ids = [2, id, ...before.shaders.map((shader: any) => shader.id), ...shaders.map((shader: any) => shader.id)];
    expect(new Set(ids).size).toBe(8);
    const withoutIds = (list: any[]) => list.map((shader) => ({ ...shader, id: 0 }));
    const expected = withoutIds(before.shaders);
    expected[1].maskLayerId = id;
    expect(withoutIds(shaders)).toEqual(expected);
    shaders[0].signaledFields.pixelSize = "signal.c";
    expect(camera.shaders[0].signaledFields.pixelSize).toBe("signal.b");
  });

  test("undo takes the layer, its picture and its number away, and redo brings the same back", () => {
    addCamera();
    const before = savedScene();
    take();
    const after = savedScene();
    undoCommand();
    expect(savedScene()).toEqual(before);
    redoCommand();
    expect(savedScene()).toEqual(after);
  });

  test("many: each its own layer, and the same picture is stored once", () => {
    addCamera();
    take();
    const one = savedScene();
    take();
    take(JPEG + "BBBB");
    expect(scene().layers).toHaveLength(6);
    expect(new Set(scene().layers.map(({ id }) => id)).size).toBe(6);
    expect(new Set(scene().layers.map(({ name }) => name)).size).toBe(6);
    expect(Object.keys(scene().assets)).toHaveLength(2);
    undoCommand();
    undoCommand();
    expect(savedScene()).toEqual(one);
  });

  test("a file from before some fields were added gets their defaults", () => {
    addCamera();
    const camera = scene().layers[1] as any;
    delete camera.anchorX;
    delete camera.angle;
    take();
    expect(scene().layers[2]).toMatchObject({ anchorX: 0.5, angle: 0 });
  });
});

describe("a recording from a camera layer (#14)", () => {
  const WEBM = "data:video/webm;base64,AAAA";
  let last: { layer: any; position: number };
  const add = () => executeCommand(new CameraToLayerCommand(2, WEBM, "recording", last));
  beforeEach(() => {
    addCamera();
    last = { layer: scene().layers[1], position: 1 };
    store.setStore("activeThingId", 2);
  });

  test("is a video layer above the camera layer as it is now, wherever that is", () => {
    executeCommand(new MoveLayerUpCommand(2));
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.1));
    add();
    const { layers, assets, counter } = scene();
    expect(layers.map(({ id }) => id)).toEqual([1, 3, 2, expect.any(Number)]);
    expect(layers[3] as any).toMatchObject({ type: "video", name: `two_recording_${counter}`, panX: 0.1, timeLength: -1 });
    expect(assets[(layers[3] as any).imageHash]).toBe(WEBM);
    expect(store.getStore("activeThingId")).toBe(layers[3].id);
  });

  test("is where the camera layer was if that is gone, as it was last", () => {
    executeCommand(new SetLayerFieldCommand(2, "scale", 3));
    executeCommand(new RemoveLayerCommand(scene().layers[1]));
    const before = savedScene();
    add();
    const after = savedScene();
    expect(after.layers.map(({ id }) => id)).toEqual([1, expect.any(Number), 3]);
    expect(after.layers[1] as any).toMatchObject({ type: "video", scale: 3 });
    expect(after.layers[1].shaders).toHaveLength(3);
    undoCommand();
    expect(savedScene()).toEqual(before);
    redoCommand();
    expect(savedScene()).toEqual(after);
  });

  test("is on top if there are fewer layers than before", () => {
    last.position = 9;
    scene().layers = [scene().layers[0]];
    add();
    expect(scene().layers.map(({ type }) => type)).toEqual(["background", "video"]);
  });

  test("leaves the selection to what is being edited, and takes it from the camera layer and its shaders", () => {
    store.setStore("activeThingId", 3);
    add();
    expect(store.getStore("activeThingId")).toBe(3);
    undoCommand();
    expect(store.getStore("activeThingId")).toBe(3);
    store.setStore("activeThingId", scene().layers[1].shaders[0].id);
    add();
    expect(store.getStore("activeThingId")).toBe(scene().layers[2].id);
  });
});

// What was done to the copy looks for it by its id, so redo has to keep that.
describe("redoing what was done to a copy", () => {
  test("a changed field of a duplicated layer comes back", () => {
    executeCommand(new DuplicateLayerCommand(2));
    executeCommand(
      new SetLayerFieldCommand(scene().layers[2].id, "panX", 0.1),
    );
    undoCommand();
    undoCommand();
    redoCommand();
    redoCommand();
    expect((scene().layers[2] as any).panX).toBe(0.1);
  });

  test("a changed shader of a duplicated layer comes back", () => {
    executeCommand(new DuplicateLayerCommand(2));
    const copy = scene().layers[2];
    executeCommand(
      new SetShaderFieldCommand(
        copy.shaders[0].id,
        "pixelSize",
        99,
        `editorScene.layers.!${copy.id}.shaders`,
      ),
    );
    const after = snapshot();
    undoCommand();
    undoCommand();
    redoCommand();
    redoCommand();
    expect(snapshot()).toEqual(after);
  });

  test("removing a duplicated modulator removes that one", () => {
    executeCommand(new DuplicateModulatorCommand(31));
    executeCommand(new RemoveModulatorCommand(scene().modulators[1]));
    undoCommand();
    undoCommand();
    redoCommand();
    redoCommand();
    expect(scene().modulators.map((m) => m.id)).toEqual([31, 32, 33]);
  });

  test("moving a duplicated shader keeps the list whole", () => {
    executeCommand(new DuplicateShaderCommand(11));
    const copy = scene().shaders[3].id;
    executeCommand(new MoveShaderDownCommand(copy));
    executeCommand(new MoveShaderUpCommand(copy));
    undoCommand();
    undoCommand();
    undoCommand();
    redoCommand();
    redoCommand();
    redoCommand();
    expect(scene().shaders.slice(0, 3).map((s) => s?.id)).toEqual([11, 12, 13]);
  });
});
