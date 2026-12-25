import { cacheAsset, DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";

export class LoadFileCommand implements ICommand {
  historyLabel = "LoadFileCommand";
  sceneStateId: string;
  id: number;
  file: string;
  oldHash?: string;
  hash?: string;
  /** The scene didn't have this content yet, on another layer or left from before. */
  isNewAsset = false;
  constructor(sceneStateId: string, id: number, file: string) {
    this.sceneStateId = sceneStateId;
    this.id = id;
    this.file = file;
  }
  execute(): void {
    if (this.file.startsWith("data:")) {
      const scene: SceneState = DataStore.getInstance().getStore(
        this.sceneStateId,
      );
      const hashesBefore = new Set(Object.keys(scene.assets));
      this.hash = cacheAsset(this.sceneStateId, this.file);
      this.isNewAsset = !hashesBefore.has(this.hash);

      const state = DataStore.getInstance().getStore(
        this.sceneStateId + ".layers.!" + this.id,
      );
      this.oldHash = state.imageHash;
      state.imageHash = this.hash;
      DataStore.getInstance().touch(this.sceneStateId + ".layers.!" + this.id);
    }
  }
  revert(): void {
    if (this.hash === undefined) {
      return;
    }
    const state = DataStore.getInstance().getStore(
      this.sceneStateId + ".layers.!" + this.id,
    );
    state.imageHash = this.oldHash;
    this.removeUnusedAsset(this.hash);
    DataStore.getInstance().touch(this.sceneStateId + ".layers.!" + this.id);
  }

  /**
   * The library's freeAsset doesn't fit: it counts every layer that ever showed the content,
   * also those that show something else by now or are gone.
   */
  private removeUnusedAsset(hash: string): void {
    const scene: SceneState = DataStore.getInstance().getStore(
      this.sceneStateId,
    );
    const isUsed = scene.layers.some(
      (layer) => (layer as { imageHash?: string }).imageHash === hash,
    );
    // What was there before stays: undoing further back may need it, for a removed layer.
    if (this.isNewAsset && !isUsed) {
      delete scene.assets[hash];
      DataStore.getInstance().touch(this.sceneStateId + ".assets");
    }
  }
}
