import { DataStore, SceneState } from "fra.ktu.red-component";

/** The id of the modulator that stands in for a signal without a real value, by the name of the signal. */
type Emulators = Record<string, string | number>;

/** The library reads an emulator from `signals`. The scene remembers it, which only the editor knows of. */
type SceneWithEmulators = SceneState & { emulators?: Emulators };

type Emulator = Emulators[string] | null | undefined;

const editorScene = (): SceneWithEmulators =>
  DataStore.getInstance().getStore("editorScene");

export const getEmulator = (signalName: string): Emulator =>
  DataStore.getInstance().getStore(`signals.${signalName}.emulator`);

/** In `signals` and in the scene, so that both always say the same. */
export const setEmulator = (signalName: string, modulatorId: Emulator) => {
  const scene = editorScene();
  const { [signalName]: _old, ...emulators } = scene.emulators ?? {};
  if (modulatorId !== null && modulatorId !== undefined) {
    emulators[signalName] = modulatorId;
  }
  keepEmulators(scene, emulators);
  DataStore.getInstance().setStore(
    `signals.${signalName}.emulator`,
    modulatorId,
  );
};

/** The signals that a modulator stands in for, each with the id as it is stored. */
export const signalsEmulatedBy = (modulatorId: number): [string, Emulator][] =>
  Object.entries(editorScene().emulators ?? {}).filter(
    ([, id]) => String(id) === String(modulatorId),
  );

/** Puts the emulators of a scene that is about to be shown in place of those of the scene before. */
export const showEmulatorsOf = (scene: SceneWithEmulators) => {
  // Not every file has these lists: the library completes the scene once it is shown.
  const signals = new Set(scene.signals ?? []);
  const modulators = new Set(
    (scene.modulators ?? []).map(({ id }) => String(id)),
  );
  const emulators = Object.entries(scene.emulators ?? {}).filter(
    ([signalName, id]) => signals.has(signalName) && modulators.has(String(id)),
  );
  keepEmulators(scene, Object.fromEntries(emulators));

  DataStore.getInstance().setStore("signals", {});
  for (const [signalName, id] of emulators) {
    DataStore.getInstance().setStore(`signals.${signalName}.emulator`, id);
  }
};

/** A scene without emulators has no field for them, like the files from before there was one. */
const keepEmulators = (scene: SceneWithEmulators, emulators: Emulators) => {
  if (Object.keys(emulators).length > 0) {
    scene.emulators = emulators;
  } else {
    delete scene.emulators;
  }
};
