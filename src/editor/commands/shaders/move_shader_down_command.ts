import { ICommand } from "../icommand";
import { moveShader } from "../../helpers/move_shader";

export class MoveShaderDownCommand implements ICommand {
  historyLabel = "MoveShaderDownCommand";
  shaderId: number;
  destinationLayerId?: number;
  moved = false;

  constructor(shaderId: number, destinationLayerId?: number) {
    this.shaderId = shaderId;
    this.destinationLayerId = destinationLayerId;
  }

  execute() {
    this.moved = moveShader(this.shaderId, -1, this.destinationLayerId);
  }

  revert() {
    if (this.moved) {
      moveShader(this.shaderId, 1, this.destinationLayerId);
    }
  }
}
