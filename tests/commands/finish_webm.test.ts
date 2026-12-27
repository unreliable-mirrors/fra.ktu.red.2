import { describe, expect, test } from "bun:test";
import { finishWebm } from "../../src/editor/helpers/finish_webm";

const UNKNOWN = "01ffffffffffffff";
const hex = (value: number, bytes: number) => value.toString(16).padStart(bytes * 2, "0");
/** A part by its name in the WebM format, with a size of 2 bytes. */
const part = (name: string, content: string, size = hex(0x4000 + content.length / 2, 2)) => name + size + content;
const block = (time: number, isKey = false, content = "abcdef") => part("a3", "81" + hex(time, 2) + (isKey ? "80" : "00") + content);
const cluster = (time: number, blocks: string, size?: string) => part("1f43b675", part("e7", hex(time, 4)) + blocks, size);
const HEADER = part("1a45dfa3", part("4282", "7765626d"));
const SCALE = part("2ad7b1", "0f4240");
const APP = part("5741", "4368726f6d65");
const TRACKS = part("1654ae6b", part("ae", part("d7", "01")));
/** As browsers write it while they record. */
const live = (clusters: string, info = SCALE + APP) =>
  HEADER + part("18538067", part("1549a966", info) + TRACKS + clusters, UNKNOWN);

const file = (text: string, type = "video/webm") => new Blob([Buffer.from(text, "hex")], { type });
const finish = async (text: string) => {
  const finished = await finishWebm(file(text));
  return finished && Buffer.from(await finished.arrayBuffer()).toString("hex");
};
/** The content of the first part with this name, as finishWebm writes it. */
const contentOf = (text: string, name: string, from = 0) => {
  const at = text.indexOf(name + "01", from) + name.length;
  const size = parseInt(text.slice(at + 2, at + 16), 16);
  return text.slice(at + 16, at + 16 + size * 2);
};
const duration = (text: string) => Buffer.from(contentOf(text, "4489"), "hex").readDoubleBE();

describe("completing a recording of a camera (#14)", () => {
  // The numbers in the pictures look like the beginning of a cluster.
  const CLUSTERS = [
    cluster(0, block(0, true) + block(50, false, "1f43b675") + block(100), UNKNOWN),
    cluster(150, block(0, true) + block(50), UNKNOWN),
    cluster(250, block(0) + block(50), UNKNOWN),
  ];

  test("it gets its duration, with the last picture", async () => {
    const finished = (await finish(live(CLUSTERS.join(""))))!;
    expect(duration(finished)).toBe(350);
    // The segment goes until the end, as it says.
    expect(contentOf(finished, "18538067")).toHaveLength(finished.length - finished.indexOf("18538067") - 24);
  });

  test("it gets an index of the pictures that playing can start at", async () => {
    const finished = (await finish(live(CLUSTERS.join(""))))!;
    const segment = contentOf(finished, "18538067");
    const index = contentOf(segment, "1c53bb6b");
    const points = index.split("bb01").slice(1).map((point) => "01" + point);
    expect(points).toHaveLength(2);
    points.forEach((point, i) => {
      expect(parseInt(contentOf(point, "b3"), 16)).toBe([0, 150][i]!);
      const place = parseInt(contentOf(point, "f1"), 16) * 2;
      expect(segment.slice(place, place + 8)).toBe("1f43b675");
      expect(contentOf(segment, "1f43b675", place)).toStartWith(part("e7", hex([0, 150][i]!, 4)));
    });
  });

  test("the pictures and what is known about them stay as they are", async () => {
    const finished = (await finish(live(CLUSTERS.join(""))))!;
    expect(finished).toStartWith(HEADER);
    for (const kept of [SCALE, APP, TRACKS, ...CLUSTERS.map((text) => text.slice(8 + 16))]) expect(finished).toContain(kept);
    expect((await finishWebm(file(live(CLUSTERS[0]!))))!.type).toBe("video/webm");
  });

  test("clusters that say how long they are, blocks in groups, and no scale", async () => {
    const group = (time: number, more = "") => part("a0", part("a1", "81" + hex(time, 2) + "00ab") + more);
    const finished = (await finish(live(cluster(0, group(0) + group(40, part("fb", "d8"))) + part("ec", "0000"), "")))!;
    expect(duration(finished)).toBe(80);
    expect(parseInt(contentOf(finished, "2ad7b1"), 16)).toBe(1_000_000);
    expect(finished.split("bb01")).toHaveLength(2);
  });

  test("one that is cut off keeps what is there", async () => {
    const text = live(CLUSTERS.join(""));
    expect(duration((await finish(text.slice(0, -10)))!)).toBeWithin(300, 351);
  });

  test("a complete one stays as it is, and so does another kind of file", async () => {
    const complete = file((await finish(live(CLUSTERS.join(""))))!);
    expect(await finishWebm(complete)).toBe(complete);
    const other = file("0000002466747970", "video/mp4");
    expect(await finishWebm(other)).toBe(other);
  });

  test("without a picture there is none", async () => {
    expect(await finish("")).toBeUndefined();
    expect(await finish(live(""))).toBeUndefined();
  });

  test("a long one takes no time to speak of", async () => {
    const clusters = Array.from({ length: 2000 }, (_, i) => cluster(i * 100, block(0, true) + block(50), UNKNOWN));
    const start = performance.now();
    expect(duration((await finish(live(clusters.join(""))))!)).toBe(200_000);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
