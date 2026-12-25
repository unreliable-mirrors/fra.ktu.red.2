import jsx from "texsaur";
import { KTUComponent } from "fra.ktu.red-component";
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
import {
  type AutosaveStatus,
  loadRestorableSession,
  scheduleAutosave,
} from "../../helpers/autosave";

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
    const { restorable: restorableSession, failed } = this.bindingData[
      "autosave"
    ] as AutosaveStatus;
    const restoreSessionDate = this.formatSessionDate(
      restorableSession?.savedAt ?? null,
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
        {failed ? (
          <div class="autosave-failed">
            Your work isn't being autosaved. Use Save File to keep it.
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
      autosave: { restorable: null, failed: false },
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

  async restoreSession() {
    const scene = await loadRestorableSession();
    if (scene) {
      executeCommand(new NewStateCommand(scene));
      // Before any edit: what is offered now is the scene that it replaced.
      scheduleAutosave();
    }
  }

  formatSessionDate(timestamp: number | null): string {
    if (timestamp === null) {
      return "Session date unavailable";
    }

    return new Date(timestamp).toLocaleString();
  }
}

export function HistoryPanelComponent(props: { binding?: string }): Element {
  return new HistoryPanel(props);
}
customElements.define("history-panel", HistoryPanel);
