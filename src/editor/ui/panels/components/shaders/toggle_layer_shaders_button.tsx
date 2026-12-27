import jsx from "texsaur";
import { DataStore, KTUComponent, ShaderLayerState } from "fra.ktu.red-component";
import { executeCommand } from "../../../../../ktu/helpers/commands_manager";
import { IconHidden, IconVisible } from "../../../../../ktu/helpers/icons";
import { ToggleLayerShadersCommand } from "../../../../commands/layers/toggle_layer_shaders_command";

/** Shows or hides all shaders of a layer. It listens to each of them, as they can also be hidden one by one. */
class ToggleLayerShadersButton extends KTUComponent {
  layerId: number;

  constructor(props: { binding?: string; layerId: number }) {
    super(props);
    this.layerId = props.layerId;
  }

  render(): Element {
    const shaders: ShaderLayerState[] =
      DataStore.getInstance().getStore(
        `editorScene.layers.!${this.layerId}.shaders`,
      ) ?? [];
    const visible = shaders.some((shader) => shader.visible);
    return (
      <span
        title={visible ? "Hide all shaders" : "Show all shaders"}
        onclick={() => this.handleClick()}
      >
        {visible ? IconVisible() : IconHidden()}
      </span>
    );
  }

  handleClick() {
    executeCommand(new ToggleLayerShadersCommand(this.layerId));
  }
}

export function ToggleLayerShadersButtonComponent(props: {
  layerId: number;
  shaders: ShaderLayerState[];
}): Element {
  const { layerId, shaders } = props;
  return new ToggleLayerShadersButton({
    layerId,
    binding: shaders
      .map((shader) => `editorScene.layers.!${layerId}.shaders.!${shader.id}`)
      .join(","),
  });
}
customElements.define("toggle-layer-shaders-button", ToggleLayerShadersButton);
