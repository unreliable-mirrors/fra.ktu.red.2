import { ICommand } from "./icommand";
import { getEmulator, setEmulator } from "../helpers/emulators";

export class AssignEmulatorCommand implements ICommand {
  historyLabel = "AssignEmulatorCommand";
  modulatorId: string | null;
  oldModulatorId: ReturnType<typeof getEmulator>;
  signalName: string;

  constructor(signalName: string, modulatorId: string | null) {
    this.signalName = signalName;
    this.modulatorId = modulatorId;
  }

  execute() {
    this.oldModulatorId = getEmulator(this.signalName);
    setEmulator(this.signalName, this.modulatorId);
  }

  revert() {
    setEmulator(this.signalName, this.oldModulatorId);
  }
}
