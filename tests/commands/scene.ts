import {
  BackgroundLayer,
  BlurShader,
  DataStore,
  LfoModulator,
  PixelateShader,
  RandomModulator,
  VideoLayer,
  type DisplayLayerState,
  type ModulatorState,
  type SceneState,
  type ShaderLayerState,
} from "fra.ktu.red-component";
import { clearCommands, clearRedo } from "../../src/ktu/helpers/commands_manager";

export const store = DataStore.getInstance();

export const scene = () => store.getStore("editorScene") as SceneState;

const withId = <T extends { id: number }>(state: unknown, id: number): T => ({
  ...(state as T),
  id,
});

const shader = (id: number, name: string) => ({
  ...withId<ShaderLayerState>(
    (id % 2 ? PixelateShader : BlurShader).getDefaultState("editorScene"),
    id,
  ),
  name,
});

const layer = (
  id: number,
  name: string,
  shaders: ShaderLayerState[] = [],
): DisplayLayerState => ({
  ...withId<DisplayLayerState>(VideoLayer.getDefaultState("editorScene"), id),
  name,
  shaders,
});

/**
 * A scene with three of everything, so that positions matter:
 * layers 1, 2, 3 (2 has shaders 21, 22, 23), scene shaders 11, 12, 13,
 * modulators 31, 32, 33 and signals a, b, c. Layer 2 is selected.
 */
export function resetScene() {
  clearCommands();
  clearRedo();
  window.localStorage.clear();

  store.setStore("editorScene", { counter: 0 });
  const state: SceneState = {
    name: "test",
    width: 604,
    height: 1072,
    duration: 5,
    layers: [
      {
        ...withId<DisplayLayerState>(
          BackgroundLayer.getDefaultState("editorScene", "black"),
          1,
        ),
        name: "one",
      },
      layer(2, "two", [
        shader(21, "two-one"),
        shader(22, "two-two"),
        shader(23, "two-three"),
      ]),
      layer(3, "three"),
    ],
    shaders: [shader(11, "s-one"), shader(12, "s-two"), shader(13, "s-three")],
    modulators: [
      withId<ModulatorState>(LfoModulator.getDefaultState("editorScene"), 31),
      withId<ModulatorState>(RandomModulator.getDefaultState("editorScene"), 32),
      withId<ModulatorState>(LfoModulator.getDefaultState("editorScene"), 33),
    ],
    signals: ["a", "b", "c"],
    assets: {},
    counter: 20,
  };
  store.setStore("editorScene", state);
  store.setStore("signals", { a: {}, b: {}, c: {} });
  store.setStore("activeThingId", 2);
}

/** Everything as a saved file would hold it. */
export const savedScene = (): SceneState => JSON.parse(JSON.stringify(scene()));

/**
 * What undo has to put back: the scene, the emulators of the signals and the selection.
 * Left out are the counter that numbers new names and the stored files: they have their own
 * tests, so that what is known about them doesn't hide the rest.
 */
export function snapshot() {
  const { counter: _counter, assets: _assets, ...rest } = savedScene();
  return {
    scene: rest,
    signals: JSON.parse(JSON.stringify(store.getStore("signals"))),
    activeThingId: store.getStore("activeThingId") ?? null,
  };
}
