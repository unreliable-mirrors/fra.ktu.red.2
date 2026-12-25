import { DataStore } from "fra.ktu.red-component";
import { ICommand } from "./icommand";

export class AssignEmulatorCommand implements ICommand {
  historyLabel = "AssignEmulatorCommand";
  modulatorId: string | null;
  oldModulatorId?: string | null;
  signalName: string | null;

  constructor(signalName: string | null, modulatorId: string | null) {
    this.signalName = signalName;
    this.modulatorId = modulatorId;
  }

  execute() {
    this.oldModulatorId = DataStore.getInstance().getStore(
      "signals." + this.signalName + ".emulator",
    );
    DataStore.getInstance().setStore(
      "signals." + this.signalName + ".emulator",
      this.modulatorId,
    );
  }

  revert() {
    DataStore.getInstance().setStore(
      "signals." + this.signalName + ".emulator",
      this.oldModulatorId,
    );
  }
}
