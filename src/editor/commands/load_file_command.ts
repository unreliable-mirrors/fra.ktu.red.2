import { DataStore } from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { AddedAsset } from "../helpers/added_asset";

export class LoadFileCommand implements ICommand {
  historyLabel = "LoadFileCommand";
  sceneStateId: string;
  id: number;
  file: string;
  oldHash?: string;
  /** Undefined if there is nothing to load. */
  private asset?: AddedAsset;
  constructor(sceneStateId: string, id: number, file: string) {
    this.sceneStateId = sceneStateId;
    this.id = id;
    this.file = file;
    if (file.startsWith("data:")) {
      this.asset = new AddedAsset(sceneStateId, file);
    }
  }
  execute(): void {
    if (this.asset) {
      const hash = this.asset.add();
      const state = DataStore.getInstance().getStore(
        this.sceneStateId + ".layers.!" + this.id,
      );
      this.oldHash = state.imageHash;
      state.imageHash = hash;
      DataStore.getInstance().touch(this.sceneStateId + ".layers.!" + this.id);
    }
  }
  revert(): void {
    if (!this.asset) {
      return;
    }
    const state = DataStore.getInstance().getStore(
      this.sceneStateId + ".layers.!" + this.id,
    );
    state.imageHash = this.oldHash;
    this.asset.removeIfUnused();
    DataStore.getInstance().touch(this.sceneStateId + ".layers.!" + this.id);
  }
}
