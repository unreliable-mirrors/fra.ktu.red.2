// Preloaded by `bun run test`: the library defines custom elements and pixi.js looks for a
// document as soon as they are loaded, so there has to be one before any test file.
import "fake-indexeddb/auto"; // The autosave's database: happy-dom has none.
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { mock } from "bun:test";

GlobalRegistrator.register();

// The commands and the history log every step.
console.log = () => {};

// Exporting needs a real canvas; here it only matters that the commands ask for it.
mock.module("../../src/editor/helpers/export_manager", () => ({
  exportFrame: mock(async () => {}),
  exportSequence: mock(async () => {}),
}));
