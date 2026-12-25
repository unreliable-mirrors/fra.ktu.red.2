import { DataStore, LayerState } from "fra.ktu.red-component";
import { ICommand } from "../icommand";

export class DuplicateLayerCommand implements ICommand {
  historyLabel = "DuplicateLayerCommand";
  id: number;
  /** Made once, so that redo brings back the same copy, with the same id. */
  copy?: LayerState;
  constructor(id: number) {
    this.id = id;
  }

  execute(): void {
    const layers: LayerState[] =
      DataStore.getInstance().getStore("editorScene.layers");
    const layerToDuplicate = layers.find((layer) => layer.id === this.id);
    const position = layers.findIndex((layer) => layer.id === this.id);
    if (layerToDuplicate) {
      this.copy ??= {
        ...layerToDuplicate,
        id: Math.floor(Math.random() * 1000000),
        name: layerToDuplicate.name + "_copy",
      };
      layers.splice(position + 1, 0, this.copy);
      DataStore.getInstance().touch("editorScene.layers");
    }
  }

  revert(): void {
    const layers: LayerState[] =
      DataStore.getInstance().getStore("editorScene.layers");
    const updatedLayers = layers.filter((layer) => layer.id !== this.copy?.id);
    DataStore.getInstance().setStore("editorScene.layers", updatedLayers);
  }
}
