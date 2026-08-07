import {
  BackgroundLayer,
  DataStore,
  getStartingName,
} from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { clearCommands, clearRedo } from "../../ktu/helpers/commands_manager";
import { SceneState } from "fra.ktu.red-component";
import { touchThingsById } from "../helpers/active_helper";

export class NewStateCommand implements ICommand {
  historyLabel = "NewStateCommand";
  undoable?: boolean | undefined = false;
  payload?: SceneState;
  constructor(payload?: SceneState) {
    this.payload = payload;
  }
  execute(): void {
    try {
      const autosavedState = window.localStorage.getItem("autosavedState");
      if (autosavedState) {
        const parsedState = JSON.parse(autosavedState);
        if (parsedState?.data) {
          window.localStorage.setItem(
            "lastSessionState",
            JSON.stringify(autosavedState),
          );
        }
      }
    } catch (e) {
      console.error("Error loading autosaved state:", e);
    }

    const state: SceneState = {
      name: getStartingName(),
      width: 604,
      height: 1072,
      duration: 5,
      layers: [BackgroundLayer.getDefaultState("editorScene", "black")],
      shaders: [],
      modulators: [],
      signals: [],
      assets: {},
      counter: 0,
    };
    clearCommands();
    clearRedo();
    const activeThingId = DataStore.getInstance().getStore("activeThingId");
    DataStore.getInstance().setStore("activeThingId", null);
    touchThingsById(activeThingId);
    DataStore.getInstance().setStore(
      "editorScene",
      this.payload ? this.payload : state,
    );
  }
  revert(): void {}
}
