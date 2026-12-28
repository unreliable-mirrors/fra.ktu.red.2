import { FRAME_RATE } from "./trails";
import { type EncodedPicture, writeMp4 } from "./write_mp4";

/** What the pictures are encoded with. Their size can be a pixel larger than the scene. */
export type VideoConfig = VideoEncoderConfig & { framerate: number };

/** A key frame every two seconds, so that seeking has no more than that to decode. */
const KEY_FRAME_EVERY = 2 * FRAME_RATE;
/** Pictures that wait for the encoder take up to 33 MB each, at 4K. */
const MOST_WAITING = 3;
/** Not every browser says when one is done, so it is looked at anyway. */
const LOOK_AGAIN_MS = 20;
const TRIAL_PATIENCE_MS = 10_000;

/**
 * The levels of H.264 with the most that each allows: blocks of 16 x 16 pixels per second and per picture, and kbit/s.
 * From ITU-T H.264, table A-1. Those below 3 would only be for very small scenes, whose bitrate they don't allow.
 */
const H264_LEVELS = [
  { level: 30, perSecond: 40_500, perPicture: 1_620, kbits: 10_000 },
  { level: 31, perSecond: 108_000, perPicture: 3_600, kbits: 14_000 },
  { level: 32, perSecond: 216_000, perPicture: 5_120, kbits: 20_000 },
  { level: 40, perSecond: 245_760, perPicture: 8_192, kbits: 20_000 },
  { level: 42, perSecond: 522_240, perPicture: 8_704, kbits: 50_000 },
  { level: 50, perSecond: 589_824, perPicture: 22_080, kbits: 135_000 },
  { level: 51, perSecond: 983_040, perPicture: 36_864, kbits: 240_000 },
  { level: 52, perSecond: 2_073_600, perPicture: 36_864, kbits: 240_000 },
  { level: 60, perSecond: 4_177_920, perPicture: 139_264, kbits: 240_000 },
];

/** The levels of VP9 that differ in the most pixels per picture. All of them allow our frame rate and bitrate. */
const VP9_LEVELS = [
  { level: 30, pixels: 552_960 },
  { level: 31, pixels: 983_040 },
  { level: 40, pixels: 2_228_224 },
  { level: 50, pixels: 8_912_896 },
  { level: 60, pixels: 35_651_584 },
];

/** Undefined for a size that H.264 doesn't have. */
export const h264Level = (
  width: number,
  height: number,
  bitrate: number,
): number | undefined => {
  const [across, down] = [Math.ceil(width / 16), Math.ceil(height / 16)];
  const blocks = across * down;
  return H264_LEVELS.find(
    ({ perSecond, perPicture, kbits }) =>
      blocks <= perPicture &&
      blocks * FRAME_RATE <= perSecond &&
      bitrate <= kbits * 1000 &&
      // Long strips aren't allowed either.
      Math.max(across, down) <= Math.sqrt(perPicture * 8),
  )?.level;
};

/**
 * The ways to encode a scene of this size, the best first. H.264 plays everywhere. VP9 is for browsers that have no H.264,
 * and for sizes that theirs can't do. An odd size gets one more column or row: H.264 only has even ones, and in VP9 what
 * moves was up to two frames late in odd ones, in Edge.
 */
export const videoConfigs = (
  width: number,
  height: number,
  bitrate: number,
): VideoConfig[] => {
  const even = { width: width + (width % 2), height: height + (height % 2) };
  const shared = { ...even, bitrate, framerate: FRAME_RATE };
  const configs: VideoConfig[] = [];
  const level = h264Level(even.width, even.height, bitrate);
  if (level) {
    // Graphics cards are hardly faster for a scene. They make noise blurry, and some don't write into the video how its
    // colours are meant, so that players guess.
    for (const hardwareAcceleration of [
      "prefer-software",
      "no-preference",
    ] as const) {
      // High, Main and Constrained Baseline: from the best picture to what most encoders have.
      for (const profile of ["6400", "4d00", "42e0"]) {
        configs.push({
          ...shared,
          codec: `avc1.${profile}${level.toString(16).padStart(2, "0")}`,
          hardwareAcceleration,
          // With what a decoder needs apart from the pictures, as MP4 has it.
          avc: { format: "avc" },
        });
      }
    }
  }
  const vp9 = VP9_LEVELS.find(({ pixels }) => even.width * even.height <= pixels);
  if (vp9) {
    configs.push({ ...shared, codec: `vp09.00.${vp9.level}.08` });
  }
  return configs;
};

