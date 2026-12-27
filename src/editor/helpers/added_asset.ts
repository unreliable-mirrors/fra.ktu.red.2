import { cacheAsset, DataStore, SceneState } from "fra.ktu.red-component";

/** The content of a picture or video that a command puts into the scene, and that its undo takes out again. */
export class AddedAsset {
  private hash?: string;
  /** The scene didn't have this content yet, on another layer or left from before. */
  private isNew = false;

  constructor(
    private sceneStateId: string,
    private content: string,
  ) {}

  /** Gives the hash for the `imageHash` of a layer. The same content is there only once. */
  add(): string {
    const hashesBefore = new Set(Object.keys(this.scene.assets));
    this.hash = cacheAsset(this.sceneStateId, this.content);
    this.isNew = !hashesBefore.has(this.hash);
    return this.hash;
  }

  /**
   * Call it when the layer doesn't use it any more. The library's freeAsset doesn't fit: it counts every layer that ever
   * showed the content, also those that show something else by now or are gone.
   */
  removeIfUnused(): void {
    const { hash } = this;
    if (hash === undefined) {
      return;
    }
    const isUsed = this.scene.layers.some(
      (layer) => (layer as { imageHash?: string }).imageHash === hash,
    );
    // What was there before stays: undoing further back may need it, for a removed layer.
    if (this.isNew && !isUsed) {
      delete this.scene.assets[hash];
      DataStore.getInstance().touch(this.sceneStateId + ".assets");
    }
  }

  private get scene(): SceneState {
    return DataStore.getInstance().getStore(this.sceneStateId);
  }
}
