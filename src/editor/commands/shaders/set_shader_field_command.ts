import {
  DataStore,
  EventDispatcher,
  ShaderLayerState,
} from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { OriginalField } from "../../helpers/original_field";

export class SetShaderFieldCommand implements ICommand {
  historyLabel = "SetShaderFieldCommand";
  id: number;
  field: string;
  value: string | boolean | number;
  original = new OriginalField();
  owner: string;

  constructor(
    id: number,
    field: string,
    value: string | boolean | number,
    owner: string,
  ) {
    this.id = id;
    this.field = field;
    this.value = value;
    this.owner = owner;
  }
  execute(): void {
    console.log("EXECUTE", this.id, this.field, this.value, this.owner);
    const shaders: ShaderLayerState[] = DataStore.getInstance().getStore(
      this.owner,
    );
    const shader = shaders.find((shader) => shader.id === this.id);
    console.log("SHADER", shader);
    if (shader) {
      this.original.keep(shader, this.field);
      (shader as any)[this.field] = this.value;
      if (this.field === "visible") {
        DataStore.getInstance().touch(`${this.owner}.!${this.id}`);
      } else {
        EventDispatcher.getInstance().dispatchEvent(
          `${this.owner}.!` + this.id,
          "change",
          {
            field: this.field,
            value: this.value,
          },
        );
      }
    }
  }
  revert(): void {
    const shaders: ShaderLayerState[] = DataStore.getInstance().getStore(
      this.owner,
    );
    const shader = shaders.find((shader) => shader.id === this.id);
    if (shader) {
      this.original.putBack(shader, this.field);
      if (this.field === "visible") {
        DataStore.getInstance().touch(`${this.owner}.!${this.id}`);
      } else {
        EventDispatcher.getInstance().dispatchEvent(
          `${this.owner}.!` + this.id,
          "change",
          {
            field: this.field,
            value: (shader as any)[this.field],
          },
        );
      }
    }
  }
}
