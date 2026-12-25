import {
  DataStore,
  EventDispatcher,
  ModulatorState,
} from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { OriginalField } from "../../helpers/original_field";

export class SetModulatorFieldCommand implements ICommand {
  historyLabel = "SetModulatorFieldCommand";
  id: number;
  field: string;
  value: string | boolean | number;
  original = new OriginalField();

  constructor(id: number, field: string, value: string | boolean | number) {
    this.id = id;
    this.field = field;
    this.value = value;
  }
  execute(): void {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    const modulator = modulators.find((modulator) => modulator.id === this.id);
    if (modulator) {
      this.original.keep(modulator, this.field);
      (modulator as any)[this.field] = this.value;
      EventDispatcher.getInstance().dispatchEvent(
        "editorScene.modulators.!" + this.id,
        "change",
        {
          field: this.field,
          value: this.value,
        },
      );
    }
  }
  revert(): void {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    const modulator = modulators.find((modulator) => modulator.id === this.id);
    if (modulator) {
      this.original.putBack(modulator, this.field);
      EventDispatcher.getInstance().dispatchEvent(
        "editorScene.modulators.!" + this.id,
        "change",
        {
          field: this.field,
          value: (modulator as any)[this.field],
        },
      );
    }
  }
}
