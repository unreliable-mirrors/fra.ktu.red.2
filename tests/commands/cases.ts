import { scene, store } from "./scene";
import { CameraLayer } from "fra.ktu.red-component";
import { executeCommand } from "../../src/ktu/helpers/commands_manager";
import type { ICommand } from "../../src/editor/commands/icommand";
import { ActivateThingCommand } from "../../src/editor/commands/activate_thing_command";
import { AddSignalCommand } from "../../src/editor/commands/add_signal_command";
import { AssignEmulatorCommand } from "../../src/editor/commands/assign_emulator_command";
import { ExportFrameCommand } from "../../src/editor/commands/export_frame_command";
import { ExportSequenceCommand } from "../../src/editor/commands/export_sequence_command";
import { AddLayerCommand } from "../../src/editor/commands/layers/add_layer_command";
import { CameraToLayerCommand } from "../../src/editor/commands/layers/camera_to_layer_command";
import { DuplicateLayerCommand } from "../../src/editor/commands/layers/duplicate_layer_command";
import { MoveLayerDownCommand } from "../../src/editor/commands/layers/move_layer_down_command";
import { MoveLayerUpCommand } from "../../src/editor/commands/layers/move_layer_up_command";
import { RemoveLayerCommand } from "../../src/editor/commands/layers/remove_layer_command";
import { SetLayerFieldCommand } from "../../src/editor/commands/layers/set_layer_field_command";
import { ToggleLayerCommand } from "../../src/editor/commands/layers/toggle_layer_command";
import { ToggleLayerShadersCommand } from "../../src/editor/commands/layers/toggle_layer_shaders_command";
import { LoadFileCommand } from "../../src/editor/commands/load_file_command";
import { AddModulatorCommand } from "../../src/editor/commands/modulators/add_modulator_command";
import { AssignSignalCommand } from "../../src/editor/commands/modulators/assign_signal_command";
import { DuplicateModulatorCommand } from "../../src/editor/commands/modulators/duplicate_modulator_command";
import { RemoveModulatorCommand } from "../../src/editor/commands/modulators/remove_modulator_command";
import { SetModulatorFieldCommand } from "../../src/editor/commands/modulators/set_modulator_field_command";
import { ToggleModulatorCommand } from "../../src/editor/commands/modulators/toggle_modulator_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { RemoveSignalCommand } from "../../src/editor/commands/remove_signal_command";
import { SetSceneFieldCommand } from "../../src/editor/commands/set_scene_field_command";
import { ResizeCanvasCommand } from "../../src/editor/commands/resize_canvas_command";
import { SaveStateCommand } from "../../src/editor/commands/save_state_command";
import { AddShaderCommand } from "../../src/editor/commands/shaders/add_shader_command";
import { DuplicateShaderCommand } from "../../src/editor/commands/shaders/duplicate_shader_command";
import { MoveShaderDownCommand } from "../../src/editor/commands/shaders/move_shader_down_command";
import { MoveShaderUpCommand } from "../../src/editor/commands/shaders/move_shader_up_command";
import { RemoveShaderCommand } from "../../src/editor/commands/shaders/remove_shader_command";
import { SetShaderFieldCommand } from "../../src/editor/commands/shaders/set_shader_field_command";
import { ToggleShaderCommand } from "../../src/editor/commands/shaders/toggle_shader_command";

export type Case = {
  name: string;
  /** Changes the test scene before the command is made. */
  arrange?: () => void;
  command: () => ICommand;
  /** Known bugs: the test is expected to fail. Remove the line when the bug is fixed. */
  undoFails?: string;
  redoFails?: string;
};

const LAYER_SHADERS = "editorScene.layers.!2.shaders";

const select = (id: number) => store.setStore("activeThingId", id);

/** Layer 2, with its shaders, becomes one with a camera. */
export const addCamera = () => {
  const { layers } = scene();
  const { id, name, shaders } = layers[1];
  layers[1] = { ...CameraLayer.getDefaultState("editorScene"), id, name, shaders };
};

let goneCamera: any;

