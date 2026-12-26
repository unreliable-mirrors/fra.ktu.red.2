import { DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { getEmulator, setEmulator } from "../helpers/emulators";

export class AddSignalCommand implements ICommand {
  historyLabel = "AddSignalCommand";
  signalName: string;
  /** What there was for this name: a signal that was removed, or one that the scene still has. */
  oldSignal: unknown;
  oldEmulator: ReturnType<typeof getEmulator>;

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
      this.oldEmulator = getEmulator(this.signalName);
      if (this.oldEmulator) {
        setEmulator(this.signalName, null);
      }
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
        if (this.oldEmulator) {
          setEmulator(this.signalName, this.oldEmulator);
        }
      }
    }
  }
}
