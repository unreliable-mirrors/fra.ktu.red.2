import jsx from "texsaur";
import { DisplayLayerState, KTUComponent } from "fra.ktu.red-component";
import { ISetting } from "../../../../settings/isetting";
import { takePicture, whyNoPicture } from "../../../../helpers/camera_picture";
import { RecordButtonComponent } from "./record_button";

const CHECK_MS = 250;

/** Hands what the camera of a layer gives at the click to its setting. The button "Record" is beside it. */
class TakePictureButton extends KTUComponent {
  private layer: DisplayLayerState;
  private setting: ISetting;
  private owner: string;
  private shownReason = "";
  private timer?: ReturnType<typeof setInterval>;

  constructor(props: {
    layer: DisplayLayerState;
    setting: ISetting;
    owner: string;
  }) {
    super();
    this.layer = props.layer;
    this.setting = props.setting;
    this.owner = props.owner;
  }

  connectedCallback(): void {
    super.connectedCallback();
    // Nothing tells when a camera starts or stops.
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (whyNoPicture(this.layer) !== this.shownReason) {
        this.reRender();
      }
    }, CHECK_MS);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.timer);
  }

  render(): Element {
    const reason = (this.shownReason = whyNoPicture(this.layer));
    return (
      <span>
        <button
          type="button"
          disabled={reason !== ""}
          onclick={() => this.handleClick()}
        >
          Take picture
        </button>
        <RecordButtonComponent layer={this.layer} reason={reason} />
        {reason ? <span className="reason"> {reason}</span> : <></>}
      </span>
    );
  }

  private handleClick() {
    const picture = takePicture(this.layer.id);
    if (picture) {
      this.setting.onchange(this.layer.id, picture, this.owner);
    }
  }
}

export function TakePictureButtonComponent(props: {
  layer: DisplayLayerState;
  setting: ISetting;
  owner: string;
}): Element {
  return new TakePictureButton(props);
}

customElements.define("take-picture-button", TakePictureButton);
