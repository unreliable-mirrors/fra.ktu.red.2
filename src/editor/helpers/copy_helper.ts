import {
  DataStore,
  DisplayLayerState,
  ModulatorState,
  SceneState,
  ShaderLayerState,
} from "fra.ktu.red-component";

const usedIds = (): Set<number> => {
  const scene: SceneState = DataStore.getInstance().getStore("editorScene");
  return new Set(
    [
      ...scene.layers,
      ...scene.layers.flatMap((layer) => layer.shaders),
      ...scene.shaders,
      ...scene.modulators,
    ].map((thing) => thing.id),
  );
};

/** An id that nothing in the scene has; adds it to the used ones. */
const newId = (used: Set<number>): number => {
  let id: number;
  do {
    id = Math.floor(Math.random() * 1000000);
  } while (used.has(id));
  used.add(id);
  return id;
};

export const copyShader = (shader: ShaderLayerState): ShaderLayerState => ({
  ...structuredClone(shader),
  id: newId(usedIds()),
  name: shader.name + "_copy",
});

/** Signals find a modulator by its name, so the copy gets one that is free. */
export const copyModulator = (modulator: ModulatorState): ModulatorState => {
  const scene: SceneState = DataStore.getInstance().getStore("editorScene");
  let name = modulator.name;
  do {
    name += "_copy";
  } while (scene.modulators.some((other) => other.name === name));
  return { ...structuredClone(modulator), id: newId(usedIds()), name };
};

/**
 * The shaders inside get their own ids too: the selection is one id for the whole scene, so
 * with the same id the shaders of both layers would be selected at once.
 */
export const copyLayer = (layer: DisplayLayerState): DisplayLayerState => {
  const used = usedIds();
  const copy: DisplayLayerState = {
    ...structuredClone(layer),
    id: newId(used),
    name: layer.name + "_copy",
  };
  for (const shader of copy.shaders) {
    shader.id = newId(used);
    // A mask, an RGBlend or a Datamosh keeps pointing at another layer, but one that uses its own layer uses the copy.
    const reader = shader as {
      baseLayerId?: number;
      maskLayerId?: number;
      blendLayerId?: number;
      movementLayerId?: number;
    };
    if (reader.baseLayerId === layer.id) {
      reader.baseLayerId = copy.id;
    }
    if (reader.maskLayerId === layer.id) {
      reader.maskLayerId = copy.id;
    }
    if (reader.blendLayerId === layer.id) {
      reader.blendLayerId = copy.id;
    }
    if (reader.movementLayerId === layer.id) {
      reader.movementLayerId = copy.id;
    }
  }
  return copy;
};
