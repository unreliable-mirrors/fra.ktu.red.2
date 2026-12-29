import jsx from "texsaur";
import { DataStore, KTUComponent, LayerState } from "fra.ktu.red-component";
import { executeCommand } from "../../../../../ktu/helpers/commands_manager";
import { ActivateThingCommand } from "../../../../commands/activate_thing_command";

class LayerHint extends KTUComponent {
  layerId: number | null;
  noLayer: string;

  constructor(layerId: number | null, noLayer = "No Layer") {
    super();
    this.layerId = layerId;
    this.noLayer = noLayer;
  }

  render(): Element {
    const layers = DataStore.getInstance().getStore("editorScene.layers") as LayerState[];
    const layerName = layers.find((layer) => layer.id === this.layerId)?.name;
    return (
      <span onclick={() => this.handleClick()}>
        {layerName ?? this.noLayer}
      </span>
    );
  }

  handleClick() {
    if (this.layerId == null) {
      return;
    }
    executeCommand(new ActivateThingCommand(this.layerId!));
  }
}

export function LayerHintComponent(props: { layerId: number | null; noLayer?: string }): Element {
  return new LayerHint(props.layerId, props.noLayer);
}

customElements.define("layer-hint", LayerHint);
