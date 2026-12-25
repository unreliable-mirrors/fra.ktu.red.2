import { DataStore, ModulatorState } from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { copyModulator } from "../../helpers/copy_helper";

export class DuplicateModulatorCommand implements ICommand {
  historyLabel = "DuplicateModulatorCommand";
  id: number;
  /** Made once, so that redo brings back the same copy, with the same id. */
  copy?: ModulatorState;

  constructor(id: number) {
    this.id = id;
  }

  execute(): void {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    const modulatorToDuplicate = modulators.find(
      (modulator) => modulator.id === this.id,
    );
    const position = modulators.findIndex(
      (modulator) => modulator.id === this.id,
    );
    if (modulatorToDuplicate) {
      this.copy ??= copyModulator(modulatorToDuplicate);
      modulators.splice(position + 1, 0, this.copy);
      DataStore.getInstance().touch("editorScene.modulators");
    }
  }

  revert(): void {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    const updatedModulators = modulators.filter(
      (modulator) => modulator.id !== this.copy?.id,
    );
    DataStore.getInstance().setStore(
      "editorScene.modulators",
      updatedModulators,
    );
  }
}