/** Every frame of a scene, one after the other, becomes a picture of a video. */
export class FrameEncoder {
  private readonly encoder: VideoEncoder;
  private readonly pictures: EncodedPicture[] = [];
  private decoderConfig?: VideoDecoderConfig;
  private error?: Error;
  private count = 0;
  /** In the size of the video, and in the memory, as its pixels are read. */
  private readonly picture: CanvasRenderingContext2D;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly config: VideoConfig,
  ) {
    const picture = document.createElement("canvas");
    picture.width = config.width;
    picture.height = config.height;
    this.picture = picture.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    })!;
    this.encoder = new VideoEncoder({
      output: (chunk, metadata) => this.keep(chunk, metadata),
      error: (error) => (this.error ??= error),
    });
    this.encoder.configure(config);
  }

  /** What the canvas shows is the next frame. Resolves when there is room for another one. */
  async addFrame(): Promise<void> {
    this.check();
    // Not from the canvas itself: Chrome then stretches a picture by two pixels if its width isn't a multiple of 4.
    const frame = new VideoFrame(this.readPixels(), {
      timestamp: timeOf(this.count),
      duration: timeOf(1),
      format: "RGBX",
      codedWidth: this.config.width,
      codedHeight: this.config.height,
    });
    try {
      this.encoder.encode(frame, {
        keyFrame: this.count % KEY_FRAME_EVERY === 0,
      });
    } finally {
      frame.close();
    }
    this.count++;
    while (this.encoder.encodeQueueSize > MOST_WAITING) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
      this.check();
    }
  }

  async finish(): Promise<Blob> {
    try {
      await this.encoder.flush();
    } catch (error) {
      // It says less than the one that the encoder gave before.
      throw this.error ?? error;
    }
    this.check();
    if (this.pictures.length !== this.count) {
      throw new Error(
        `The video has ${this.pictures.length} of ${this.count} frames.`,
      );
    }
    const { description, colorSpace } = this.decoderConfig ?? {};
    if (this.config.codec.startsWith("avc1") && !description) {
      throw new Error("The encoder doesn't say how to decode the video.");
    }
    return writeMp4(
      {
        width: this.config.width,
        height: this.config.height,
        frameRate: FRAME_RATE,
        codec: this.config.codec,
        description: description && toBytes(description),
        colorSpace,
      },
      countFromFirst(this.pictures),
    );
  }

  /** Has to be called in the end, whatever happened. */
  close(): void {
    // After an error it is closed already.
    if (this.encoder.state !== "closed") this.encoder.close();
  }

  private check(): void {
    if (this.error) throw this.error;
  }

  private keep(
    chunk: EncodedVideoChunk,
    metadata?: EncodedVideoChunkMetadata,
  ): void {
    this.decoderConfig ??= metadata?.decoderConfig;
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    this.pictures.push({
      // The browser can put a Blob on the disk.
      data: new Blob([bytes]),
      frame: Math.round((chunk.timestamp * FRAME_RATE) / 1e6),
      isKey: chunk.type === "key",
    });
  }

  /** The scene in its own size, in the upper left corner. Its last column and row are there twice where it is smaller. */
  private readPixels(): Uint8ClampedArray {
    const { width, height } = this.config;
    const right = width - this.canvas.width;
    const down = height - this.canvas.height;
    // From the farthest copy to the picture itself, which covers the rest of each.
    if (right && down) this.picture.drawImage(this.canvas, right, down);
    if (right) this.picture.drawImage(this.canvas, right, 0);
    if (down) this.picture.drawImage(this.canvas, 0, down);
    this.picture.drawImage(this.canvas, 0, 0);
    return this.picture.getImageData(0, 0, width, height).data;
  }
}

/**
 * The pictures with their numbers counted from the one that is shown first. Firefox also changes their order in H.264, and
 * then gives each the time of the one after it (seen in 162). So the lowest number isn't always 0, and is only known at the
 * end. Fails if a number is missing or there twice, as pictures would be shown at the wrong time.
 */
export const countFromFirst = (pictures: EncodedPicture[]): EncodedPicture[] => {
  const first = pictures.reduce(
    (lowest, { frame }) => Math.min(lowest, frame),
    Infinity,
  );
  const counted = pictures.map((picture) => ({
    ...picture,
    frame: picture.frame - first,
  }));
  const frames = new Set(counted.map(({ frame }) => frame));
  if (!counted.every((_, i) => frames.has(i))) {
    throw new Error("The encoder gave the frames of the video wrong times.");
  }
  return counted;
};

/** In microseconds. */
const timeOf = (frame: number): number => Math.round((frame * 1e6) / FRAME_RATE);

const toBytes = (source: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source);

/**
 * The first way that works. A browser can say that it can do something and still fail, so each has to encode an empty
 * picture first. Undefined if there is none.
 */
export const findVideoConfig = async (
  width: number,
  height: number,
  bitrate: number,
): Promise<VideoConfig | undefined> => {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    return undefined;
  }
  for (const config of videoConfigs(width, height, bitrate)) {
    try {
      const { supported } = await VideoEncoder.isConfigSupported(config);
      if (!supported) continue;
      await tryOut(config);
      return config;
    } catch (error) {
      console.warn(`[export] ${config.codec} doesn't work here`, error);
    }
  }
  return undefined;
};

const tryOut = async (config: VideoConfig): Promise<void> => {
  const canvas = document.createElement("canvas");
  canvas.width = config.width;
  canvas.height = config.height;
  // Without a context there is nothing to take a picture of.
  canvas.getContext("2d", { alpha: false });
  const encoder = new FrameEncoder(canvas, config);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await encoder.addFrame();
    await Promise.race([
      encoder.finish(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("The encoder doesn't answer.")),
          TRIAL_PATIENCE_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    encoder.close();
  }
};
