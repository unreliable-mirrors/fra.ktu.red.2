import { DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";

export class AddSignalCommand implements ICommand {
  historyLabel = "AddSignalCommand";
  signalName: string;
  /** A removed signal of the same name leaves its emulator behind, for its own undo. */
  oldSignal: unknown;

  constructor(signalName: string) {
    this.signalName = signalName;
  }

  execute() {
    const scene = DataStore.getInstance().getStore("editorScene") as SceneState;
    if (scene && Array.isArray(scene.signals)) {
      scene.signals.push(this.signalName);
      DataStore.getInstance().touch("editorScene.signals");
      this.oldSignal = DataStore.getInstance().getStore(
        "signals." + this.signalName,
      );
      DataStore.getInstance().setStore("signals." + this.signalName, {});
    }
  }

  revert() {
    const scene = DataStore.getInstance().getStore("editorScene") as SceneState;
    if (scene && Array.isArray(scene.signals)) {
      const index = scene.signals.lastIndexOf(this.signalName);
      if (index !== -1) {
        scene.signals.splice(index, 1);
        DataStore.getInstance().touch("editorScene.signals");
        DataStore.getInstance().setStore(
          "signals." + this.signalName,
          this.oldSignal,
        );
      }
    }
  }
}
