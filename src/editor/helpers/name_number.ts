import { DataStore, SceneState } from "fra.ktu.red-component";

const getScene = () =>
  DataStore.getInstance().getStore("editorScene") as SceneState;

/**
 * The number that the library takes from the scene to name a new thing, as in "blur_21".
 * Undo gives it back and redo takes it again. That can't lead to two things with one name:
 * what comes after an edit is undone before it, and a new edit clears redo.
 */
export class NameNumber {
  private before?: number;
  private after?: number;

  /** Call it right before the library makes the new thing, and `taken` right after. */
  taking(): void {
    this.before = getScene().counter;
  }

  taken(): void {
    this.after = getScene().counter;
  }

  takeAgain(): void {
    const scene = getScene();
    scene.counter = Math.max(scene.counter ?? 0, this.after ?? 0);
  }

  giveBack(): void {
    const scene = getScene();
    // If something else took a number since, it stays taken.
    if (scene.counter !== this.after) {
      return;
    }
    if (this.before === undefined) {
      delete (scene as Partial<SceneState>).counter; // a file without one
    } else {
      scene.counter = this.before;
    }
  }
}
