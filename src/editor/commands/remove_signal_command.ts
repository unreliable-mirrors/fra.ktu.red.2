import { DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { getEmulator, setEmulator } from "../helpers/emulators";

export class RemoveSignalCommand implements ICommand {
  historyLabel = "RemoveSignalCommand";
  signalName: string;
  position = -1;
  /** The emulator that went with the signal. */
  oldEmulator: ReturnType<typeof getEmulator>;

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
        // Unless it was added twice.
        this.oldEmulator = scene.signals.includes(this.signalName)
          ? null
          : getEmulator(this.signalName);
        if (this.oldEmulator) {
          setEmulator(this.signalName, null);
        }
      }
    }
  }

  revert() {
    const scene = DataStore.getInstance().getStore("editorScene") as SceneState;
    if (scene && Array.isArray(scene.signals) && this.position !== -1) {
      scene.signals.splice(this.position, 0, this.signalName);
      if (this.oldEmulator) {
        setEmulator(this.signalName, this.oldEmulator);
      }
      DataStore.getInstance().touch("editorScene.signals");
    }
  }
}
