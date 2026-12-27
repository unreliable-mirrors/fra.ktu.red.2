import jsx from "texsaur";
import {
  EventDispatcher,
  KTUComponent,
  LayerState,
} from "fra.ktu.red-component";
import { ISetting } from "../../../../settings/isetting";
import { Cameras, followCameras } from "../../../../helpers/cameras";

class CameraSelect extends KTUComponent {
  setting: ISetting;
  owner: string;
  private layerKey: string;
  private handleChange = () => this.updateStateWrapper();

  constructor(props: { layerKey: string; setting: ISetting; owner: string }) {
    super({ binding: `${props.layerKey},cameras` });
    this.layerKey = props.layerKey;
    this.setting = props.setting;
    this.owner = props.owner;
  }

  connectedCallback(): void {
    super.connectedCallback();
    // Commands that set a field, and their undo, announce a "change" and no "update".
    EventDispatcher.getInstance().addEventListener(
      this.layerKey,
      "change",
      this.handleChange,
    );
    followCameras();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    EventDispatcher.getInstance().removeEventListener(
      this.layerKey,
      "change",
      this.handleChange,
    );
  }

  render(): Element {
    const state: LayerState | undefined = this.bindingData[this.layerKey];
    if (!state) {
      return <span></span>;
    }
    const { list, allowed }: Cameras = this.bindingData["cameras"] ?? {
      list: [],
      allowed: false,
      refused: false,
    };
    const chosen: string = (state as any)[this.setting.field] ?? "";
    const options = [{ id: "", label: "Default camera" }, ...list];
    if (!options.some(({ id }) => id === chosen)) {
      // Ids differ per computer, browser and site. Without access nobody knows whether it is here.
      options.push({
        id: chosen,
        label: allowed ? "Unknown camera (not connected)" : "Chosen camera",
      });
    }
    return (
      <select
        onchange={(e: Event) =>
          this.setting.onchange(
            state.id,
            (e.target as HTMLSelectElement).value,
            this.owner,
          )
        }
      >
        {options.map(({ id, label }) => (
          <option value={id} selected={id === chosen}>
            {label}
          </option>
        ))}
      </select>
    );
  }
}

export function CameraSelectComponent(props: {
  layerKey: string;
  setting: ISetting;
  owner: string;
}): Element {
  return new CameraSelect(props);
}

customElements.define("camera-select", CameraSelect);
