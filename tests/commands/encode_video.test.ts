import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { countFromFirst, FrameEncoder, findVideoConfig, h264Level, markColours, videoConfigs, type VideoConfig } from "../../src/editor/helpers/encode_video";
import { i420Size, toI420 } from "../../src/editor/helpers/to_i420";
import { type EncodedPicture, writeMp4 } from "../../src/editor/helpers/write_mp4";

const nameOf = ({ codec, hardwareAcceleration }: VideoEncoderConfig) =>
  codec + (hardwareAcceleration === "prefer-software" ? " software" : "");
const codecs = (width: number, height: number, bitrate = 8_000_000) =>
  videoConfigs(width, height, bitrate).map((config) => `${nameOf(config)} ${config.width}x${config.height}`);

describe("how a video is encoded (#85)", () => {
  test("H.264 comes first, and an odd size gets one more column or row", () => {
    expect(codecs(604, 1072)).toEqual([
      "avc1.64001f software 604x1072",
      "avc1.4d001f software 604x1072",
      "avc1.42e01f software 604x1072",
      "avc1.64001f 604x1072",
      "avc1.4d001f 604x1072",
      "avc1.42e01f 604x1072",
      "vp09.00.31.08 604x1072",
    ]);
    expect(codecs(97, 127)[0]).toBe("avc1.64001e software 98x128");
    expect(codecs(97, 127).at(-1)).toBe("vp09.00.30.08 98x128");
    expect(codecs(1, 1)[0]).toBe("avc1.64001e software 2x2");
  });

  test("the level fits the size and the bitrate", () => {
    const levels = [[640, 480], [1280, 720], [1920, 1080], [3840, 2160], [4096, 4096], [7680, 4320]] as const;
    expect(levels.map(([width, height]) => h264Level(width, height, 1_000_000))).toEqual([30, 31, 40, 51, 60, 60]);
    expect(h264Level(1920, 1080, 30_000_000)).toBe(42);
    // Few pixels, but longer than a small level allows.
    expect(h264Level(4000, 16, 1_000_000)).toBe(40);
  });

  test("what is too large for H.264 is left to VP9, and what is too large for both to the recording", () => {
    expect(codecs(17_000, 1000)).toEqual(["vp09.00.60.08 17000x1000"]);
    expect(codecs(10_000, 10_000)).toEqual([]);
  });
});

describe("colours as videos have them (#113)", () => {
  const convert = (width: number, ...pixels: number[][]) => {
    const height = pixels.length / width;
    const target = new Uint8Array(i420Size(width, height));
    toI420(new Uint8ClampedArray(pixels.flatMap((pixel) => [...pixel, 255])), width, height, target);
    return [...target];
  };
  const flat = (...colour: number[]) => {
    const [y, , , , u, v] = convert(2, colour, colour, colour, colour);
    return [y, u, v];
  };

  test("the primaries, greys, black and white are those of BT.709 with the limited range", () => {
    expect(flat(0, 0, 0)).toEqual([16, 128, 128]);
    expect(flat(255, 255, 255)).toEqual([235, 128, 128]);
    expect(flat(255, 0, 0)).toEqual([63, 102, 240]);
    expect(flat(0, 255, 0)).toEqual([173, 42, 26]);
    expect(flat(0, 0, 255)).toEqual([32, 240, 118]);
    for (let grey = 0; grey < 256; grey++) {
      expect(flat(grey, grey, grey)).toEqual([Math.round(16 + (grey * 219) / 255), 128, 128]);
    }
  });

  test("every pixel keeps its brightness, and 2 x 2 share the average of their colours", () => {
    const [red, green, blue, white, black] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0]] as const;
    // The left four are of four colours, the right ones of one. Below it is the other way round.
    const rows = [red, green, blue, blue, blue, white, blue, blue, red, red, black, black, red, red, white, white];
    expect(convert(4, ...rows.map((colour) => [...colour]))).toEqual([
      ...[63, 173, 32, 32],
      ...[32, 235, 32, 32],
      ...[63, 63, 16, 16],
      ...[63, 63, 235, 235],
      // The averages of 102, 42, 240 and 128, and of 240, 26, 118 and 128.
      ...[128, 240, 102, 128],
      ...[128, 118, 240, 128],
    ]);
  });

  test("a key frame of VP9 that doesn't know its colours says that they are BT.709, and nothing else changes", () => {
    const mark = (...bytes: number[]) => {
      const picture = new Uint8Array(bytes);
      markColours(picture);
      return [...picture];
    };
    expect(mark(0x82, 0x49, 0x83, 0x42, 0x00, 0x17)).toEqual([0x82, 0x49, 0x83, 0x42, 0x40, 0x17]);
    for (const same of [[0x82, 0x49, 0x83, 0x42, 0x50, 0x17], [0x82, 0x49, 0x83, 0x42, 0x20, 0x17], [0x86, 0, 0x40, 0x92, 0, 1], [0x86]]) {
      expect(mark(...same)).toEqual(same);
    }
  });
});

