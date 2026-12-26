import { resetScene, savedScene, scene, snapshot, store } from "./scene";
import { exporting } from "./cases";
import { beforeEach, describe, expect, test } from "bun:test";
import {
  canRedo,
  canUndo,
  clearCommands,
  clearRedo,
  executeCommand,
  redoCommand,
  undoCommand,
} from "../../src/ktu/helpers/commands_manager";
import { getSignal } from "fra.ktu.red-component/dist/helpers/signals";
import type { ICommand } from "../../src/editor/commands/icommand";
import { RemoveSignalCommand } from "../../src/editor/commands/remove_signal_command";
import { RemoveModulatorCommand } from "../../src/editor/commands/modulators/remove_modulator_command";
import { AddSignalCommand } from "../../src/editor/commands/add_signal_command";
import { AssignEmulatorCommand } from "../../src/editor/commands/assign_emulator_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { BindEmulatorButtonComponent } from "../../src/editor/ui/panels/components/modulators/bind_emulator_button";
import { ActivateThingCommand } from "../../src/editor/commands/activate_thing_command";
import { SetLayerFieldCommand } from "../../src/editor/commands/layers/set_layer_field_command";
import { ToggleLayerCommand } from "../../src/editor/commands/layers/toggle_layer_command";
import { SetModulatorFieldCommand } from "../../src/editor/commands/modulators/set_modulator_field_command";
import { ResizeCanvasCommand } from "../../src/editor/commands/resize_canvas_command";
import { AddShaderCommand } from "../../src/editor/commands/shaders/add_shader_command";
import { SetSceneFieldCommand } from "../../src/editor/commands/set_scene_field_command";
import { SetShaderFieldCommand } from "../../src/editor/commands/shaders/set_shader_field_command";

beforeEach(resetScene);

const done = () => (store.getStore("commandsQueue") as ICommand[]).slice();
const undone = () => (store.getStore("redoQueue") as ICommand[]).slice();

const SCENE_SHADERS = "editorScene.shaders";
const LAYER_SHADERS = "editorScene.layers.!2.shaders";

describe("changes of one field become one entry", () => {
  const setters: Record<string, (value: number) => ICommand> = {
    SetLayerFieldCommand: (value) => new SetLayerFieldCommand(2, "panX", value),
    SetModulatorFieldCommand: (value) =>
      new SetModulatorFieldCommand(31, "hz", value),
    SetShaderFieldCommand: (value) =>
      new SetShaderFieldCommand(21, "pixelSize", value, LAYER_SHADERS),
    SetSceneFieldCommand: (value) => new SetSceneFieldCommand("duration", value),
  };

  for (const [name, set] of Object.entries(setters)) {
    test(`${name}: undo gives the first value, redo the last`, () => {
      const before = snapshot();
      executeCommand(set(0.1));
      executeCommand(set(0.2));
      executeCommand(set(0.3));
      const after = snapshot();
      expect(done()).toHaveLength(1);
      undoCommand();
      expect(snapshot()).toEqual(before);
      redoCommand();
      expect(snapshot()).toEqual(after);
      undoCommand();
      expect(snapshot()).toEqual(before);
    });
  }

  test("back at the first value, the entry goes away", () => {
    const before = snapshot();
    executeCommand(new ToggleLayerCommand(1));
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.1));
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.5));
    expect(done()).toHaveLength(1);
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  test("not of another field, thing or owner, nor with something in between", () => {
    // The same id in two places, as in a file with a layer duplicated before #21.
    scene().shaders[0].id = 21;
    const before = snapshot();
    const commands = [
      new SetLayerFieldCommand(2, "panX", 0.1),
      new SetLayerFieldCommand(2, "panY", 0.1),
      new SetLayerFieldCommand(3, "panY", 0.1),
      new SetShaderFieldCommand(21, "pixelSize", 0.1, LAYER_SHADERS),
      new SetShaderFieldCommand(21, "pixelSize", 0.1, SCENE_SHADERS),
      new ToggleLayerCommand(1),
      new SetShaderFieldCommand(21, "pixelSize", 0.2, SCENE_SHADERS),
    ];
    commands.forEach(executeCommand);
    expect(done()).toEqual(commands);
    commands.forEach(() => undoCommand());
    expect(snapshot()).toEqual(before);
  });

  test("a change after an undo joins the entry before it", () => {
    const before = snapshot();
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.1));
    executeCommand(new SetLayerFieldCommand(2, "panY", 0.1));
    undoCommand();
    executeCommand(new SetLayerFieldCommand(2, "panX", 0.3));
    expect(done()).toHaveLength(1);
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  // A new mask has no baseLayerId yet.
  test("also of a field that didn't exist, as the layer of a mask", () => {
    executeCommand(new AddShaderCommand("mask_to"));
    const { id } = scene().shaders[3];
    const before = snapshot();
    executeCommand(
      new SetShaderFieldCommand(id, "baseLayerId", 1, SCENE_SHADERS),
    );
    executeCommand(
      new SetShaderFieldCommand(id, "baseLayerId", 3, SCENE_SHADERS),
    );
    expect(done()).toHaveLength(2); // the added shader, and the choice
    undoCommand();
    expect(snapshot()).toEqual(before);
    expect(scene().shaders[3]).not.toHaveProperty("baseLayerId");
    redoCommand();
    expect((scene().shaders[3] as any).baseLayerId).toBe(3);
  });

  test("the scene's name and duration are two entries", () => {
    const before = snapshot();
    executeCommand(new SetSceneFieldCommand("name", "a"));
    executeCommand(new SetSceneFieldCommand("name", "ab"));
    executeCommand(new SetSceneFieldCommand("duration", 1));
    expect(done()).toHaveLength(2);
    undoCommand();
    expect(scene()).toMatchObject({ name: "ab", duration: 5 });
    undoCommand();
    expect(snapshot()).toEqual(before);
  });

  test("a field that didn't exist is taken out again, in a layer, modulator, shader or scene", () => {
    const things = [
      scene().layers[1],
      scene().modulators[0],
      scene().layers[1].shaders[0],
      scene(),
    ] as any[];
    const fields = ["panX", "hz", "pixelSize", "duration"];
    things.forEach((thing, i) => delete thing[fields[i]]);
    const sets = Object.values(setters);
    sets.forEach((set, i) => {
      executeCommand(set(0.1));
      executeCommand(set(0.2));
      executeCommand(set(0.1));
      expect(done()).toHaveLength(i + 1);
    });
    sets.forEach(() => undoCommand());
    things.forEach((thing, i) => expect(thing).not.toHaveProperty(fields[i]));
    sets.forEach(() => redoCommand());
    things.forEach((thing, i) => expect(thing[fields[i]]).toBe(0.1));
  });
});

