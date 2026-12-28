import { DataStore, type SceneState } from "fra.ktu.red-component";
import { type Sprite, VideoSource } from "pixi.js";
import { FRAME_RATE, getPreview, type Recording } from "./trails";
import JSZip from "jszip";
import GIF from "gif.js";
import { FrameEncoder, findVideoConfig, type VideoConfig } from "./encode_video";
import { finishWebm } from "./finish_webm";

const gifWorkerUrl = new URL(
  "../../assets/gif.worker.js",
  import.meta.url,
).toString();

type ExportFormat = "zip" | "mp4" | "gif";

type ExportedFrame = {
  filename: string;
  content: Blob;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PixiApp = any;

let activeExport: Promise<void> | null = null;

/** How long a frame waits for a video that doesn't get to its place. */
const VIDEO_PATIENCE_MS = 2000;
const RECORDER_PATIENCE_MS = 10_000;
/** For getting recorders ready before a video. */
const WARM_UP_MS = 5000;
const GOOD_LEAD_MS = 100;

const getSceneExportContext = (
  sceneStateId: string,
): {
  state: SceneState;
  application: PixiApp;
} => {
  const state = DataStore.getInstance().getStore(sceneStateId) as SceneState;
  const application = DataStore.getInstance().getStore(
    "application",
  ) as PixiApp;

  if (!state) {
    throw new Error(`Scene state "${sceneStateId}" is not available.`);
  }

  if (!application) {
    throw new Error("Pixi application is not available for export.");
  }

  return { state, application };
};

const setPlaying = (playing: boolean): void =>
  DataStore.getInstance().setStore("instances.editorScene.playing", playing);

/** Those that the layers show, without the cameras. */
const getVideos = (): VideoSource[] =>
  (
    DataStore.getInstance().getStore("instances.editorScene.layers") as {
      mainSprite?: Sprite;
    }[]
  )
    .map(({ mainSprite }) => mainSprite?.texture?.source)
    .filter(
      (source): source is VideoSource =>
        source instanceof VideoSource && !source.resource.srcObject,
    );

/**
 * Waits until every video shows the frame of the current time. The library seeks at the next tick, and then
 * plays for a moment, as some browsers only then show the frame.
 */
const waitForVideos = async (): Promise<void> => {
  const isPlaying = DataStore.getInstance().getStore(
    "instances.editorScene.playing",
  );
  const isReady = ({ resource: video }: VideoSource) =>
    !!video.error ||
    (!video.seeking &&
      video.readyState >= video.HAVE_CURRENT_DATA &&
      (isPlaying || video.paused));
  const giveUpAt = performance.now() + VIDEO_PATIENCE_MS;
  // Twice in a row: the first time it may not have begun.
  for (let ready = 0; ready < 2; ) {
    const videos = getVideos();
    if (videos.length === 0) return;
    ready = videos.every(isReady) ? ready + 1 : 0;
    if (performance.now() > giveUpAt) {
      console.warn("[export] a video didn't get to its frame in time");
      break;
    }
    await getPreview().nextTick();
  }
  for (const source of getVideos()) source.update();
};

/** Draws the frame at its time over the frames before it, once. */
const addFrame = async (
  sceneStateId: string,
  recording: Recording,
  frameIndex: number,
): Promise<void> => {
  DataStore.getInstance().setStore(
    `instances.${sceneStateId}.currentExportFrame`,
    frameIndex + 1,
  );
  DataStore.getInstance().setStore(
    "instances.editorScene.elapsedTime",
    (frameIndex / FRAME_RATE) * 1000,
  );
  await getPreview().nextTick();
  // The time jumps here, and a modulator that follows a later one is a tick behind.
  if (frameIndex === 0) await getPreview().nextTick();
  await waitForVideos();
  recording.addFrame();
};

const toPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error("The picture is too large.")),
    ),
  );

