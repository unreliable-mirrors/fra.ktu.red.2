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
import { showEmulatorsOf } from "../helpers/emulators";
import { clearTrails } from "../helpers/trails";
import type { EditorScene } from "../helpers/trail_fade";

export class NewStateCommand implements ICommand {
  historyLabel = "NewStateCommand";
  undoable?: boolean | undefined = false;
  payload?: SceneState;
  constructor(payload?: SceneState) {
    this.payload = payload;
  }
  execute(): void {
    startAutosaveSession();

    const state: EditorScene = {
      name: getStartingName(),
      width: 604,
      height: 1072,
      duration: 5,
      trailFade: 0,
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
    const scene = this.payload ?? state;
    // First, so that nothing of the new scene is drawn with the emulators of the old one.
    showEmulatorsOf(scene);
    DataStore.getInstance().setStore("editorScene", scene);
    clearTrails();
  }
  revert(): void {}
}
