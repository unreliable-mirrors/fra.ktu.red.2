import { DataStore, ModulatorState } from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { touchThingsById } from "../../helpers/active_helper";
import { SignalAssignments } from "../../helpers/signal_assignments";

export class RemoveModulatorCommand implements ICommand {
  historyLabel = "RemoveModulatorCommand";
  state: ModulatorState;
  oldThingId!: number;
  position!: number;
  assignments = new SignalAssignments();
  constructor(state: ModulatorState) {
    this.state = state;
  }
  execute() {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    this.position = modulators.findIndex(
      (modulator) => modulator.id === this.state.id,
    );
    modulators.splice(this.position, 1);
    this.assignments.take(this.state.name);
    this.oldThingId = DataStore.getInstance().getStore("activeThingId");

    if (modulators.length > 0) {
      let nPosition = this.position;
      if (nPosition >= modulators.length) {
        nPosition = modulators.length - 1;
      }
      if (this.oldThingId === this.state.id) {
        DataStore.getInstance().setStore(
          "activeThingId",
          modulators[nPosition].id,
        );
        touchThingsById(modulators[nPosition].id);
      }
    } else {
      DataStore.getInstance().setStore("activeThingId", null);
    }

    DataStore.getInstance().touch("editorScene.modulators");
    this.assignments.touch();
  }

  revert() {
    const modulators: ModulatorState[] = DataStore.getInstance().getStore(
      "editorScene.modulators",
    );
    modulators.splice(this.position, 0, this.state);
    this.assignments.putBack();
    DataStore.getInstance().setStore("activeThingId", this.oldThingId);
    DataStore.getInstance().touch("editorScene.modulators");
    this.assignments.touch();
    touchThingsById(this.oldThingId);
  }
}
