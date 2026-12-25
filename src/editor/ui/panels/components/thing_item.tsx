import { KTUComponent } from "fra.ktu.red-component";

/**
 * The item of a layer, shader or modulator in its panel. The first binding is its state.
 * When a whole scene is replaced, items can be told to draw after their thing is gone and before
 * their list is drawn again. Throwing then would stop the change half-way, so they draw nothing.
 */
export abstract class ThingItem extends KTUComponent {
  reRender() {
    if (this.bindingData[this.bindingKeys[0]] === undefined) {
      this.innerHTML = "";
      return;
    }
    super.reRender();
  }
}
