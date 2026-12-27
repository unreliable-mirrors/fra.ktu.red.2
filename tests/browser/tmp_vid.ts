import { mkdirSync, readFileSync, writeFileSync } from "fs"; import { Editor, FIXTURES, start, stop } from "./tmp_harness";
await start(); mkdirSync("vids", { recursive: true });
const one = async (n: number) => {
  const e = await Editor.open(); const s: any = JSON.parse(readFileSync(FIXTURES + "/picture.red", "utf8"));
  const url = await e.page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 40; const x = c.getContext("2d")!; x.fillStyle = "rgba(255,255,255,0.05)"; x.fillRect(0, 0, 40, 40); return c.toDataURL(); });
  Object.assign(s, { layers: [{ ...s.layers[1], scale: 0.5, imageHash: "plain" }], assets: { plain: url }, duration: 1.1 });
  await e.openFile(JSON.stringify(s)); await e.picturesDrawn(s); await e.frames();
  for (let i = 0; i < 2; i++) {
    const d = (e as any).download; let r: any;
    (e as any).download = async (f: any) => (r = await d.call(e, f));
    const [a, b, c] = await e.exportVideo(0, 60, 0); (e as any).download = d;
    writeFileSync(`vids/v${n}_${i}_${r.name}`, r.content); console.log(`v${n}_${i}`, r.name, r.content.length, "start", a!.at(48, 64)[0], "end", b!.at(48, 64)[0], "start again", c!.at(48, 64)[0], e.errors.length);
  }
  await e.close();
};
for (let k = 0; k < 6; k++) await Promise.all([0, 1, 2, 3].map((i) => one(k * 4 + i))); await stop();
