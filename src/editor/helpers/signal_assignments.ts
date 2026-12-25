import {
  DataStore,
  LayerState,
  ModulatorState,
  SceneState,
} from "fra.ktu.red-component";

type Assignment = {
  thing: LayerState | ModulatorState;
  /** Where the thing is in the store. */
  path: string;
  field: string;
  signalName: string;
};

/**
 * The fields that follow a modulator. The library lets go of them too once it notices that the
 * modulator is gone, but it doesn't remember them.
 */
export class SignalAssignments {
  private taken: Assignment[] = [];

  /** Takes the modulator off every field in the scene. Call `touch` when the scene is complete. */
  take(modulatorName: string): void {
    const signalName = "modulator." + modulatorName;
    this.taken = everyThing().flatMap(({ thing, path }) =>
      Object.keys(thing.signaledFields ?? {})
        .filter((field) => thing.signaledFields[field] === signalName)
        .map((field) => ({ thing, path, field, signalName })),
    );
    for (const { thing, field } of this.taken) {
      delete thing.signaledFields[field];
    }
  }

  putBack(): void {
    for (const { thing, field, signalName } of this.taken) {
      thing.signaledFields[field] = signalName;
    }
  }

  /** Everything that was changed is drawn again. */
  touch(): void {
    for (const path of new Set(this.taken.map(({ path }) => path))) {
      DataStore.getInstance().touch(path);
    }
  }
}

const everyThing = () => {
  const scene: SceneState = DataStore.getInstance().getStore("editorScene");
  const inList = (things: (LayerState | ModulatorState)[], list: string) =>
    things.map((thing) => ({ thing, path: `${list}.!${thing.id}` }));
  return [
    ...inList(scene.layers, "editorScene.layers"),
    ...scene.layers.flatMap((layer) =>
      inList(layer.shaders, `editorScene.layers.!${layer.id}.shaders`),
    ),
    ...inList(scene.shaders, "editorScene.shaders"),
    ...inList(scene.modulators, "editorScene.modulators"),
  ];
};
