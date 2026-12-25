import {
  BackgroundLayer,
  CameraLayer,
  DataStore,
  DisplayLayerState,
  SceneState,
  VideoLayer,
} from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { touchThingsById } from "../../helpers/active_helper";
import { NameNumber } from "../../helpers/name_number";

export class AddLayerCommand implements ICommand {
  historyLabel = "AddLayerCommand";
  id!: number;
  oldId!: number;
  oldShaderId!: number;
  layerType: string;
  createdLayerState?: DisplayLayerState;
  nameNumber = new NameNumber();

  constructor(layerType: string) {
    this.layerType = layerType;
  }

  execute(): void {
    const scene: SceneState = DataStore.getInstance().getStore("editorScene");
    let layerState: DisplayLayerState;

    if (!this.createdLayerState) {
      this.nameNumber.taking();
      switch (this.layerType) {
        case "background":
          layerState = BackgroundLayer.getDefaultState("editorScene");
          break;
        case "video":
          layerState = VideoLayer.getDefaultState("editorScene");
          break;
        case "camera":
          layerState = CameraLayer.getDefaultState("editorScene");
          break;
        default:
          layerState = BackgroundLayer.getDefaultState("editorScene");
      }
      this.nameNumber.taken();
      this.createdLayerState = layerState;
    } else {
      layerState = this.createdLayerState;
      this.nameNumber.takeAgain();
    }

    scene.layers.push(layerState);
    this.id = layerState.id;
    this.oldId = DataStore.getInstance().getStore("activeThingId");

    DataStore.getInstance().setStore("activeThingId", this.id);
    touchThingsById(this.oldId);
    DataStore.getInstance().touch("editorScene.layers");
  }

  revert(): void {
    this.nameNumber.giveBack();
    const scene: SceneState = DataStore.getInstance().getStore("editorScene");
    scene.layers = scene.layers.filter((layer) => layer.id !== this.id);

    DataStore.getInstance().setStore("activeThingId", this.oldId);
    touchThingsById(this.oldId);
    DataStore.getInstance().touch("editorScene.layers");
  }
}