const downloadUrl = (filename: string, url: string) => {
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

const saveFramesZip = async (
  sceneStateId: string,
  frames: ExportedFrame[],
): Promise<void> => {
  const { state } = getSceneExportContext(sceneStateId);
  const zip = new JSZip();

  for (const frame of frames) {
    zip.file(frame.filename, frame.content);
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(zipBlob);
  try {
    downloadUrl(`${state.name}_frames.zip`, url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

const calcVideoBitrate = (width: number, height: number): number => {
  // Use a perceptual quality factor based on pixel count.
  // Reference: 1080p (1920×1080 ≈ 2.07 MP) → ~8 Mbps for high quality.
  const pixels = width * height;
  const referencePx = 1920 * 1080;
  const referenceBitrate = 16_000_000;
  // Scale linearly with pixel count, clamped between 1 Mbps and 50 Mbps.
  const bitrate = (pixels / referencePx) * referenceBitrate;
  return Math.round(Math.min(Math.max(bitrate, 1_000_000), 50_000_000));
};

const resolveVideoMimeType = (): { mimeType: string; extension: string } => {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not available in this browser.");
  }

  const candidates = [
    { mimeType: "video/mp4;codecs=h264", extension: "mp4" },
    { mimeType: "video/webm;codecs=vp9", extension: "webm" },
    { mimeType: "video/webm;codecs=vp8", extension: "webm" },
    { mimeType: "video/webm", extension: "webm" },
  ];

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }

  throw new Error("No supported MediaRecorder video format is available.");
};

/** Records from when the promise resolves, or fails. `leadMs` of what was shown before are in the recording too. */
const startRecorder = async (
  stream: MediaStream,
  options: MediaRecorderOptions,
): Promise<{ leadMs: number; stop: () => Promise<Blob> }> => {
  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, options);
  recorder.ondataavailable = (event) => chunks.push(event.data);
  const failed = new Promise<never>((_, reject) => {
    recorder.onerror = (event) =>
      reject((event as ErrorEvent).error ?? new Error("MediaRecorder error"));
  });
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  const started = new Promise<void>((resolve) => {
    recorder.onstart = () => resolve();
    // A browser that never says so shouldn't keep the export waiting.
    setTimeout(resolve, RECORDER_PATIENCE_MS);
  });
  const startedAt = performance.now();
  recorder.start();
  await Promise.race([started, failed]);
  return {
    leadMs: performance.now() - startedAt,
    stop: async () => {
      if (recorder.state !== "inactive") recorder.stop();
      await Promise.race([stopped, failed]);
      return new Blob(chunks, { type: options.mimeType });
    },
  };
};

const saveVideo = async (
  sceneStateId: string,
  application: PixiApp,
  recording: Recording,
  totalFrames: number,
): Promise<void> => {
  const { state } = getSceneExportContext(sceneStateId);
  const { width, height } = application.canvas as HTMLCanvasElement;
  const config = await findVideoConfig(
    width,
    height,
    calcVideoBitrate(width, height),
  );
  if (!config) {
    await recordVideo(sceneStateId, application, recording);
    return;
  }

  const video = await encodeVideo(
    sceneStateId,
    application,
    recording,
    totalFrames,
    config,
  );
  const url = URL.createObjectURL(video);
  try {
    downloadUrl(`${state.name}.mp4`, url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

const encodeVideo = async (
  sceneStateId: string,
  application: PixiApp,
  recording: Recording,
  totalFrames: number,
  config: VideoConfig,
): Promise<Blob> => {
  const encoder = new FrameEncoder(application.canvas, config);
  try {
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      await addFrame(sceneStateId, recording, frameIndex);
      await encoder.addFrame();
      console.log(
        `[export] ${sceneStateId} video frame ${frameIndex + 1}/${totalFrames} finished`,
      );
    }
    return await encoder.finish();
  } finally {
    encoder.close();
  }
};

/** For browsers that can't encode frame by frame. A slow computer leaves some of them out. */
const recordVideo = async (
  sceneStateId: string,
  application: PixiApp,
  recording: Recording,
): Promise<void> => {
  const { state } = getSceneExportContext(sceneStateId);
  const canvas = application.canvas as HTMLCanvasElement;

  if (!canvas.captureStream) {
    throw new Error("Canvas stream capture is not supported in this browser.");
  }

  const { mimeType, extension } = resolveVideoMimeType();
  const videoBitsPerSecond = calcVideoBitrate(state.width, state.height);
  const options = { mimeType, videoBitsPerSecond };

  // The progress is by time and not by frame then.
  DataStore.getInstance().setStore(
    `instances.${sceneStateId}.exportFormat`,
    "recording",
  );
  // Before this the canvas shows something else, which would be the first frame of the video.
  await addFrame(sceneStateId, recording, 0);
  const stream = canvas.captureStream(FRAME_RATE);

  let videoBlob: Blob;
  try {
    // The first recorders of a visit can take seconds to get ready, the next ones hardly any time. The video
    // would have as much of its first frame standing still.
    const readyBy = performance.now() + WARM_UP_MS;
    let recorder = await startRecorder(stream, options);
    while (recorder.leadMs > GOOD_LEAD_MS && performance.now() < readyBy) {
      await recorder.stop();
      recorder = await startRecorder(stream, options);
    }
    const finished = recording.followScene();
    setPlaying(true);
    await finished;
    console.log(`[export] ${sceneStateId} video loop finished`);
    const recorded = await recorder.stop();
    // Without its duration and an index, a browser can't go to its end.
    videoBlob = (await finishWebm(recorded).catch(() => null)) ?? recorded;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }

  const url = URL.createObjectURL(videoBlob);
  try {
    downloadUrl(`${state.name}.${extension}`, url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

const saveGif = async (
  sceneStateId: string,
  application: PixiApp,
  recording: Recording,
  totalFrames: number,
): Promise<void> => {
  const { state } = getSceneExportContext(sceneStateId);
  const canvas = application.canvas as HTMLCanvasElement;

  const gif = new GIF({
    workers: 2,
    quality: 10,
    width: state.width,
    height: state.height,
    workerScript: gifWorkerUrl,
  });

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    await addFrame(sceneStateId, recording, frameIndex);
    gif.addFrame(canvas, {
      copy: true,
      delay: 1000 / FRAME_RATE,
    });
    console.log(
      `[export] ${sceneStateId} gif frame ${frameIndex + 1}/${totalFrames} finished`,
    );
  }

  const gifBlob = await new Promise<Blob>((resolve, reject) => {
    gif.on("finished", (blob: Blob) => resolve(blob));
    gif.on("abort", () => reject(new Error("GIF rendering was aborted")));
    gif.render();
  });

  const url = URL.createObjectURL(gifBlob);
  try {
    downloadUrl(`${state.name}.gif`, url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

const runExport = async (
  sceneStateId: string,
  format: ExportFormat,
): Promise<void> => {
  if (activeExport) {
    return activeExport;
  }

  activeExport = (async () => {
    const { state, application } = getSceneExportContext(sceneStateId);
    const previousPlaying =
      (DataStore.getInstance().getStore("instances.editorScene.playing") as
        | boolean
        | null) ?? false;
    const previousElapsedTime =
      (DataStore.getInstance().getStore("instances.editorScene.elapsedTime") as
        | number
        | null) ?? 0;
    const totalFrames = Math.max(1, Math.round(state.duration * FRAME_RATE));

    setPlaying(false);
    DataStore.getInstance().setStore(
      `instances.${sceneStateId}.exporting`,
      true,
    );
    DataStore.getInstance().setStore(
      `instances.${sceneStateId}.exportFormat`,
      format,
    );
    DataStore.getInstance().setStore(
      `instances.${sceneStateId}.currentExportFrame`,
      0,
    );

    // Every export begins without trails and builds them up. Those of the preview wait.
    const recording = getPreview().startRecording();
    try {
      if (format === "mp4") {
        await saveVideo(sceneStateId, application, recording, totalFrames);
      } else if (format === "gif") {
        await saveGif(sceneStateId, application, recording, totalFrames);
      } else {
        const frames: ExportedFrame[] = [];
        for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
          await addFrame(sceneStateId, recording, frameIndex);
          frames.push({
            filename: `frame_${(frameIndex + 1).toString().padStart(4, "0")}.png`,
            content: await toPng(recording.toCanvas()),
          });
          console.log(
            `[export] ${sceneStateId} zip frame ${frameIndex + 1}/${totalFrames} finished`,
          );
        }
        await saveFramesZip(sceneStateId, frames);
      }
    } finally {
      setPlaying(false);
      DataStore.getInstance().setStore(
        "instances.editorScene.elapsedTime",
        previousElapsedTime,
      );
      // The viewer takes the time over at the next tick, and would play on from the end of the export without it.
      await getPreview().nextTick();
      setPlaying(previousPlaying);
      // So that the trails of the preview get nothing that only the export was to show.
      await getPreview().nextTick();
      await waitForVideos();
      recording.end();
      DataStore.getInstance().setStore(
        `instances.${sceneStateId}.exporting`,
        false,
      );
      DataStore.getInstance().setStore(
        `instances.${sceneStateId}.currentExportFrame`,
        0,
      );
      activeExport = null;
    }
  })();

  return activeExport;
};

/** What the preview shows, with its trails, and without changing it. */
export const exportFrame = async (sceneStateId: string): Promise<void> => {
  const { state } = getSceneExportContext(sceneStateId);
  const url = URL.createObjectURL(await toPng(getPreview().toCanvas()));
  try {
    downloadUrl(`${state.name}.png`, url);
  } finally {
    URL.revokeObjectURL(url);
  }
  console.log(`[export] ${sceneStateId} single frame finished`);
};

export const exportSequence = async (
  sceneStateId: string,
  format: ExportFormat,
): Promise<void> => {
  await runExport(sceneStateId, format);
};
