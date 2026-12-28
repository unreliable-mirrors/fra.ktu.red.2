/**
 * Puts encoded pictures into an MP4 file: one video, all pictures equally long, with its duration and an index of where
 * each picture is. The index is at the beginning, so that a browser can play and seek before it has the whole file.
 * What the parts contain is defined in ISO/IEC 14496-12 and 14496-15.
 */

export type EncodedPicture = {
  data: Blob;
  /** Counted from 0, in the order in which they are shown. An encoder can give them in another one. */
  frame: number;
  /** Needs no other picture. Playing can only start at such a one. */
  isKey: boolean;
};

export type Mp4Video = {
  width: number;
  height: number;
  frameRate: number;
  /** How the pictures are encoded: as in the codec's name, such as avc1.640028 or vp09.00.40.08. */
  codec: string;
  /** What a decoder of H.264 needs before the first picture. VP9 needs nothing. */
  description?: Uint8Array;
  colorSpace?: VideoColorSpaceInit;
};

type Bytes = Uint8Array;

/** A second has so many units per picture, as programs that count in thousandths expect. */
const UNITS_PER_FRAME = 1000;
/** From here on a place or a size needs 8 bytes. */
const LARGE = 2 ** 32;
const HEAD_SIZE = 8;
const LARGE_HEAD_SIZE = 16;

/** Neither turned nor scaled. */
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
/** English without a name, as 5 bits for each letter: "und". */
const NO_LANGUAGE = 0x55c4;

// Their numbers in ISO/IEC 23091-2. 2 means that it isn't known.
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6 };
const TRANSFERS = { bt709: 1, smpte170m: 6, "iec61966-2-1": 13 };
const MATRICES = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };

const numbers = (size: 1 | 2 | 4 | 8, values: number[]): Bytes => {
  const bytes = new Uint8Array(values.length * size);
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => {
    if (size === 1) view.setUint8(i, value);
    else if (size === 2) view.setUint16(i * 2, value);
    else if (size === 4) view.setUint32(i * 4, value);
    else view.setBigUint64(i * 8, BigInt(value));
  });
  return bytes;
};
const u8 = (...values: number[]) => numbers(1, values);
const u16 = (...values: number[]) => numbers(2, values);
const u32 = (...values: number[]) => numbers(4, values);
const u64 = (...values: number[]) => numbers(8, values);
const text = (value: string): Bytes =>
  Uint8Array.from(value, (letter) => letter.charCodeAt(0));

const join = (parts: Bytes[]): Bytes => {
  const bytes = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
};

const box = (name: string, ...content: Bytes[]): Bytes => {
  const bytes = join(content);
  return join([u32(HEAD_SIZE + bytes.length), text(name), bytes]);
};

/** A box that says its version, and flags whose meaning depends on the box. */
const fullBox = (
  name: string,
  version: number,
  flags: number,
  ...content: Bytes[]
): Bytes => box(name, u32(version * 2 ** 24 + flags), ...content);

const codeOf = (
  codes: Record<string, number>,
  name: string | null | undefined,
): number => codes[name ?? ""] ?? 2;

const colourCodes = (colorSpace: VideoColorSpaceInit = {}): number[] => [
  codeOf(PRIMARIES, colorSpace.primaries),
  codeOf(TRANSFERS, colorSpace.transfer),
  codeOf(MATRICES, colorSpace.matrix),
];

/** How to read the pictures. */
const makeSampleEntry = ({
  width,
  height,
  codec,
  description,
  colorSpace,
}: Mp4Video): Bytes => {
  const [name, , level, depth] = codec.split(".");
  const isFullRange = colorSpace?.fullRange ? 1 : 0;
  const codes = colourCodes(colorSpace);
  const configuration =
    name === "vp09"
      ? fullBox(
          "vpcC",
          1,
          0,
          // Profile 0, and colours at half the size of the picture.
          u8(0, Number(level), Number(depth) * 16 + 2 + isFullRange, ...codes),
          u16(0),
        )
      : box("avcC", description ?? new Uint8Array());
  return box(
    name,
    u16(0, 0, 0, 1),
    u32(0, 0, 0, 0),
    u16(width, height),
    // 72 dots per inch.
    u32(0x480000, 0x480000, 0),
    u16(1),
    new Uint8Array(32),
    // 24 bits per pixel, and no list of colours.
    u16(24, 0xffff),
    configuration,
    box("colr", text("nclx"), u16(...codes), u8(isFullRange * 0x80)),
  );
};

