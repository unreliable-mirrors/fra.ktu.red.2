import { resetScene, store } from "./scene";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EventDispatcher } from "fra.ktu.red-component";
import { executeCommand } from "../../src/ktu/helpers/commands_manager";
import { ActivateThingCommand } from "../../src/editor/commands/activate_thing_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { EditorUIComponent } from "../../src/editor/ui/editor_ui";

/**
 * The parts of a replaced scene are announced in the order in which somebody first listened to
 * them. The editor draws every item again when the width changes: here that comes first, while
 * the lists still show the old scene.
 */
describe("a new scene while the panels show the old one", () => {
  const drawItems = () => store.touchIds("editorScene");
  let ui: Element;

  beforeEach(() => {
    resetScene();
    EventDispatcher.getInstance().addEventListener("editorScene.width", "update", drawItems);
    ui = EditorUIComponent({});
    document.body.appendChild(ui);
  });
  afterEach(() => {
    ui.remove();
    EventDispatcher.getInstance().removeEventListener("editorScene.width", "update", drawItems);
  });

  const titles = () =>
    [...ui.querySelectorAll("layer-item, shader-item, modulator-item")].map(
      (item) => item.querySelector(".title")?.textContent,
    );

  for (const [thing, id] of Object.entries({ layer: 2, "layer's shader": 22, "scene's shader": 12, modulator: 32 })) {
    test(`with a ${thing} selected`, () => {
      executeCommand(new ActivateThingCommand(id));
      expect(ui.querySelectorAll(".active .settings generic-input").length).toBeGreaterThan(0);
      const keys = EventDispatcher.getInstance().listenerKeys();
      expect(keys.indexOf("editorScene.width")).toBeLessThan(keys.indexOf("editorScene.layers"));

      executeCommand(new NewStateCommand());
      expect(titles()).toEqual([expect.stringMatching(/^background_\d+$/)]);
      // Nothing of the old scene is still waiting for changes.
      expect(EventDispatcher.getInstance().listenerKeys().filter((key) => key.includes(".!"))).toHaveLength(2);
    });
  }
});