describe("going through the history", () => {
  /** Does five edits; states[n] is the scene after n of them. */
  const fiveEdits = () => {
    const commands = [
      new ToggleLayerCommand(1),
      new SetLayerFieldCommand(2, "panX", 0.1),
      new ResizeCanvasCommand(800, 600),
      new AddShaderCommand("blur", 2),
      new SetModulatorFieldCommand(31, "hz", 4),
    ];
    const states = [snapshot()];
    for (const command of commands) {
      executeCommand(command);
      states.push(snapshot());
    }
    return { commands, states };
  };

  test("step by step, all the way back and forth", () => {
    const { states } = fiveEdits();
    for (let n = 4; n >= 0; n--) {
      undoCommand();
      expect(snapshot()).toEqual(states[n]);
    }
    expect(canUndo()).toBe(false);
    for (let n = 1; n <= 5; n++) {
      redoCommand();
      expect(snapshot()).toEqual(states[n]);
    }
    expect(canRedo()).toBe(false);
  });

  test("undo up to a chosen entry undoes that one too", () => {
    const { commands, states } = fiveEdits();
    undoCommand(commands[2]);
    expect(snapshot()).toEqual(states[2]);
    expect(done()).toEqual(commands.slice(0, 2));
    expect(undone()).toEqual(commands.slice(2).reverse());
  });

  test("redo up to a chosen entry redoes that one too", () => {
    const { commands, states } = fiveEdits();
    undoCommand(commands[0]);
    expect(snapshot()).toEqual(states[0]);
    redoCommand(commands[3]);
    expect(snapshot()).toEqual(states[4]);
    expect(done()).toEqual(commands.slice(0, 4));
    expect(undone()).toEqual([commands[4]]);
  });

  test("with nothing to undo or redo, nothing happens", () => {
    const before = snapshot();
    undoCommand();
    redoCommand();
    expect(snapshot()).toEqual(before);
    expect(canUndo()).toBe(false);
    expect(canRedo()).toBe(false);
  });

  test("a new edit clears redo", () => {
    const { commands } = fiveEdits();
    undoCommand(commands[3]);
    expect(canRedo()).toBe(true);
    executeCommand(new ToggleLayerCommand(3));
    expect(canRedo()).toBe(false);
    const after = snapshot();
    redoCommand();
    expect(snapshot()).toEqual(after);
  });

  test("selecting something else keeps redo", () => {
    const { commands } = fiveEdits();
    undoCommand(commands[3]);
    executeCommand(new ActivateThingCommand(3));
    expect(undone()).toHaveLength(2);
  });

  test("clearing empties both sides", () => {
    const { commands } = fiveEdits();
    undoCommand(commands[3]);
    clearCommands();
    clearRedo();
    expect(canUndo()).toBe(false);
    expect(canRedo()).toBe(false);
  });

  for (const [name, make] of Object.entries(exporting)) {
    test(`${name} leaves the history alone`, () => {
      const { commands } = fiveEdits();
      undoCommand(commands[3]);
      executeCommand(make());
      expect(done()).toEqual(commands.slice(0, 3));
      expect(undone()).toHaveLength(2);
    });
  }
});