/**
 * What the file has in front of its pictures. `delay` is how many pictures the encoder gives before the one that is
 * shown first is due: 0 unless it changes their order.
 */
const makeIndex = (
  video: Mp4Video,
  pictures: EncodedPicture[],
  places: number[],
): Bytes => {
  const { width, height, frameRate } = video;
  const count = pictures.length;
  const scale = frameRate * UNITS_PER_FRAME;
  const duration = count * UNITS_PER_FRAME;
  const delay = pictures.reduce(
    (most, { frame }, i) => Math.max(most, i - frame),
    0,
  );
  const keys = pictures.flatMap(({ isKey }, i) => (isKey ? [i + 1] : []));
  const isLarge = places.some((place) => place >= LARGE);

  const table = box(
    "stbl",
    fullBox("stsd", 0, 0, u32(1), makeSampleEntry(video)),
    fullBox("stts", 0, 0, u32(1, count, UNITS_PER_FRAME)),
    ...(delay > 0
      ? [
          fullBox(
            "ctts",
            0,
            0,
            u32(count),
            join(
              pictures.map(({ frame }, i) =>
                u32(1, (frame - i + delay) * UNITS_PER_FRAME),
              ),
            ),
          ),
        ]
      : []),
    fullBox("stss", 0, 0, u32(keys.length), numbers(4, keys)),
    // Each picture is a chunk of its own.
    fullBox("stsc", 0, 0, u32(1, 1, 1, 1)),
    fullBox(
      "stsz",
      0,
      0,
      u32(0, count),
      numbers(
        4,
        pictures.map(({ data }) => data.size),
      ),
    ),
    fullBox(
      isLarge ? "co64" : "stco",
      0,
      0,
      u32(count),
      numbers(isLarge ? 8 : 4, places),
    ),
  );
  return box(
    "moov",
    fullBox(
      "mvhd",
      0,
      0,
      u32(0, 0, scale, duration, 0x10000),
      u16(0x100, 0),
      u32(0, 0, ...MATRIX, 0, 0, 0, 0, 0, 0, 2),
    ),
    box(
      "trak",
      // Shown, and part of the film.
      fullBox(
        "tkhd",
        0,
        3,
        u32(0, 0, 1, 0, duration, 0, 0),
        u16(0, 0, 0, 0),
        u32(...MATRIX, width * 0x10000, height * 0x10000),
      ),
      ...(delay > 0
        ? [
            box(
              "edts",
              fullBox(
                "elst",
                0,
                0,
                u32(1, duration, delay * UNITS_PER_FRAME, 0x10000),
              ),
            ),
          ]
        : []),
      box(
        "mdia",
        fullBox(
          "mdhd",
          0,
          0,
          u32(0, 0, scale, duration),
          u16(NO_LANGUAGE, 0),
        ),
        fullBox("hdlr", 0, 0, u32(0), text("vide"), u32(0, 0, 0), text("\0")),
        box(
          "minf",
          fullBox("vmhd", 0, 1, u16(0, 0, 0, 0)),
          // The pictures are in this file.
          box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1))),
          table,
        ),
      ),
    ),
  );
};

export const writeMp4 = (video: Mp4Video, pictures: EncodedPicture[]): Blob => {
  const type = box(
    "ftyp",
    text("isom"),
    u32(0x200),
    text(video.codec.startsWith("avc1") ? "isomiso2avc1mp41" : "isomiso2mp41"),
  );
  const size = pictures.reduce((sum, { data }) => sum + data.size, 0);
  const isLarge = size + LARGE_HEAD_SIZE >= LARGE;
  const head = isLarge
    ? join([u32(1), text("mdat"), u64(size + LARGE_HEAD_SIZE)])
    : join([u32(size + HEAD_SIZE), text("mdat")]);

  // The index has the same length whatever the places are, unless they need 8 bytes. That moves them once more.
  let index: Bytes = new Uint8Array();
  let places: number[] = pictures.map(() => 0);
  for (let length = -1; length !== index.length; ) {
    length = index.length;
    let place = type.length + index.length + head.length;
    places = pictures.map(({ data }) => {
      const at = place;
      place += data.size;
      return at;
    });
    index = makeIndex(video, pictures, places);
  }
  return new Blob([type, index, head, ...pictures.map(({ data }) => data)], {
    type: "video/mp4",
  });
};
