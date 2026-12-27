import { executeCommand } from "../../../ktu/helpers/commands_manager";
import { SetLayerFieldCommand } from "../../commands/layers/set_layer_field_command";
import { LoadFileCommand } from "../../commands/load_file_command";
import { ISetting } from "../isetting";

export const VIDEO_LAYER_SETTINGS: ISetting[] = [
  {
    field: "file",
    type: "file",
    onchange: (id: number, value: string | number | boolean) => {
      console.log("Loading file:", value);
      executeCommand(new LoadFileCommand("editorScene", id, value.toString()));
    },
    signalizable: false,
  },
  {
    field: "panX",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "panX", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "panY",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "panY", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "anchorX",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "anchorX", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "anchorY",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "anchorY", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "scale",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "scale", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "angle",
    type: "integer",
    min: -360,
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "angle", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "vFlip",
    type: "boolean",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(new SetLayerFieldCommand(id, "vFlip", value));
    },
    signalizable: true,
  },
  {
    field: "hFlip",
    type: "boolean",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(new SetLayerFieldCommand(id, "hFlip", value));
    },
    signalizable: true,
  },
  {
    field: "fillCanvas",
    type: "boolean",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(new SetLayerFieldCommand(id, "fillCanvas", value));
    },
    signalizable: true,
  },
  {
    field: "timeFrom",
    type: "bigfloat",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "timeFrom", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
  {
    field: "timeLength",
    type: "bigfloat",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(
          id,
          "timeLength",
          parseFloat(value.toString()),
        ),
      );
    },
    signalizable: true,
  },
  {
    field: "speed",
    type: "float",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "speed", parseFloat(value.toString())),
      );
    },
    signalizable: true,
  },
];
