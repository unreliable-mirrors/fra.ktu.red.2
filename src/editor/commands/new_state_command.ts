import {
  BackgroundLayer,
  DataStore,
  getStartingName,
} from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { clearCommands, clearRedo } from "../../ktu/helpers/commands_manager";
import { SceneState } from "fra.ktu.red-component";
import { startAutosaveSession } from "../helpers/autosave";
import { touchThingsById } from "../helpers/active_helper";

export class NewStateCommand implements ICommand {
  historyLabel = "NewStateCommand";
  undoable?: boolean | undefined = false;
  payload?: SceneState;
  constructor(payload?: SceneState) {
    this.payload = payload;
  }
  execute(): void {
    startAutosaveSession();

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
    // The emulators of the signals aren't part of a scene, and would stay for signals of the same
    // name. They go first, so that nothing is drawn with those of the old scene.
    DataStore.getInstance().setStore("signals", {});
    DataStore.getInstance().setStore(
      "editorScene",
      this.payload ? this.payload : state,
    );
  }
  revert(): void {}
}
