import jsx from "texsaur";
import { DisplayLayerState, KTUComponent } from "fra.ktu.red-component";
import {
  canRecord,
  MOST_SECONDS,
  recordingOf,
  startRecording,
  stopRecording,
} from "../../../../helpers/camera_recording";

const CHECK_MS = 250;

type Shown = "record" | "stop" | "saving";

/** Records the camera of a layer into a new layer. It shows a recording that began before it was drawn too. */
class RecordButton extends KTUComponent {
  private layer: DisplayLayerState;
  /** Why the camera gives no picture, or empty. */
  private reason: string;
  private shown: Shown = "record";
  private timer?: ReturnType<typeof setInterval>;

  constructor(props: { layer: DisplayLayerState; reason: string }) {
    super();
    this.layer = props.layer;
    this.reason = props.reason;
  }

  connectedCallback(): void {
    super.connectedCallback();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.follow(), CHECK_MS);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.timer);
  }

  render(): Element {
    this.shown = this.toShow();
    if (this.shown === "stop") {
      return (
        <span>
          <button
            type="button"
            className="recording"
            onclick={() => this.handleClick(() => stopRecording(this.layer.id))}
          >
            Stop
          </button>
          <span className="seconds">{this.time()}</span>
        </span>
      );
    }
    if (this.shown === "saving") {
      return (
        <span>
          <button type="button" disabled={true}>
            Saving
          </button>
        </span>
      );
    }
    return (
      <span>
        <button
          type="button"
          disabled={this.reason !== "" || !canRecord()}
          title={canRecord() ? "" : "This browser can't record a camera"}
          onclick={() => this.handleClick(() => startRecording(this.layer))}
        >
          Record
        </button>
      </span>
    );
  }

  private toShow(): Shown {
    const recording = recordingOf(this.layer.id);
    if (!recording) {
      return "record";
    }
    return recording.status === "saving" ? "saving" : "stop";
  }

  private time(): string {
    const recording = recordingOf(this.layer.id);
    return recording?.status === "recording"
      ? ` ${recording.seconds} of ${MOST_SECONDS} s`
      : " starting";
  }

  private follow(): void {
    if (this.toShow() !== this.shown) {
      this.reRender();
    } else if (this.shown === "stop") {
      // Only the text: a button that is drawn again in the middle of a click misses it.
      this.querySelector(".seconds")!.textContent = this.time();
    }
  }

  private handleClick(action: () => void): void {
    action();
    this.reRender();
  }
}

export function RecordButtonComponent(props: {
  layer: DisplayLayerState;
  reason: string;
}): Element {
  return new RecordButton(props);
}

customElements.define("record-button", RecordButton);