/** The first modulator moves a layer, a shader in it, one on the scene and another modulator. */
const assignFirstModulator = () => {
  const { layers, shaders, modulators } = scene();
  const signal = "modulator." + modulators[0].name;
  layers[1].signaledFields = { panX: signal, panY: "signal.a", scale: signal };
  layers[1].shaders[0].signaledFields = { pixelSize: signal };
  shaders[0].signaledFields = { pixelSize: signal };
  modulators[2].signaledFields = { hz: signal, phase: "scene.mouseX" };
};

/** Every undoable command, by class name: each case is done, undone and redone. */
export const undoable: Record<string, Case[]> = {
  AddLayerCommand: [
    { name: "background", command: () => new AddLayerCommand("background") },
    { name: "video", command: () => new AddLayerCommand("video") },
    { name: "camera", command: () => new AddLayerCommand("camera") },
  ],
  CameraToLayerCommand: [
    {
      name: "with shaders and signals",
      arrange: () => {
        addCamera();
        assignFirstModulator();
      },
      command: () => new CameraToLayerCommand(2, "data:image/jpeg;base64,AAAA", "picture"),
    },
    {
      name: "a recording of one that is gone",
      arrange: () => {
        addCamera();
        [goneCamera] = scene().layers.splice(1, 1);
      },
      command: () =>
        new CameraToLayerCommand(2, "data:video/webm;base64,AAAA", "recording", { layer: goneCamera, position: 1 }),
    },
  ],
  DuplicateLayerCommand: [
    {
      name: "in the middle",
      command: () => new DuplicateLayerCommand(2),
    },
  ],
  MoveLayerDownCommand: [
    { name: "from the middle", command: () => new MoveLayerDownCommand(2) },
    { name: "from the end", command: () => new MoveLayerDownCommand(3) },
  ],
  MoveLayerUpCommand: [
    { name: "from the middle", command: () => new MoveLayerUpCommand(2) },
    { name: "from the start", command: () => new MoveLayerUpCommand(1) },
  ],
  RemoveLayerCommand: [
    {
      name: "the selected one",
      command: () => new RemoveLayerCommand(scene().layers[1]),
    },
    {
      name: "another one, at the start",
      command: () => new RemoveLayerCommand(scene().layers[0]),
    },
    {
      name: "at the end, selected",
      arrange: () => select(3),
      command: () => new RemoveLayerCommand(scene().layers[2]),
    },
    {
      name: "the only one",
      arrange: () => {
        scene().layers.splice(0, 1);
        scene().layers.splice(1, 1);
      },
      command: () => new RemoveLayerCommand(scene().layers[0]),
    },
  ],
  SetLayerFieldCommand: [
    {
      name: "a number",
      command: () => new SetLayerFieldCommand(2, "panX", 0.25),
    },
    {
      name: "a number, to 0",
      command: () => new SetLayerFieldCommand(2, "scale", 0),
    },
    {
      name: "an anchor, to the upper edge",
      command: () => new SetLayerFieldCommand(2, "anchorY", 0),
    },
    {
      name: "an angle, more than once around the other way",
      command: () => new SetLayerFieldCommand(2, "angle", -400.5),
    },
    {
      name: "a text",
      command: () => new SetLayerFieldCommand(1, "color", "#ff0000"),
    },
    {
      name: "visible",
      command: () => new SetLayerFieldCommand(2, "visible", false),
    },
    {
      name: "a field that the file lacks",
      arrange: () => delete (scene().layers[1] as any).speed,
      command: () => new SetLayerFieldCommand(2, "speed", 2),
    },
  ],
  ToggleLayerCommand: [
    { name: "a visible one", command: () => new ToggleLayerCommand(2) },
    {
      name: "a hidden one",
      arrange: () => (scene().layers[1].visible = false),
      command: () => new ToggleLayerCommand(2),
    },
  ],
  ToggleLayerShadersCommand: [
    { name: "all visible", command: () => new ToggleLayerShadersCommand(2) },
    {
      name: "one hidden",
      arrange: () => (scene().layers[1].shaders[1].visible = false),
      command: () => new ToggleLayerShadersCommand(2),
    },
    {
      name: "all hidden",
      arrange: () => scene().layers[1].shaders.forEach((shader) => (shader.visible = false)),
      command: () => new ToggleLayerShadersCommand(2),
    },
  ],
  LoadFileCommand: [
    {
      name: "into an empty layer",
      command: () =>
        new LoadFileCommand("editorScene", 2, "data:image/png;base64,AAAA"),
    },
    {
      name: "over another picture",
      arrange: () =>
        executeCommand(
          new LoadFileCommand("editorScene", 2, "data:image/png;base64,AAAA"),
        ),
      command: () =>
        new LoadFileCommand("editorScene", 2, "data:image/png;base64,BBBB"),
    },
  ],

  AddShaderCommand: [
    { name: "to the scene", command: () => new AddShaderCommand("blur") },
    { name: "to a layer", command: () => new AddShaderCommand("blur", 2) },
  ],
  DuplicateShaderCommand: [
    {
      name: "of the scene",
      command: () => new DuplicateShaderCommand(12),
    },
    {
      name: "of a layer",
      command: () => new DuplicateShaderCommand(22, 2),
    },
  ],
  MoveShaderDownCommand: [
    { name: "of the scene", command: () => new MoveShaderDownCommand(12) },
    {
      name: "of a layer",
      command: () => new MoveShaderDownCommand(23, 2),
    },
  ],
  MoveShaderUpCommand: [
    { name: "of the scene", command: () => new MoveShaderUpCommand(12) },
    {
      name: "of a layer",
      command: () => new MoveShaderUpCommand(21, 2),
    },
  ],
  RemoveShaderCommand: [
    {
      name: "of the scene",
      command: () => new RemoveShaderCommand(scene().shaders[1]),
    },
    {
      name: "of a layer",
      command: () => new RemoveShaderCommand(scene().layers[1].shaders[1], 2),
    },
    {
      name: "of a layer, selected and at the end",
      arrange: () => select(23),
      command: () => new RemoveShaderCommand(scene().layers[1].shaders[2], 2),
    },
    {
      name: "the only one of the scene",
      arrange: () => {
        scene().shaders.splice(1, 2);
        select(11);
      },
      command: () => new RemoveShaderCommand(scene().shaders[0]),
    },
    {
      name: "the only one of a layer",
      arrange: () => {
        scene().layers[1].shaders.splice(1, 2);
        select(21);
      },
      command: () => new RemoveShaderCommand(scene().layers[1].shaders[0], 2),
    },
  ],
  SetShaderFieldCommand: [
    {
      name: "of the scene",
      command: () =>
        new SetShaderFieldCommand(11, "pixelSize", 99, "editorScene.shaders"),
    },
    {
      name: "of a layer",
      command: () => new SetShaderFieldCommand(21, "pixelSize", 0, LAYER_SHADERS),
    },
    {
      name: "visible",
      command: () =>
        new SetShaderFieldCommand(21, "visible", false, LAYER_SHADERS),
    },
  ],
  ToggleShaderCommand: [
    {
      name: "of the scene",
      command: () => new ToggleShaderCommand("editorScene.shaders", 12),
    },
    {
      name: "of a layer",
      command: () => new ToggleShaderCommand(LAYER_SHADERS, 22),
    },
  ],

  AddModulatorCommand: [
    { name: "lfo", command: () => new AddModulatorCommand("lfo") },
    { name: "ring", command: () => new AddModulatorCommand("ring") },
  ],
  DuplicateModulatorCommand: [
    {
      name: "in the middle",
      command: () => new DuplicateModulatorCommand(32),
    },
  ],
  RemoveModulatorCommand: [
    {
      name: "another than the selected",
      command: () => new RemoveModulatorCommand(scene().modulators[1]),
    },
    {
      name: "selected and at the end",
      arrange: () => select(33),
      command: () => new RemoveModulatorCommand(scene().modulators[2]),
    },
    {
      name: "the only one",
      arrange: () => {
        scene().modulators.splice(1, 2);
        select(31);
      },
      command: () => new RemoveModulatorCommand(scene().modulators[0]),
    },
    {
      name: "the only one, with a layer selected",
      arrange: () => scene().modulators.splice(1, 2),
      command: () => new RemoveModulatorCommand(scene().modulators[0]),
    },
    {
      name: "that fields follow",
      arrange: assignFirstModulator,
      command: () => new RemoveModulatorCommand(scene().modulators[0]),
    },
    {
      name: "that emulates two of three signals",
      arrange: () => {
        executeCommand(new AssignEmulatorCommand("a", "31"));
        executeCommand(new AssignEmulatorCommand("b", "32"));
        executeCommand(new AssignEmulatorCommand("c", "31"));
      },
      command: () => new RemoveModulatorCommand(scene().modulators[0]),
    },
  ],
  SetModulatorFieldCommand: [
    {
      name: "a number",
      command: () => new SetModulatorFieldCommand(31, "hz", 4),
    },
    {
      name: "a text",
      command: () => new SetModulatorFieldCommand(31, "waveform", "square"),
    },
  ],
  ToggleModulatorCommand: [
    { name: "a running one", command: () => new ToggleModulatorCommand(32) },
  ],
  AssignSignalCommand: [
    {
      name: "to a layer",
      command: () =>
        new AssignSignalCommand(2, "panX", "signal.a", "editorScene.layers"),
    },
    {
      name: "to a shader of a layer, instead of another",
      arrange: () =>
        (scene().layers[1].shaders[0].signaledFields.pixelSize = "signal.a"),
      command: () =>
        new AssignSignalCommand(21, "pixelSize", "signal.b", LAYER_SHADERS),
    },
    {
      name: "taken off a modulator",
      arrange: () => (scene().modulators[0].signaledFields.hz = "signal.a"),
      command: () =>
        new AssignSignalCommand(31, "hz", null, "editorScene.modulators"),
    },
  ],

  AddSignalCommand: [
    { name: "a new one", command: () => new AddSignalCommand("d") },
    {
      name: "named as a removed one with an emulator",
      arrange: () => {
        executeCommand(new AssignEmulatorCommand("a", "31"));
        executeCommand(new RemoveSignalCommand("a"));
      },
      command: () => new AddSignalCommand("a"),
    },
    {
      name: "named as one that is there and has an emulator",
      arrange: () => executeCommand(new AssignEmulatorCommand("a", "31")),
      command: () => new AddSignalCommand("a"),
    },
  ],
  RemoveSignalCommand: [
    { name: "at the end", command: () => new RemoveSignalCommand("c") },
    {
      name: "in the middle",
      command: () => new RemoveSignalCommand("b"),
    },
    {
      name: "with an emulator",
      arrange: () => executeCommand(new AssignEmulatorCommand("b", "31")),
      command: () => new RemoveSignalCommand("b"),
    },
  ],
  AssignEmulatorCommand: [
    {
      name: "to a signal without one",
      command: () => new AssignEmulatorCommand("a", "31"),
    },
    {
      name: "instead of another",
      arrange: () => executeCommand(new AssignEmulatorCommand("a", "31")),
      command: () => new AssignEmulatorCommand("a", "32"),
    },
    {
      name: "taken off",
      arrange: () => executeCommand(new AssignEmulatorCommand("a", "31")),
      command: () => new AssignEmulatorCommand("a", null),
    },
  ],

  ResizeCanvasCommand: [
    { name: "both sides", command: () => new ResizeCanvasCommand(800, 600) },
  ],
  SetSceneFieldCommand: [
    { name: "the name", command: () => new SetSceneFieldCommand("name", "x") },
    {
      name: "the duration",
      command: () => new SetSceneFieldCommand("duration", 2.5),
    },
    {
      name: "a field that the file lacks",
      arrange: () => delete (scene() as any).duration,
      command: () => new SetSceneFieldCommand("duration", 2.5),
    },
    {
      name: "the trail fade, which older files lack",
      command: () => new SetSceneFieldCommand("trailFade", 0.05),
    },
  ],
};

/** The commands that must stay out of the history, by class name. */
export const notUndoable: Record<string, () => ICommand> = {
  ActivateThingCommand: () => new ActivateThingCommand(3),
  NewStateCommand: () => new NewStateCommand(),
  SaveStateCommand: () => new SaveStateCommand(),
};

/** They change nothing in the scene, and stay out of the history too: see history.test.ts. */
export const exporting: Record<string, () => ICommand> = {
  ExportFrameCommand: () => new ExportFrameCommand(),
  ExportSequenceCommand: () => new ExportSequenceCommand("zip"),
};
