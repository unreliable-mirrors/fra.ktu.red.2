/**
 * What a MediaRecorder gives can be a WebM file as for a live broadcast: without its duration, and without the index
 * that a browser seeks with. Then it can't loop or be stepped through. Current versions of Chrome and Edge complete the
 * file at the end, others don't.
 */

// Their names in the WebM format, with the bits that say how long the name is.
const HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const INFO = 0x1549a966;
const TIMESTAMP_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const CLUSTER = 0x1f43b675;
const CLUSTER_TIME = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const REFERENCE = 0xfb;
const CUES = 0x1c53bb6b;
const CUE_POINT = 0xbb;
const CUE_TIME = 0xb3;
const CUE_PLACE = 0xb7;
const CUE_TRACK = 0xf7;
const CUE_CLUSTER = 0xf1;
const VOID = 0xec;
const CHECKSUM = 0xbf;

/** What may follow a cluster that doesn't say how long it is. Everything else belongs to it. */
const TOP_LEVEL = [
  SEEK_HEAD,
  INFO,
  CLUSTER,
  CUES,
  0x1654ae6b, // Tracks
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
];

type Bytes = Uint8Array;
/** One part of the file: its content is from `start` to `end`. */
type Part = { name: number; at: number; start: number; end: number };

const readNumber = (bytes: Bytes, at: number, length: number): number => {
  let value = 0;
  for (let i = at; i < at + length; i++) {
    value = value * 256 + bytes[i];
  }
  return value;
};

/** How many bytes the number that begins here has: as many as its first byte has zeros in front, and one. */
const lengthAt = (bytes: Bytes, at: number): number =>
  Math.clz32(bytes[at]) - 23;

/** Of a number that says itself how long it is, by its first bit that is set. That one isn't part of it. */
const readVariable = (bytes: Bytes, at: number, length: number): number => {
  const first = bytes[at] - 2 ** (8 - length);
  return first * 256 ** (length - 1) + readNumber(bytes, at + 1, length - 1);
};

/** Undefined where nothing more can be read. The size is too if the part doesn't say it. */
const readHead = (
  bytes: Bytes,
  at: number,
): { name: number; start: number; size?: number } | undefined => {
  const nameLength = lengthAt(bytes, at);
  const sizeAt = at + nameLength;
  const sizeLength = lengthAt(bytes, sizeAt);
  const start = sizeAt + sizeLength;
  if (nameLength > 4 || sizeLength > 8 || start > bytes.length) {
    return undefined;
  }
  const size = readVariable(bytes, sizeAt, sizeLength);
  return {
    name: readNumber(bytes, at, nameLength),
    start,
    // With all its bits set it isn't known.
    size: size >= 2 ** (7 * sizeLength) - 1 ? undefined : size,
  };
};

/** Where the next part of the file begins, after a cluster that doesn't say how long it is. */
const endOfCluster = (bytes: Bytes, start: number, to: number): number => {
  for (let at = start; at < to; ) {
    const head = readHead(bytes, at);
    if (!head || TOP_LEVEL.includes(head.name)) {
      return at;
    }
    at = head.start + (head.size ?? 0);
  }
  return to;
};

const readParts = (bytes: Bytes, from: number, to: number): Part[] => {
  const parts: Part[] = [];
  for (let at = from; at < to; ) {
    const head = readHead(bytes, at);
    if (!head) {
      break;
    }
    const { name, start, size } = head;
    let end = to;
    if (size !== undefined) {
      end = Math.min(start + size, to);
    } else if (name === CLUSTER) {
      end = endOfCluster(bytes, start, to);
    }
    parts.push({ name, at, start, end });
    at = end;
  }
  return parts;
};

type Cluster = {
  /** Everything in it. */
  content: Bytes;
  /** When its pictures are shown, in the file's own unit. */
  times: number[];
  /** Of its first picture that needs no other. Playing can only start at such a one. */
  keyTime?: number;
  track: number;
};