describe("the emulators of a scene (#64)", () => {
  const emulator = (name = "a") => store.getStore(`signals.${name}.emulator`);

  // An opened file, a restored session, and a new file.
  for (const next of ["a scene with the same names and ids", "a new one"]) {
    test(`don't stay when it is replaced by ${next}`, () => {
      const menu = BindEmulatorButtonComponent({
        binding: "signals.a.emulator,editorScene.modulators",
        signalName: "a",
      });
      document.body.appendChild(menu);
      const shown = () => menu.querySelector("select")!.value;
      executeCommand(new AssignEmulatorCommand("a", "31"));
      expect(shown()).toBe("31");

      const { emulators: _none, ...same } = savedScene() as any;
      executeCommand(new NewStateCommand(next === "a new one" ? undefined : same));
      expect(emulator()).toBeUndefined();
      expect(shown()).toBe("");
      menu.remove();
    });
  }

  test("can be undone and redone in the next scene", () => {
    executeCommand(new AssignEmulatorCommand("a", "31"));
    executeCommand(new NewStateCommand());
    executeCommand(new AddSignalCommand("a"));
    expect(emulator()).toBeUndefined();
    executeCommand(new AssignEmulatorCommand("a", "32"));
    undoCommand();
    expect(emulator()).toBeUndefined();
    undoCommand();
    redoCommand();
    redoCommand();
    expect(emulator()).toBe("32");
  });
});

describe("the emulators in a file (#71)", () => {
  const field = () => (savedScene() as any).emulators;
  /** What the signals follow while the scene is shown. */
  const shown = () =>
    Object.fromEntries(
      Object.entries<any>(store.getStore("signals"))
        .filter(([, signal]) => signal?.emulator)
        .map(([name, signal]) => [name, signal.emulator]),
    );
  const open = (file: unknown) =>
    executeCommand(new NewStateCommand(JSON.parse(JSON.stringify(file))));

  test("are there again when it is opened, over any other scene", () => {
    executeCommand(new AssignEmulatorCommand("a", "31"));
    executeCommand(new AssignEmulatorCommand("c", "33"));
    const file = savedScene();
    expect(field()).toEqual({ a: "31", c: "33" });
    executeCommand(new NewStateCommand());
    expect(field()).toBeUndefined();
    executeCommand(new AddSignalCommand("b"));
    executeCommand(new AssignEmulatorCommand("b", "1"));
    open(file);
    expect(shown()).toEqual({ a: "31", c: "33" });
    expect(savedScene()).toEqual(file);
  });

  test("a file without any has no field for them", () => {
    const file = savedScene();
    expect(file).not.toHaveProperty("emulators");
    executeCommand(new AssignEmulatorCommand("a", "31"));
    executeCommand(new AssignEmulatorCommand("a", null));
    expect(savedScene()).toEqual(file);
    open(file);
    expect(shown()).toEqual({});
    expect(savedScene()).toEqual(file);
  });

  test("count as none for a modulator or signal that the file lacks", () => {
    open({ ...savedScene(), emulators: { a: 31, b: 99, gone: 31 } });
    expect(shown()).toEqual({ a: 31 });
    expect(field()).toEqual({ a: 31 });
    const { modulators: _modulators, signals: _signals, ...old } = savedScene();
    open(old);
    expect(shown()).toEqual({});
  });

  test("have no real values with them, which still win", () => {
    executeCommand(new AssignEmulatorCommand("a", "31"));
    store.setStore("signals.a.value", 0.7);
    expect(getSignal("editorScene", "signal.a")!.getValue()).toBe(0.7);
    expect(JSON.stringify(savedScene())).not.toContain("0.7");
    executeCommand(new RemoveSignalCommand("a"));
    undoCommand();
    expect(store.getStore("signals.a")).toEqual({ value: 0.7, emulator: "31" });
  });

  test("say the same as what is shown, through edits, undo and redo", () => {
    const [lfo] = scene().modulators;
    const commands = [
      new AssignEmulatorCommand("a", "31"),
      new AssignEmulatorCommand("b", "32"),
      new AssignEmulatorCommand("a", "33"),
      new AssignEmulatorCommand("a", "31"),
      new RemoveSignalCommand("b"),
      new AddSignalCommand("b"),
      new AssignEmulatorCommand("b", "31"),
      new RemoveModulatorCommand(lfo),
      new AssignEmulatorCommand("c", "33"),
    ];
    const states = [snapshot()];
    const check = () => expect(field() ?? {}).toEqual(shown());
    for (const command of commands) {
      executeCommand(command);
      check();
      states.push(snapshot());
    }
    expect(shown()).toEqual({ c: "33" });
    for (let n = commands.length - 1; n >= 0; n--) {
      undoCommand();
      check();
      expect(snapshot()).toEqual(states[n]);
    }
    for (let n = 1; n <= commands.length; n++) {
      redoCommand();
      check();
      expect(snapshot()).toEqual(states[n]);
    }
  });
});
