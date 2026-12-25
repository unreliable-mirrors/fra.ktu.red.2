import { DataStore, ShaderLayerState } from "fra.ktu.red-component";

/**
 * Swaps a shader with its neighbour, in the list of the scene or of a layer.
 * Returns false, and changes nothing, if there is none on that side.
 */
export const moveShader = (
  shaderId: number,
  step: 1 | -1,
  layerId?: number,
): boolean => {
  const owner =
    layerId === undefined ? "editorScene" : "editorScene.layers.!" + layerId;
  const shaders = DataStore.getInstance().getStore(owner + ".shaders") as
    | ShaderLayerState[]
    | undefined;
  if (!Array.isArray(shaders)) {
    return false;
  }
  const index = shaders.findIndex((shader) => shader.id === shaderId);
  const other = index + step;
  if (index === -1 || other < 0 || other >= shaders.length) {
    return false;
  }
  [shaders[index], shaders[other]] = [shaders[other], shaders[index]];
  DataStore.getInstance().touch(
    layerId === undefined ? "editorScene.shaders" : owner,
  );
  return true;
};