const readCluster = (bytes: Bytes, { start, end }: Part): Cluster => {
  const cluster: Cluster = {
    content: bytes.subarray(start, end),
    times: [],
    track: 1,
  };
  let base = 0;
  const addBlock = (
    { start: at, end }: Part,
    isKey: (flags: number) => boolean,
  ) => {
    const trackLength = lengthAt(bytes, at);
    // The file is cut off.
    if (at + trackLength + 3 > end) {
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset + at + trackLength);
    const time = base + view.getInt16(0);
    cluster.times.push(time);
    if (cluster.keyTime === undefined && isKey(view.getUint8(2))) {
      cluster.keyTime = time;
      cluster.track = readVariable(bytes, at, trackLength);
    }
  };
  for (const part of readParts(bytes, start, end)) {
    if (part.name === CLUSTER_TIME) {
      base = readNumber(bytes, part.start, part.end - part.start);
    } else if (part.name === SIMPLE_BLOCK) {
      addBlock(part, (flags) => (flags & 0x80) !== 0);
    } else if (part.name === BLOCK_GROUP) {
      const inside = readParts(bytes, part.start, part.end);
      const block = inside.find(({ name }) => name === BLOCK);
      if (block) {
        const refers = inside.some(({ name }) => name === REFERENCE);
        addBlock(block, () => !refers);
      }
    }
  }
  return cluster;
};

/** With 8 bytes, so that the length of the index doesn't depend on what is in it. */
const wide = (value: number): Bytes => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
};

const nameBytes = (name: number): number[] => {
  const bytes = [];
  for (let rest = name; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256);
  }
  return bytes;
};

const sizeOf = (parts: Bytes[]): number =>
  parts.reduce((sum, { length }) => sum + length, 0);

const makePart = (name: number, ...content: Bytes[]): Bytes[] => {
  const size = wide(sizeOf(content));
  size[0] = 1; // The number has 8 bytes.
  return [new Uint8Array([...nameBytes(name), ...size]), ...content];
};

const makeIndex = (clusters: Cluster[], places: number[]): Bytes[] =>
  makePart(
    CUES,
    ...clusters.flatMap(({ keyTime, track }, i) =>
      keyTime === undefined
        ? []
        : makePart(
            CUE_POINT,
            ...makePart(CUE_TIME, wide(keyTime)),
            ...makePart(
              CUE_PLACE,
              ...makePart(CUE_TRACK, wide(track)),
              ...makePart(CUE_CLUSTER, wide(places[i])),
            ),
          ),
    ),
  );

const makeDuration = (duration: number): Bytes[] => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, duration);
  return makePart(DURATION, bytes);
};

/**
 * The same pictures in a file that has its duration and an index. One that has both already, and what isn't WebM, stays
 * as it is. Undefined if there is no picture in it.
 */
export const finishWebm = async (file: Blob): Promise<Blob | undefined> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const top = readParts(bytes, 0, bytes.length);
  const header = top.find(({ name }) => name === HEADER);
  const segment = top.find(({ name }) => name === SEGMENT);
  if (!header || !segment) {
    return bytes.length > 0 ? file : undefined;
  }
  const parts = readParts(bytes, segment.start, segment.end);
  const clusters = parts
    .filter(({ name }) => name === CLUSTER)
    .map((part) => readCluster(bytes, part))
    .filter(({ times }) => times.length > 0);
  if (clusters.length === 0) {
    return undefined;
  }
  const info = parts.find(({ name }) => name === INFO);
  const infoParts = info ? readParts(bytes, info.start, info.end) : [];
  if (
    infoParts.some(({ name }) => name === DURATION) &&
    parts.some(({ name }) => name === CUES)
  ) {
    return file;
  }

  const copy = ({ at, end }: Part): Bytes => bytes.subarray(at, end);
  const times = clusters.flatMap((cluster) => cluster.times);
  const last = times.reduce((latest, time) => Math.max(latest, time), 0);
  // The last picture is shown as long as the others are on average.
  const length = times.length > 1 ? (last - times[0]) / (times.length - 1) : 1;
  const scale = infoParts.some(({ name }) => name === TIMESTAMP_SCALE)
    ? []
    : makePart(TIMESTAMP_SCALE, wide(1_000_000));
  const front = [
    ...makePart(
      INFO,
      ...infoParts
        .filter(({ name }) => ![DURATION, VOID, CHECKSUM].includes(name))
        .map(copy),
      ...scale,
      ...makeDuration(last + length),
    ),
    ...parts
      .filter(
        ({ name }) =>
          ![INFO, SEEK_HEAD, CUES, CLUSTER, VOID, CHECKSUM].includes(name),
      )
      .map(copy),
  ];

  // The index is in front of the pictures, where it is found without searching.
  const none = clusters.map(() => 0);
  let place = sizeOf(front) + sizeOf(makeIndex(clusters, none));
  const pictures = clusters.map(({ content }) => makePart(CLUSTER, content));
  const places = pictures.map((picture) => {
    const at = place;
    place += sizeOf(picture);
    return at;
  });
  return new Blob(
    [
      copy(header),
      ...makePart(
        SEGMENT,
        ...front,
        ...makeIndex(clusters, places),
        ...pictures.flat(),
      ),
    ],
    { type: file.type },
  );
};
