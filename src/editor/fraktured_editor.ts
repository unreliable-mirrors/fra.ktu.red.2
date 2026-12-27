import {
  DataStore,
  SceneState,
  RedViewerComponent,
  DisplayLayerState,
} from "fra.ktu.red-component";
import { EditorUIComponent } from "./ui/editor_ui";
import { executeCommand } from "../ktu/helpers/commands_manager";
import { NewStateCommand } from "./commands/new_state_command";
import { EventDispatcher } from "fra.ktu.red-component";
import { AddLayerCommand } from "./commands/layers/add_layer_command";
import { LoadFileCommand } from "./commands/load_file_command";
import { ActivateThingCommand } from "./commands/activate_thing_command";
import { SetLayerFieldCommand } from "./commands/layers/set_layer_field_command";
import { startAutosave } from "./helpers/autosave";
import { startPreview } from "./helpers/trails";
import { keyboardShortcuts } from "../ktu/helpers/keyboard_shortcuts";

export class FrakturedEditor {
  canvasContainer: HTMLElement;
  uiContainer: HTMLElement;
  private draggingLayerId: number | null = null;
  private lastDragX: number | null = null;
  private lastDragY: number | null = null;
  public constructor(canvasContainer: HTMLElement, uiContainer: HTMLElement) {
    console.log("Initializing FrakturedEditor");
    this.canvasContainer = canvasContainer;
    this.uiContainer = uiContainer;

    // A replaced scene is announced part by part, in the order in which somebody first listened to
    // them. The lists come first: when the size changes everything is drawn again, which fails for
    // what is only in the old scene.
    for (const list of ["layers", "shaders", "modulators"]) {
      EventDispatcher.getInstance().addEventListener(
        "editorScene." + list,
        "update",
        () => {},
      );
    }

    executeCommand(new NewStateCommand());
    void startAutosave();

    const state = DataStore.getInstance().getStore("editorScene") as SceneState;
    this.canvasContainer.style.width = state.width + "px";
    this.canvasContainer.style.height = state.height + "px";

    startPreview();
    this.canvasContainer.appendChild(
      RedViewerComponent({
        sceneState: "editorScene",
        resizeTo: canvasContainer,
      }),
    );
    this.uiContainer.appendChild(EditorUIComponent({}));

    EventDispatcher.getInstance().addEventListener(
      "editorScene.width",
      "update",
      () => {
        const state = DataStore.getInstance().getStore(
          "editorScene",
        ) as SceneState;
        this.canvasContainer.style.width = state.width + "px";
        const application = DataStore.getInstance().getStore("application");
        application.resize();
        DataStore.getInstance().touchIds("editorScene");
      },
    );

    EventDispatcher.getInstance().addEventListener(
      "editorScene.height",
      "update",
      () => {
        const state = DataStore.getInstance().getStore(
          "editorScene",
        ) as SceneState;
        this.canvasContainer.style.height = state.height + "px";
        const application = DataStore.getInstance().getStore("application");
        application.resize();
        DataStore.getInstance().touchIds("editorScene");
      },
    );

    EventDispatcher.getInstance().addEventListener(
      "editorScene",
      "layerClick",
      (payload: { layerId?: number | string; x?: number; y?: number }) => {
        console.log("[drag] layerClick payload", payload);
        const layerId = Number(payload?.layerId);
        if (!Number.isFinite(layerId)) {
          console.log(
            "[drag] ignored click: invalid layerId",
            payload?.layerId,
          );
          return;
        }
        this.draggingLayerId = layerId;
        this.lastDragX = Number.isFinite(payload?.x as number)
          ? Number(payload?.x)
          : null;
        this.lastDragY = Number.isFinite(payload?.y as number)
          ? Number(payload?.y)
          : null;
        console.log("[drag] start", {
          layerId: this.draggingLayerId,
          lastDragX: this.lastDragX,
          lastDragY: this.lastDragY,
        });
        executeCommand(new ActivateThingCommand(layerId));
      },
    );

    EventDispatcher.getInstance().addEventListener(
      "editorScene",
      "layerClickRelease",
      () => {
        console.log("[drag] release", {
          layerId: this.draggingLayerId,
          lastDragX: this.lastDragX,
          lastDragY: this.lastDragY,
        });
        this.draggingLayerId = null;
        this.lastDragX = null;
        this.lastDragY = null;
      },
    );

    EventDispatcher.getInstance().addEventListener(
      "editorScene",
      "mouseMove",
      (payload: { layerId?: number | string; x?: number; y?: number }) => {
        if (this.draggingLayerId === null) {
          return;
        }

        console.log("[drag] mouseMove while dragging", {
          layerId: this.draggingLayerId,
          payload,
        });

        const sceneState = DataStore.getInstance().getStore(
          "editorScene",
        ) as SceneState;
        if (!sceneState?.width || !sceneState?.height) {
          console.log("[drag] aborted: invalid scene dimensions", {
            width: sceneState?.width,
            height: sceneState?.height,
          });
          return;
        }

        const layers = DataStore.getInstance().getStore(
          "editorScene.layers",
        ) as DisplayLayerState[];
        const layer = layers.find(
          (item) => item.id === this.draggingLayerId,
        ) as (DisplayLayerState & { panX?: number; panY?: number }) | undefined;
        if (
          !layer ||
          typeof layer.panX !== "number" ||
          typeof layer.panY !== "number"
        ) {
          console.log("[drag] aborted: layer missing or no pan fields", {
            draggingLayerId: this.draggingLayerId,
            foundLayer: !!layer,
            panX: layer ? (layer as any).panX : undefined,
            panY: layer ? (layer as any).panY : undefined,
          });
          return;
        }

        if (this.lastDragX === null || this.lastDragY === null) {
          const initialX = Number(payload?.x);
          const initialY = Number(payload?.y);
          if (!Number.isFinite(initialX) || !Number.isFinite(initialY)) {
            console.log(
              "[drag] aborted: invalid initial mouseMove payload",
              payload,
            );
            return;
          }

          console.log("[drag] priming initial mouse position", {
            x: initialX,
            y: initialY,
          });
          this.lastDragX = initialX;
          this.lastDragY = initialY;
          return;
        }

        const currentX = Number(payload?.x);
        const currentY = Number(payload?.y);
        if (!Number.isFinite(currentX) || !Number.isFinite(currentY)) {
          console.log("[drag] aborted: invalid mouseMove payload", payload);
          return;
        }

        const deltaX = currentX - this.lastDragX;
        const deltaY = currentY - this.lastDragY;
        if (deltaX === 0 && deltaY === 0) {
          console.log("[drag] no movement delta");
          return;
        }

        this.lastDragX = currentX;
        this.lastDragY = currentY;

        const nextPanX = layer.panX + deltaX / sceneState.width;
        const nextPanY = layer.panY + deltaY / sceneState.height;

        console.log("[drag] applying pan", {
          layerId: layer.id,
          deltaX,
          deltaY,
          previousPanX: layer.panX,
          previousPanY: layer.panY,
          nextPanX,
          nextPanY,
        });

        executeCommand(new SetLayerFieldCommand(layer.id, "panX", nextPanX));
        executeCommand(new SetLayerFieldCommand(layer.id, "panY", nextPanY));
        DataStore.getInstance().touch("editorScene.layers.!" + layer.id);
      },
    );

    const nudgeActiveDisplayLayer = (deltaX: number, deltaY: number) => {
      const activeThingId = DataStore.getInstance().getStore("activeThingId");
      const activeId = Number(activeThingId);
      if (!Number.isFinite(activeId)) {
        return;
      }

      const layers = DataStore.getInstance().getStore(
        "editorScene.layers",
      ) as DisplayLayerState[];
      const layer = layers.find((item) => item.id === activeId) as
        | (DisplayLayerState & { panX?: number; panY?: number })
        | undefined;
      if (
        !layer ||
        typeof layer.panX !== "number" ||
        typeof layer.panY !== "number"
      ) {
        return;
      }

      if (deltaX) {
        executeCommand(
          new SetLayerFieldCommand(layer.id, "panX", layer.panX + deltaX),
        );
      }
      if (deltaY) {
        executeCommand(
          new SetLayerFieldCommand(layer.id, "panY", layer.panY + deltaY),
        );
      }
      DataStore.getInstance().touch("editorScene.layers.!" + layer.id);
    };

    keyboardShortcuts.register({
      key: "ArrowLeft",
      action: () => nudgeActiveDisplayLayer(-0.01, 0),
      description: "Nudge Active Layer Left",
    });
    keyboardShortcuts.register({
      key: "ArrowRight",
      action: () => nudgeActiveDisplayLayer(0.01, 0),
      description: "Nudge Active Layer Right",
    });
    keyboardShortcuts.register({
      key: "ArrowUp",
      action: () => nudgeActiveDisplayLayer(0, -0.01),
      description: "Nudge Active Layer Up",
    });
    keyboardShortcuts.register({
      key: "ArrowDown",
      action: () => nudgeActiveDisplayLayer(0, 0.01),
      description: "Nudge Active Layer Down",
    });

    keyboardShortcuts.register({
      key: "ArrowLeft",
      shift: true,
      action: () => nudgeActiveDisplayLayer(-0.1, 0),
      description: "Fast Nudge Active Layer Left",
    });
    keyboardShortcuts.register({
      key: "ArrowRight",
      shift: true,
      action: () => nudgeActiveDisplayLayer(0.1, 0),
      description: "Fast Nudge Active Layer Right",
    });
    keyboardShortcuts.register({
      key: "ArrowUp",
      shift: true,
      action: () => nudgeActiveDisplayLayer(0, -0.1),
      description: "Fast Nudge Active Layer Up",
    });
    keyboardShortcuts.register({
      key: "ArrowDown",
      shift: true,
      action: () => nudgeActiveDisplayLayer(0, 0.1),
      description: "Fast Nudge Active Layer Down",
    });

    document.addEventListener("paste", async (e: ClipboardEvent) => {
      if (e.clipboardData) {
        for (const file of e.clipboardData.files) {
          if (
            file.type.indexOf("image/") === 0 ||
            file.type.indexOf("video/") === 0
          ) {
            const fr: FileReader = new FileReader();
            fr.onload = (e) => {
              const payload: string = e.target!.result as string;
              console.log("PASTE", payload);
              executeCommand(new AddLayerCommand("video"));
              const layers = DataStore.getInstance().getStore(
                "editorScene.layers",
              ) as DisplayLayerState[];
              const state = layers[layers.length - 1];
              executeCommand(
                new LoadFileCommand("editorScene", state.id, payload),
              );
            };
            if (file.size < 104857600) {
              fr.readAsDataURL(file);
            } else {
              //TODO: Implement an alert system for this
              console.log("ERROR - No files larger than 100mb");
            }
          }
        }
      }
    });
  }
}
