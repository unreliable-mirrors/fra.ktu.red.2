import jsx from "texsaur";
import { KTUComponent, SceneState } from "fra.ktu.red-component";
import {
  canRedo,
  canUndo,
  redoCommand,
  undoCommand,
  executeCommand,
} from "../../../ktu/helpers/commands_manager";
import { HistoryItemComponent } from "./components/history_item";
import { keyboardShortcuts } from "../../../ktu/helpers/keyboard_shortcuts";
import { NewStateCommand } from "../../commands/new_state_command";

type RestorableSession = {
  sceneState: SceneState;
  dataAt: number | null;
};

class HistoryPanel extends KTUComponent {
  constructor(props: { binding?: string }) {
    super(props);

    keyboardShortcuts.register({
      key: "z",
      ctrl: true,
      action: () => this.undo(),
      description: "Undo",
    });

    keyboardShortcuts.register({
      key: "y",
      ctrl: true,
      action: () => this.redo(),
      description: "Redo",
    });

    keyboardShortcuts.register({
      key: "h",
      action: () => this.onClick(),
      description: "Show/Hide History Panel",
    });
  }

  render(): Element {
    const restorableSession = this.getRestorableSession();
    const restoreSessionDate = this.formatSessionDate(
      restorableSession?.dataAt ?? null,
    );

    return (
      <div class="panel left" id="history-panel">
        <h3 onclick={() => this.onClick()}>History (H)</h3>
        <div class="history-controls">
          <button
            class={canUndo() ? "enabled" : "disabled"}
            onclick={() => this.undo()}
          >
            Undo
          </button>
          <button
            class={canRedo() ? "enabled" : "disabled"}
            onclick={() => this.redo()}
          >
            Redo
          </button>
        </div>
        <div class="history-list">
          {[...this.bindingData["redoQueue"]].map(
            (_command: any, index: number) => (
              <HistoryItemComponent
                binding={`redoQueue.#${index}`}
                type="redo"
              />
            ),
          )}
          {[...this.bindingData["commandsQueue"]]
            .map((_command: any, index: number) => (
              <HistoryItemComponent
                binding={`commandsQueue.#${index}`}
                type="undo"
              />
            ))
            .reverse()}
        </div>
        {restorableSession ? (
          <div class="restore-session-row">
            <button class="button" onclick={() => this.handleRestoreClick()}>
              Restore Session
            </button>
            <span class="restore-session-date">{restoreSessionDate}</span>
          </div>
        ) : null}
        <div class="confirm-modal-overlay hidden">
          <div
            class="confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restore-session-modal-title"
          >
            <h3 id="restore-session-modal-title">Restore Session</h3>
            <p>
              Restoring a session will discard any unsaved changes in the
              current scene.
            </p>
            <div class="confirm-modal-actions">
              <button onclick={() => this.hideConfirmModal()}>Cancel</button>
              <button onclick={() => this.confirmRestoreSession()}>
                Continue
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  defaultBinding(): Record<string, any> {
    return {
      commandsQueue: [],
      redoQueue: [],
    };
  }

  onClick() {
    document.getElementById("history-panel")?.classList.toggle("collapsed");
  }

  undo() {
    if (canUndo()) {
      undoCommand();
    }
  }

  redo() {
    if (canRedo()) {
      redoCommand();
    }
  }

  handleRestoreClick() {
    if (!this.hasHistoryEntries()) {
      this.restoreSession();
      return;
    }

    this.showConfirmModal();
  }

  hasHistoryEntries(): boolean {
    return canUndo() || canRedo();
  }

  showConfirmModal() {
    this.querySelector(".confirm-modal-overlay")?.classList.remove("hidden");
  }

  hideConfirmModal() {
    this.querySelector(".confirm-modal-overlay")?.classList.add("hidden");
  }

  confirmRestoreSession() {
    this.hideConfirmModal();
    this.restoreSession();
  }

  restoreSession() {
    const restorableSession = this.getRestorableSession();
    if (!restorableSession) {
      return;
    }
    executeCommand(new NewStateCommand(restorableSession.sceneState));
  }

  getRestorableSession(): RestorableSession | null {
    const rawSessionState = window.localStorage.getItem("lastSessionState");
    if (rawSessionState === null) {
      return null;
    }

    const parsedSession = this.parseJson(rawSessionState);
    if (parsedSession === null) {
      return null;
    }

    const normalizedSession =
      typeof parsedSession === "string"
        ? this.parseJson(parsedSession)
        : parsedSession;
    if (
      normalizedSession === null ||
      typeof normalizedSession !== "object" ||
      Array.isArray(normalizedSession)
    ) {
      return null;
    }

    const maybeContainer = normalizedSession as Record<string, any>;
    const sceneState =
      maybeContainer.data && typeof maybeContainer.data === "object"
        ? maybeContainer.data
        : maybeContainer;

    if (!sceneState || Array.isArray(sceneState)) {
      return null;
    }

    const dataAt =
      typeof maybeContainer.dataAt === "number" ? maybeContainer.dataAt : null;

    return {
      sceneState,
      dataAt,
    };
  }

  formatSessionDate(timestamp: number | null): string {
    if (timestamp === null) {
      return "Session date unavailable";
    }

    return new Date(timestamp).toLocaleString();
  }

  parseJson(payload: string): any | null {
    try {
      return JSON.parse(payload);
    } catch (_error) {
      return null;
    }
  }
}

export function HistoryPanelComponent(props: { binding?: string }): Element {
  return new HistoryPanel(props);
}
customElements.define("history-panel", HistoryPanel);
