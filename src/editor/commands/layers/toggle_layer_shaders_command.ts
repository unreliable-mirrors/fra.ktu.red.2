import { DataStore, ShaderLayerState } from "fra.ktu.red-component";
import { ICommand } from "../icommand";

/** Hides all shaders of a layer, or shows them all when none is visible. */
export class ToggleLayerShadersCommand implements ICommand {
  historyLabel = "ToggleLayerShadersCommand";
  owner: string;
  /** The shaders that this command changed. */
  changed: number[] = [];

  constructor(layerId: number) {
    this.owner = `editorScene.layers.!${layerId}.shaders`;
  }

  execute() {
    const shaders = this.shaders();
    const visible = !shaders.some((shader) => shader.visible);
    this.changed = shaders
      .filter((shader) => shader.visible !== visible)
      .map((shader) => shader.id);
    this.toggle();
  }

  revert() {
    this.toggle();
  }

  private shaders(): ShaderLayerState[] {
    return DataStore.getInstance().getStore(this.owner) ?? [];
  }

  private toggle() {
    for (const shader of this.shaders()) {
      if (!this.changed.includes(shader.id)) continue;
      shader.visible = !shader.visible;
      DataStore.getInstance().touch(`${this.owner}.!${shader.id}`);
    }
  }
}
