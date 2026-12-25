import jsx from "texsaur";
import { KTUComponent } from "fra.ktu.red-component";
import { LayersPanelComponent } from "./panels/layers_panel";
import { ShadersPanelComponent } from "./panels/shaders_panel";
import { FilePanelComponent } from "./panels/file_panel";
import { FileInfoPanelComponent } from "./panels/file_info_panel";
import { SignalsPanelComponent } from "./panels/signals_panel";
import { ModulatorsPanelComponent } from "./panels/modulators_panel";
import { ExportOverlayComponent } from "./panels/components/export/export_overlay";
import { HistoryPanelComponent } from "./panels/history_panel";
import { ShortcutsOverlayComponent } from "./panels/components/shortcuts_overlay";
import { keyboardShortcuts } from "../../ktu/helpers/keyboard_shortcuts";

class EditorUI extends KTUComponent {
  constructor(props: { binding?: string }) {
    super(props);

    keyboardShortcuts.register({
      key: "Tab",
      ctrl: true,
      action: () => this.toggleHide(),
      description: "Show/Hide UI",
    });
  }

  render(): Element {
    return (
      <div class="editor-ui">
        <div class="panel-container left-ui">
          <FilePanelComponent />
          <FileInfoPanelComponent binding="editorScene" />
          <SignalsPanelComponent binding="instances.editorScene.modulators,editorScene.signals" />
          <HistoryPanelComponent binding="commandsQueue,redoQueue,autosave" />
        </div>
        <div class="panel-container right-ui">
          <LayersPanelComponent binding="editorScene.layers" />
          <ShadersPanelComponent binding="editorScene.shaders" />
          {/* The scene's, so that its items change with it, and the running ones, whose values they show. */}
          <ModulatorsPanelComponent binding="editorScene.modulators,instances.editorScene.modulators" />
        </div>
        <ExportOverlayComponent binding="instances.editorScene.exporting" />
        <ShortcutsOverlayComponent />
      </div>
    );
  }

  toggleHide() {
    document.querySelector(".editor-ui")?.classList.toggle("hidden");
  }
}

export function EditorUIComponent(props: { binding?: string }): Element {
  return new EditorUI(props);
}

customElements.define("editor-ui", EditorUI);
