import type { SceneState } from "fra.ktu.red-component";
import { executeCommand } from "../../ktu/helpers/commands_manager";
import { NewStateCommand } from "../commands/new_state_command";
import { endRecordings, isRecording } from "./camera_recording";

/**
 * Another scene takes the place of this one, or a new one if none is given. What a camera is recording ends first and
 * becomes a layer of this scene, which Restore Session brings back.
 */
export const replaceScene = async (scene?: SceneState): Promise<void> => {
  if (isRecording()) {
    await endRecordings();
  }
  executeCommand(new NewStateCommand(scene));
};
