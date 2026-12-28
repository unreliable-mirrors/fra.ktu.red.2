import jsx from "texsaur";
import { KTUComponent } from "fra.ktu.red-component";
import {
  runningRecordings,
  stopRecording,
  type RunningRecording,
} from "../../../helpers/camera_recording";

const CHECK_MS = 250;

/** As in "0:12". */
export const formatSeconds = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Every camera that is recorded, whatever is selected, and a button to stop each. Empty if there is none. */
class RunningRecordings extends KTUComponent {
  /** By the id of the camera layer. An entry stays the same element, as a button that is drawn again misses a click. */
  private entries = new Map<number, HTMLElement>();
  private timer?: ReturnType<typeof setInterval>;

  connectedCallback(): void {
    super.connectedCallback();
    // Nothing tells when a recording starts or ends.
    clearInterval(this.timer);
    this.timer = setInterval(() => this.follow(), CHECK_MS);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.timer);
  }

  render(): Element {
    this.entries.clear();
    return <div></div>;
  }

  afterRender(): void {
    this.follow();
  }

  private follow(): void {
    const running = runningRecordings();
    for (const [layerId, entry] of this.entries) {
      if (!running.some((recording) => recording.layerId === layerId)) {
        entry.remove();
        this.entries.delete(layerId);
      }
    }
    for (const recording of running) {
      let entry = this.entries.get(recording.layerId);
      if (!entry) {
        entry = this.createEntry(recording);
        this.entries.set(recording.layerId, entry);
        this.firstElementChild!.appendChild(entry);
      }
      this.update(entry, recording, running.length > 1);
    }
  }

  private createEntry({ layerId, layerName }: RunningRecording): HTMLElement {
    return (
      <div class="running-recording" title={`Recording ${layerName}`}>
        <span class="dot"></span>
        <span class="running-time"></span>
        <button
          type="button"
          title={`Stop recording ${layerName}`}
          aria-label={`Stop recording ${layerName}`}
          onclick={() => {
            stopRecording(layerId);
            this.follow();
          }}
        >
          Stop
        </button>
        <span class="layer-name">{layerName}</span>
      </div>
    ) as HTMLElement;
  }

  private update(
    entry: HTMLElement,
    { status, seconds }: RunningRecording,
    isOneOfSeveral: boolean,
  ): void {
    entry.dataset.status = status;
    entry.querySelector(".running-time")!.textContent =
      status === "recording" ? formatSeconds(seconds) : status;
    entry.querySelector("button")!.disabled = status === "saving";
    entry
      .querySelector(".layer-name")!
      .classList.toggle("hidden", !isOneOfSeveral);
  }
}

export function RunningRecordingsComponent(): Element {
  return new RunningRecordings();
}

customElements.define("running-recordings", RunningRecordings);