describe("encoding frame by frame (#85)", () => {
  /** How the encoder of this test behaves. */
  let unsupported: string[];
  let failing: string[];
  /** The frame at which it fails. */
  let failsAt: number;
  let leavesOut: number;
  /** Whether it gives every second frame before the one in front of it, and each with the time of the next, as Firefox does. */
  let isLikeFirefox: boolean;
  /** What its decoder shows for each pixel of a frame in RGBX, and of one in I420. */
  let shows: { RGBX?: "right" | "wrong"; I420?: "right" | "wrong" };
  let openFrames: number;
  let openEncoders: number;
  let mostWaiting: number;
  const replaced = ["VideoEncoder", "VideoFrame", "VideoDecoder", "EncodedVideoChunk"].map((name) => [name, (globalThis as any)[name]] as const);

  class FakeFrame {
    timestamp: number;
    format: "RGBX" | "I420";
    constructor(_: unknown, { timestamp, format }: { timestamp: number; format: "RGBX" | "I420" }) {
      this.timestamp = timestamp;
      this.format = format;
      openFrames++;
    }
    close() {
      openFrames--;
    }
  }

  /** Takes 5 ms for each frame. */
  class FakeEncoder {
    static isConfigSupported = async (config: VideoConfig) => ({ supported: !unsupported.includes(nameOf(config)) });
    state = "unconfigured";
    encodeQueueSize = 0;
    private codec = "";
    private count = 0;
    private work = Promise.resolve();
    constructor(private readonly callbacks: { output: Function; error: Function }) {
      openEncoders++;
    }
    configure(config: VideoConfig) {
      this.state = "configured";
      this.codec = nameOf(config);
    }
    encode({ timestamp, format }: FakeFrame, { keyFrame }: { keyFrame: boolean }) {
      const frame = this.count++;
      mostWaiting = Math.max(mostWaiting, ++this.encodeQueueSize);
      this.work = this.work.then(async () => {
        await Bun.sleep(5);
        this.encodeQueueSize--;
        if (this.state === "closed") return;
        if (failing.includes(this.codec) || frame === failsAt) {
          this.close();
          this.callbacks.error(new Error("The encoder broke."));
        } else if (frame !== leavesOut) {
          const shown = isLikeFirefox && frame > 0 ? frame + (frame % 2 ? 1 : -1) : frame;
          const time = isLikeFirefox ? Math.round(((shown + 1) * 1e6) / 30) : timestamp;
          const chunk = { timestamp: time, type: keyFrame ? "key" : "delta", byteLength: 2, copyTo: (to: Uint8Array) => to.set([frame, 7]) };
          this.callbacks.output(chunk, { decoderConfig: { codec: this.codec, format, description: new Uint8Array([1, 2, 3]).buffer } });
        }
      });
    }
    async flush() {
      await this.work;
      if (this.state === "closed") throw new Error("Aborted.");
    }
    close() {
      if (this.state === "closed") throw new Error("It is closed already.");
      this.state = "closed";
      openEncoders--;
    }
  }

  /** Gives one picture, unless it can't decode. */
  class FakeDecoder {
    state = "unconfigured";
    private format: "RGBX" | "I420" = "RGBX";
    constructor(private readonly callbacks: { output: Function; error: Function }) {}
    configure({ format }: { format: "RGBX" | "I420" }) {
      this.format = format;
    }
    decode() {
      const shown = shows[this.format];
      openFrames++;
      if (shown) this.callbacks.output({ shown, close: () => openFrames-- });
      else {
        openFrames--;
        this.state = "closed";
        this.callbacks.error(new Error("The decoder broke."));
      }
    }
    async flush() {}
    close() {
      if (this.state === "closed") throw new Error("It is closed already.");
      this.state = "closed";
    }
  }

  /** Enough of one to paint stripes, and to show them again as the decoder does. */
  const painted: { from: number; colour: number[] }[] = [];
  class FakeContext {
    fillStyle = "";
    private isWrong = false;
    fillRect(from: number) {
      if (from === 0) painted.length = 0;
      painted.push({ from, colour: this.fillStyle.match(/\d+/g)!.map(Number) });
    }
    drawImage(source: { shown?: string }) {
      this.isWrong = source.shown === "wrong";
    }
    getImageData(_x: number, _y: number, width: number, height: number) {
      const row = Array.from({ length: width }, (_, x) => painted.filter(({ from }) => from <= x).at(-1)?.colour ?? [0, 0, 0]);
      const pixels = Array.from({ length: height }, () => row).flat();
      return { data: new Uint8ClampedArray(pixels.flatMap(([r, g, b]) => [r!, g! + (this.isWrong ? 26 : 5), b!, 255])) };
    }
  }

  const { getContext } = HTMLCanvasElement.prototype;

  beforeEach(() => {
    // The browser of these tests can't draw.
    HTMLCanvasElement.prototype.getContext = (() => new FakeContext()) as any;
    painted.length = 0;
    shows = { RGBX: "right", I420: "right" };
    unsupported = [];
    failing = [];
    failsAt = leavesOut = -1;
    isLikeFirefox = false;
    openFrames = openEncoders = mostWaiting = 0;
    Object.assign(globalThis, {
      VideoEncoder: FakeEncoder,
      VideoFrame: FakeFrame,
      VideoDecoder: FakeDecoder,
      EncodedVideoChunk: class {},
    });
  });
  afterEach(() => {
    expect([openFrames, openEncoders]).toEqual([0, 0]);
    Object.assign(globalThis, Object.fromEntries(replaced));
    HTMLCanvasElement.prototype.getContext = getContext;
  });

  const encode = async (count: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const encoder = new FrameEncoder(canvas, videoConfigs(64, 64, 1_000_000)[0]!);
    try {
      for (let i = 0; i < count; i++) await encoder.addFrame();
      return await encoder.finish();
    } finally {
      encoder.close();
    }
  };

  test("frames wait for a slow encoder, and none is left out", async () => {
    const file = Buffer.from(await (await encode(70)).arrayBuffer());
    expect(mostWaiting).toBeLessThanOrEqual(4);
    const pictures = file.subarray(file.indexOf("mdat") + 4);
    expect([...pictures]).toEqual(Array.from({ length: 70 }, (_, i) => [i, 7]).flat());
  });

  test("the numbers of the frames can begin later than at 0, in another order too", async () => {
    isLikeFirefox = true;
    const file = Buffer.from(await (await encode(37)).arrayBuffer());
    const at = file.indexOf("ctts") + 4;
    const delay = file.readUInt32BE(file.indexOf("elst") + 4 + 12);
    const shown = Array.from({ length: 37 }, (_, i) => (i * 1000 + file.readUInt32BE(at + 12 + i * 8) - delay) / 1000);
    expect(shown.slice(0, 5)).toEqual([0, 2, 1, 4, 3]);
    expect(shown.sort((a, b) => a - b)).toEqual([...Array(37).keys()]);
  });

  test("a number that is missing or there twice is an error, and right ones stay as they are", () => {
    const pictures = (...frames: number[]) => frames.map((frame) => ({ frame, isKey: false, data: new Blob() }));
    expect(countFromFirst(pictures(0, 2, 1))).toEqual(pictures(0, 2, 1));
    expect(countFromFirst(pictures(1, 3, 2))).toEqual(pictures(0, 2, 1));
    for (const wrong of [[0, 1, 3], [1, 2, 4], [0, 1, 1], [1, 1, 3]]) {
      expect(() => countFromFirst(pictures(...wrong))).toThrow("wrong times");
    }
  });

  test("an encoder that breaks, or leaves out a frame, makes no video", async () => {
    failsAt = 10;
    expect(await encode(30).catch(({ message }) => message)).toBe("The encoder broke.");
    failsAt = 29;
    expect(await encode(30).catch(({ message }) => message)).toBe("The encoder broke.");
    failsAt = -1;
    leavesOut = 10;
    expect(await encode(30).catch(({ message }) => message)).toBe("The video has 29 of 30 frames.");
  });

  test("the first way that works is taken, and none if there is none", async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const all = videoConfigs(64, 64, 1_000_000).map(nameOf);
      const found = async () => {
        const config = await findVideoConfig(64, 64, 1_000_000);
        return config && nameOf(config);
      };
      expect(await found()).toBe(all[0]!);
      unsupported = [all[0]!];
      // One that says that it can, and can't.
      failing = [all[1]!];
      expect(await found()).toBe(all[2]!);
      failing = all;
      expect(await found()).toBeUndefined();
      (globalThis as any).VideoEncoder = undefined;
      expect(await found()).toBeUndefined();
    } finally {
      console.warn = warn;
    }
  });

  test("where the colours are wrong we make them ourselves, and if that doesn't help there is still a video (#113)", async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const all = videoConfigs(64, 64, 1_000_000).map(nameOf);
      const found = async () => {
        const config = await findVideoConfig(64, 64, 1_000_000);
        return config && [nameOf(config), !!config.isI420];
      };
      expect(await found()).toEqual([all[0]!, false]);
      shows = { RGBX: "wrong", I420: "right" };
      expect(await found()).toEqual([all[0]!, true]);
      failing = [all[0]!];
      expect(await found()).toEqual([all[1]!, true]);
      shows = { RGBX: "wrong", I420: "wrong" };
      expect(await found()).toEqual([all[1]!, false]);
      shows = { RGBX: "wrong" };
      expect(await found()).toEqual([all[1]!, false]);
      // Nobody can tell.
      shows = {};
      expect(await found()).toEqual([all[1]!, false]);
      (globalThis as any).VideoDecoder = undefined;
      expect(await found()).toEqual([all[1]!, false]);
    } finally {
      console.warn = warn;
    }
  });
});

