import { DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";

export class RemoveSignalCommand implements ICommand {
  historyLabel = "RemoveSignalCommand";
  signalName: string;
  position = -1;

  constructor(signalName: string) {
    this.signalName = signalName;
  }

  execute() {
    const scene = DataStore.getInstance().getStore("editorScene") as SceneState;
    if (scene && Array.isArray(scene.signals)) {
      this.position = scene.signals.indexOf(this.signalName);
      if (this.position !== -1) {
        scene.signals.splice(this.position, 1);
        DataStore.getInstance().touch("editorScene.signals");
      }
    }
  }

  revert() {
    const scene = DataStore.getInstance().getStore("editorScene") as SceneState;
    if (scene && Array.isArray(scene.signals) && this.position !== -1) {
      scene.signals.splice(this.position, 0, this.signalName);
      DataStore.getInstance().touch("editorScene.signals");
    }
  }
}
