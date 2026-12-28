import jsx from "texsaur";
import {
  DataStore,
  EventDispatcher,
  KTUComponent,
} from "fra.ktu.red-component";
import { SceneState } from "fra.ktu.red-component";
import { PlaybackControlsComponent } from "./components/playback_controls";
import { RunningRecordingsComponent } from "./components/running_recordings";
import { executeCommand } from "../../../ktu/helpers/commands_manager";
import { ResizeCanvasCommand } from "../../commands/resize_canvas_command";
import { SetSceneFieldCommand } from "../../commands/set_scene_field_command";
import { getTrailFade } from "../../helpers/trail_fade";
import { clearTrails } from "../../helpers/trails";
import { keyboardShortcuts } from "../../../ktu/helpers/keyboard_shortcuts";

const FIELDS = ["name", "width", "height", "duration"] as const;

class FileInfoPanel extends KTUComponent {
  constructor(props: { binding?: string }) {
    super(props);

    keyboardShortcuts.register({
      key: "i",
      action: () => this.onClick(),
      description: "Show/Hide File Info Panel",
    });
  }

  connectedCallback() {
    super.connectedCallback();
    EventDispatcher.getInstance().addEventListener(
      "commandsQueue",
      "update",
      this.showFields,
    );
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    EventDispatcher.getInstance().removeEventListener(
      "commandsQueue",
      "update",
      this.showFields,
    );
  }

  /** After an undo or redo. Rendering again would take the focus away from who is typing. */
  showFields = () => {
    const scene: SceneState = DataStore.getInstance().getStore("editorScene");
    for (const field of FIELDS) {
      const input = this.querySelector<HTMLInputElement>(
        `input[name="${field}"]`,
      );
      if (input && input !== document.activeElement) {
        input.value = String(scene[field]);
      }
    }
    const trailFade = this.querySelector<HTMLInputElement>(
      'input[name="trailFade"]',
    );
    if (trailFade && trailFade !== document.activeElement) {
      trailFade.value = String(getTrailFade());
    }
  };

  render(): Element {
    return (
      <div class="panel left" id="file-info-panel">
        <h3 onclick={() => this.onClick()}>File Info (I)</h3>
        <div>
          <span>Name: </span>
          <input
            type="text"
            name="name"
            value={(this.bindingData["editorScene"] as SceneState).name}
            oninput={(e) => {
              this.onNameChange((e.target as HTMLInputElement).value);
            }}
          ></input>
        </div>
        <div>
          <span>Width: </span>
          <input
            type="text"
            name="width"
            value={(this.bindingData["editorScene"] as SceneState).width}
            oninput={(e) => {
              this.onWidthChange((e.target as HTMLInputElement).value);
            }}
          ></input>
        </div>
        <div>
          <span>Height: </span>
          <input
            type="text"
            name="height"
            value={(this.bindingData["editorScene"] as SceneState).height}
            oninput={(e) => {
              this.onHeightChange((e.target as HTMLInputElement).value);
            }}
          ></input>
        </div>
        <div>
          <span>Duration: </span>
          <input
            type="number"
            name="duration"
            min="0.1"
            step="0.1"
            value={(this.bindingData["editorScene"] as SceneState).duration}
            oninput={(e) => {
              this.onDurationChange((e.target as HTMLInputElement).value);
            }}
          ></input>
        </div>
        <h3>Playback</h3>
        <PlaybackControlsComponent binding="instances.editorScene.playing" />
        {/* Not in the controls, which are drawn again at each play and pause. */}
        <RunningRecordingsComponent />
        <button id="clear-trails" onclick={() => clearTrails()}>
          Clear trails
        </button>
        <div>
          <span>Trail fade: </span>
          <input
            type="number"
            name="trailFade"
            min="0"
            max="1"
            step="0.01"
            value={getTrailFade()}
            oninput={(e) => {
              this.onTrailFadeChange((e.target as HTMLInputElement).value);
            }}
            onblur={(e) => {
              // What was typed can be empty, or more than there is.
              (e.target as HTMLInputElement).value = String(getTrailFade());
            }}
          ></input>
        </div>
      </div>
    );
  }

  onClick() {
    document.getElementById("file-info-panel")?.classList.toggle("collapsed");
  }

  onNameChange(value: string) {
    executeCommand(new SetSceneFieldCommand("name", value));
  }

  // An empty field, on the way to another number, changes nothing.
  onWidthChange(value: string) {
    const width = parseInt(value);
    if (Number.isNaN(width)) {
      return;
    }
    executeCommand(
      new ResizeCanvasCommand(
        width,
        DataStore.getInstance().getStore("editorScene.height"),
      ),
    );
  }

  onHeightChange(value: string) {
    const height = parseInt(value);
    if (Number.isNaN(height)) {
      return;
    }
    executeCommand(
      new ResizeCanvasCommand(
        DataStore.getInstance().getStore("editorScene.width"),
        height,
      ),
    );
  }

  onDurationChange(value: string) {
    const duration = parseFloat(value);
    if (Number.isNaN(duration)) {
      return;
    }
    executeCommand(new SetSceneFieldCommand("duration", duration));
  }

  onTrailFadeChange(value: string) {
    const fade = parseFloat(value);
    if (Number.isNaN(fade)) {
      return;
    }
    executeCommand(
      new SetSceneFieldCommand("trailFade", Math.min(Math.max(fade, 0), 1)),
    );
  }
}

export function FileInfoPanelComponent(props: { binding?: string }): Element {
  return new FileInfoPanel(props);
}
customElements.define("file-info-panel", FileInfoPanel);
