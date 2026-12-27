import { executeCommand } from "../../../ktu/helpers/commands_manager";
import { CameraToLayerCommand } from "../../commands/layers/camera_to_layer_command";
import { SetLayerFieldCommand } from "../../commands/layers/set_layer_field_command";
import { ISetting } from "../isetting";

export const CAMERA_LAYER_SETTINGS: ISetting[] = [
  {
    field: "cameraId",
    type: "camera",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(new SetLayerFieldCommand(id, "cameraId", value));
    },
    signalizable: false,
  },
  {
    field: "picture",
    type: "camera-picture",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new CameraToLayerCommand(id, value.toString(), "picture"),
      );
    },
    signalizable: false,
  },
  {
    field: "panX",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "panX", parseFloat(value as string)),
      );
    },
    signalizable: true,
  },
  {
    field: "panY",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "panY", parseFloat(value as string)),
      );
    },
    signalizable: true,
  },
  {
    field: "anchorX",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "anchorX", parseFloat(value as string)),
      );
    },
    signalizable: true,
  },
  {
    field: "anchorY",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "anchorY", parseFloat(value as string)),
      );
    },
    signalizable: true,
  },
  {
    field: "scale",
    type: "float10",
    onchange: (id: number, value: string | number | boolean) => {
      executeCommand(
        new SetLayerFieldCommand(id, "scale", parseFloat(value as string)),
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
        new SetLayerFieldCommand(id, "angle", parseFloat(value as string)),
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
];
