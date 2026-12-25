import { LayerState } from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { OriginalField } from "../../helpers/original_field";
import { DataStore } from "fra.ktu.red-component";
import { EventDispatcher } from "fra.ktu.red-component";

export class SetLayerFieldCommand implements ICommand {
  historyLabel = "SetLayerFieldCommand";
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
    const layers: LayerState[] =
      DataStore.getInstance().getStore("editorScene.layers");
    const layer = layers.find((layer) => layer.id === this.id);
    console.log("SetLayerFieldCommand executing", layer);
    if (layer) {
      this.original.keep(layer, this.field);
      (layer as any)[this.field] = this.value;
      if (this.field === "visible") {
        DataStore.getInstance().touch(`editorScene.layers.!${this.id}`);
      } else {
        EventDispatcher.getInstance().dispatchEvent(
          "editorScene.layers.!" + this.id,
          "change",
          {
            field: this.field,
            value: this.value,
          },
        );
      }
    }
  }
  revert(): void {
    const layers: LayerState[] =
      DataStore.getInstance().getStore("editorScene.layers");
    const layer = layers.find((layer) => layer.id === this.id);
    if (layer) {
      this.original.putBack(layer, this.field);
      if (this.field === "visible") {
        DataStore.getInstance().touch(`editorScene.layers.!${this.id}`);
      } else {
        EventDispatcher.getInstance().dispatchEvent(
          "editorScene.layers.!" + this.id,
          "change",
          {
            field: this.field,
            value: (layer as any)[this.field],
          },
        );
      }
    }
  }
}