describe("writing an MP4 file (#85)", () => {
  const VIDEO = {
    width: 98,
    height: 128,
    frameRate: 30,
    codec: "avc1.64001e",
    description: new Uint8Array([1, 100, 0, 30]),
    colorSpace: { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: true },
  } as const;
  const picture = (frame: number, content: string, isKey = false): EncodedPicture => ({ frame, isKey, data: new Blob([content]) });
  const write = async (pictures: EncodedPicture[], video: Parameters<typeof writeMp4>[0] = VIDEO) =>
    Buffer.from(await writeMp4(video, pictures).arrayBuffer());

  const INSIDE = ["moov", "trak", "edts", "mdia", "minf", "stbl"];
  /** The content of each box by its name. The boxes have to fill the file, and each other, exactly. */
  const read = (file: Buffer, boxes: Record<string, Buffer> = {}) => {
    let at = 0;
    while (at < file.length) {
      const size = file.readUInt32BE(at);
      expect(size).toBeWithin(8, file.length - at + 1);
      const name = file.toString("latin1", at + 4, at + 8);
      boxes[name] = file.subarray(at + 8, at + size);
      if (INSIDE.includes(name)) read(boxes[name], boxes);
      at += size;
    }
    return boxes;
  };
  const values = (box: Buffer | undefined, from = 4) =>
    Array.from({ length: (box!.length - from) / 4 }, (_, i) => box!.readUInt32BE(from + i * 4));

  test("it has its duration, and each picture where the index says", async () => {
    const contents = ["first", "2nd", "third one", "4"];
    const file = await write(contents.map((content, i) => picture(i, content, i % 2 === 0)));
    const boxes = read(file);
    expect(Object.keys(boxes).filter((name) => ["ftyp", "moov", "mdat"].includes(name))).toEqual(["ftyp", "moov", "mdat"]);
    const [, , scale, duration] = values(boxes.mdhd);
    expect(duration! / scale!).toBeCloseTo(4 / 30);
    expect(values(boxes.mvhd).slice(2, 4)).toEqual([scale!, duration!]);
    expect(values(boxes.stts)).toEqual([1, 4, scale! / 30]);
    expect(values(boxes.stss)).toEqual([2, 1, 3]);
    const [, count, ...sizes] = values(boxes.stsz);
    const [, ...places] = values(boxes.stco);
    expect(count).toBe(4);
    expect(places.map((place, i) => file.toString("latin1", place, place + sizes[i]!))).toEqual(contents);
    expect(boxes.ctts).toBeUndefined();
    expect(boxes.elst).toBeUndefined();
  });

  test("it says how to decode the pictures, their size and their colours", async () => {
    const entry = read(await write([picture(0, "a", true)])).stsd!.toString("latin1");
    expect(entry).toContain("avc1");
    expect(entry).toContain("avcC\x01\x64\x00\x1e");
    expect(entry).toContain("\x00\x62\x00\x80\x00\x48");
    expect(entry).toContain("colrnclx\x00\x01\x00\x0d\x00\x01\x80");
    const vp9 = read(await write([picture(0, "a", true)], { ...VIDEO, codec: "vp09.00.31.08", description: undefined })).stsd!.toString("latin1");
    expect(vp9).toContain("vp09");
    expect(vp9).toContain("vpcC\x01\x00\x00\x00\x00\x1f\x83\x01\x0d\x01\x00\x00");
    const unknown = read(await write([picture(0, "a", true)], { ...VIDEO, colorSpace: undefined })).stsd!.toString("latin1");
    expect(unknown).toContain("colrnclx\x00\x02\x00\x02\x00\x02\x00");
  });

  test("pictures in another order than they are shown get their times", async () => {
    // As with pictures that need a later one: 0 3 1 2.
    const boxes = read(await write([picture(0, "a", true), picture(3, "b"), picture(1, "c"), picture(2, "d")]));
    const [count, ...shifts] = values(boxes.ctts);
    expect(count).toBe(4);
    const [, , delay] = values(boxes.elst);
    const times = shifts.filter((_, i) => i % 2 === 1).map((shift, i) => (i * 1000 + shift - delay!) / 1000);
    expect(times).toEqual([0, 3, 1, 2]);
  });

  test("a long video is no problem", async () => {
    const data = new Blob(["x"]);
    const file = await write(Array.from({ length: 200_000 }, (_, frame) => ({ frame, isKey: true, data })));
    expect(values(read(file).stsz)[1]).toBe(200_000);
  });
});
