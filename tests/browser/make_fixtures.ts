// Writes the fixtures that are missing, by using the built editor as a person would:
//   bun run build && bun tests/browser/make_fixtures.ts
// A fixture stands for a file that people have on their disk, so an existing one is never written again.
import { existsSync, writeFileSync } from "fs";
import { AVAILABLE_MODULATORS, AVAILABLE_SHADERS } from "fra.ktu.red-component/dist/helpers/layers.js";
import { Editor, FIXTURES, start, stop, type Scene } from "./harness";

const missing = (name: string) => !existsSync(`${FIXTURES}/${name}.red`);

/** A small scene with a picture that has a gradient and strong colours. */
async function withPicture(name: string): Promise<Editor> {
  const editor = await Editor.open();
  await editor.setInfo("Name", name);
  await editor.setInfo("Width", 96);
  await editor.setInfo("Height", 128);
  await editor.pastePicture(48, 64);
  return editor;
}

async function keep(editor: Editor, name: string, change?: (scene: Scene) => unknown) {
  const { text, scene } = await editor.save();
  change?.(scene);
  writeFileSync(`${FIXTURES}/${name}.red`, change ? JSON.stringify(scene) : text);
  console.log(name, editor.errors);
  await editor.close();
}

await start();
try {

  if (missing("picture")) await keep(await withPicture("picture"), "picture");

  // Each shader once on the picture and once on the whole scene.
  for (const shader of AVAILABLE_SHADERS) {
    const name = `shader_${shader}`;
    if (!missing(name)) continue;
    const editor = await withPicture(name);
    // The field for the other layer, of those that read one.
    const other = { mask_to: "baseLayerId", mask_from: "maskLayerId", rgblend: "blendLayerId", datamosh: "movementLayerId" }[shader as string];
    if (other) await editor.pastePicture(40, 30);
    await editor.click(shader, "layers-panel");
    if (other) await editor.choose("layers-panel", other, "video_1");
    await editor.click(shader, "shaders-panel");
    if (other) await editor.choose("shaders-panel", other, "video_1");
    await keep(editor, name);
  }

  // Each modulator moves the picture's panX.
  for (const modulator of AVAILABLE_MODULATORS) {
    const name = `modulator_${modulator}`;
    if (!missing(name)) continue;
    const editor = await withPicture(name);
    await editor.click(modulator, "modulators-panel");
    await editor.page.click("layer-item .title");
    await editor.choose("layers-panel", "panX", `modulator.${modulator}_2`);
    await keep(editor, name);
  }


  // Several layers, two pictures, a mask, signals and a modulator.
  if (missing("everything")) {
    const editor = await withPicture("everything");
    await editor.pastePicture(40, 30);
    await editor.click("mask_from", "layers-panel");
    await editor.choose("layers-panel", "maskLayerId", "video_1");
    await editor.click("lfo", "modulators-panel");
    await editor.page.focus(".signal-input");
    await editor.page.keyboard.type("beat");
    await editor.page.keyboard.press("Enter");
    await editor.click("hlines", "shaders-panel");
    await editor.choose("shaders-panel", "thickness", "signal.beat");
    await editor.page.click("layer-item .title");
    await editor.choose("layers-panel", "panX", "modulator.lfo_4");
    await keep(editor, "everything");
  }

  // As files were before 9 August 2026: no bounding box, filling of the canvas or rotation.
  const before = (scene: Scene) => {
    for (const layer of scene.layers) for (const field of ["boundingBox", "fillCanvas", "rotation"]) delete layer[field];
  };
  if (missing("old_picture")) await keep(await withPicture("old_picture"), "old_picture", before);

  // Posterize had no threshold until 13 August 2026.
  if (missing("old_posterize")) {
    const editor = await withPicture("old_posterize");
    await editor.click("posterize", "layers-panel");
    await keep(editor, "old_posterize", (scene) => delete scene.layers[1].shaders[0].threshold);
  }
  // Bichromatic Split had neither steps nor flat colours until 27 December 2026. Its fixture from then is the old file.
  // Luma Key first had one threshold instead of two.
  if (missing("old_luma_key")) {
    const editor = await withPicture("old_luma_key");
    await editor.click("luma_key", "layers-panel");
    await keep(editor, "old_luma_key", (scene) => {
      before(scene);
      const shader = scene.layers[1].shaders[0];
      delete shader.lowThreshold;
      delete shader.topThreshold;
      shader.threshold = 0.5;
    });
  }
} finally {
  await stop();
}
