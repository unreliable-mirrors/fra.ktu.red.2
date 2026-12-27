import { DataStore, SceneState } from "fra.ktu.red-component";
import { ICommand } from "./icommand";
import { OriginalField } from "../helpers/original_field";

export class SetSceneFieldCommand implements ICommand {
  historyLabel = "SetSceneFieldCommand";
  field: "name" | "duration" | "trailFade";
  value: string | number;
  original = new OriginalField();

  constructor(field: "name", value: string);
  constructor(field: "duration" | "trailFade", value: number);
  constructor(
    field: "name" | "duration" | "trailFade",
    value: string | number,
  ) {
    this.field = field;
    this.value = value;
  }

  execute(): void {
    const scene: SceneState = DataStore.getInstance().getStore("editorScene");
    this.original.keep(scene, this.field);
    DataStore.getInstance().setStore("editorScene." + this.field, this.value);
  }

  revert(): void {
    const scene: SceneState = DataStore.getInstance().getStore("editorScene");
    this.original.putBack(scene, this.field);
    DataStore.getInstance().touch("editorScene." + this.field);
  }
}
