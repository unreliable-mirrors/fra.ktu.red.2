import {
  CameraLayerState,
  DataStore,
  SceneState,
  VideoLayer,
  VideoLayerState,
} from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { touchThingsById } from "../../helpers/active_helper";
import { AddedAsset } from "../../helpers/added_asset";
import { copyLayer } from "../../helpers/copy_helper";
import { NameNumber } from "../../helpers/name_number";

/** A camera layer as it was last, and its place in the list. */
export type LastCamera = { layer: CameraLayerState; position: number };

/**
 * Puts what was taken from a camera layer into a new layer right above it, in the same place and with copies of its shaders.
 * `content` is a data URL, taken before: redo brings back the same one. `what` goes into the name, as in "camera_1_picture_2".
 *
 * What was recorded for a while comes later than the click. With `last` the camera layer may be gone: then the new one is
 * where that was. And what is selected by then stays selected, unless it is the camera layer.
 */
export class CameraToLayerCommand implements ICommand {
  historyLabel = "CameraToLayerCommand";
  private asset: AddedAsset;
  private nameNumber = new NameNumber();
  private oldId!: number;
  /** Made once, so that redo brings back the same layer, with the same ids. */
  private created?: VideoLayerState;

  constructor(
    private cameraLayerId: number,
    content: string,
    private what: string,
    private last?: LastCamera,
  ) {
    this.asset = new AddedAsset("editorScene", content);
  }

  execute(): void {
    const { layers } = this.scene;
    const index = layers.findIndex(({ id }) => id === this.cameraLayerId);
    const camera = (layers[index] ?? this.last?.layer) as CameraLayerState;
    const position =
      index >= 0
        ? index + 1
        : Math.min(this.last?.position ?? layers.length, layers.length);
    const imageHash = this.asset.add();
    if (this.created) {
      this.nameNumber.takeAgain();
    } else {
      this.created = this.create(camera, imageHash);
    }
    layers.splice(position, 0, this.created);

    this.oldId = DataStore.getInstance().getStore("activeThingId");
    if (!this.last || this.isSelected(camera)) {
      DataStore.getInstance().setStore("activeThingId", this.created.id);
    }
    touchThingsById(this.oldId);
    DataStore.getInstance().touch("editorScene.layers");
  }

  revert(): void {
    this.nameNumber.giveBack();
    const { scene } = this;
    scene.layers = scene.layers.filter(({ id }) => id !== this.created?.id);
    this.asset.removeIfUnused();

    DataStore.getInstance().setStore("activeThingId", this.oldId);
    touchThingsById(this.oldId);
    DataStore.getInstance().touch("editorScene.layers");
  }

  /** Also if one of its shaders is, or nothing at all. */
  private isSelected({ id, shaders }: CameraLayerState): boolean {
    return (
      this.oldId == null ||
      this.oldId === id ||
      shaders.some((shader) => shader.id === this.oldId)
    );
  }

  /** Everything that the camera layer has, besides its camera, is a field of a video layer too. */
  private create(camera: CameraLayerState, imageHash: string): VideoLayerState {
    const { cameraId: _, ...copy } = copyLayer(camera) as CameraLayerState;
    this.nameNumber.taking();
    const defaults = VideoLayer.getDefaultState("editorScene");
    this.nameNumber.taken();
    return {
      ...defaults,
      ...copy,
      type: defaults.type,
      name: `${camera.name}_${this.what}_${this.scene.counter}`,
      imageHash,
    };
  }

  private get scene(): SceneState {
    return DataStore.getInstance().getStore("editorScene");
  }
}
