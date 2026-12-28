import {
  CameraLayerState,
  DataStore,
  DisplayLayerState,
  SceneState,
} from "fra.ktu.red-component";
import { executeCommand } from "../../ktu/helpers/commands_manager";
import {
  CameraToLayerCommand,
  type LastCamera,
} from "../commands/layers/camera_to_layer_command";
import { flushAutosave } from "./autosave";
import { runningCamera } from "./camera_picture";
import { finishWebm } from "./finish_webm";

/** A recording ends by itself after this. */
export const MOST_SECONDS = 60;
const CHECK_MS = 100;

/** VP8 first: every browser of today plays it, and it takes the least work while the scene is drawn too. */
const FORMATS = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];

/** Per second. So a minute takes up to 60 MB at 1920 by 1080 and above, and 19 MB at 640 by 480. */
const MOST_BITS = 8_000_000;
const LEAST_BITS = 2_500_000;
const calcBitrate = (width: number, height: number): number => {
  const share = (width * height) / (1920 * 1080);
  return Math.round(Math.max(MOST_BITS * Math.min(share, 1), LEAST_BITS));
};
/** Playing can start at a picture that is stored whole. Without this there is one every 100, and seeking takes longer. */
const WHOLE_PICTURE_MS = 1000;

/**
 * The first recorder of a visit can take more than a second to get ready, and then leaves out what the camera gave
 * meanwhile. So one that took longer than this is replaced by another, for some time at most.
 */
const GOOD_LEAD_MS = 250;
const WARM_UP_MS = 3000;

/** One that the browser can record, and play in a video layer. */
const findFormat = (): string | undefined =>
  typeof MediaRecorder === "undefined"
    ? undefined
    : FORMATS.find(
        (format) =>
          MediaRecorder.isTypeSupported(format) &&
          document.createElement("video").canPlayType(format) !== "",
      );

export const canRecord = (): boolean => findFormat() !== undefined;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const getScene = (): SceneState =>
  DataStore.getInstance().getStore("editorScene");

const isExporting = (): boolean =>
  DataStore.getInstance().getStore("instances.editorScene.exporting") === true;

/** By the id of the camera layer. */
const recordings = new Map<number, Recording>();
/** Recordings that aren't in the autosave yet, also those that are layers already. */
let unsaved = 0;

/** The browser asks whether to leave the page. */
const askBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

const setUnsaved = (count: number) => {
  unsaved = count;
  if (unsaved > 0) {
    window.addEventListener("beforeunload", askBeforeLeaving);
  } else {
    window.removeEventListener("beforeunload", askBeforeLeaving);
  }
};

/**
 * What the camera of a layer gives, without shaders and sound, until somebody ends it or the camera, its layer or the
 * time does. Then it becomes a layer, in the scene in which it began and in no other.
 */
class Recording {
  /** When it is a layer, or nothing came of it. Never fails. */
  readonly ended: Promise<void>;
  status: "starting" | "recording" | "saving" = "starting";
  private startedAt = performance.now();
  private readyBy = this.startedAt + WARM_UP_MS;
  private scene = getScene();
  private last: LastCamera;
  private chunks: Blob[] = [];
  private recorder: MediaRecorder;
  private onStop!: () => void;
  private timer: ReturnType<typeof setInterval>;

  constructor(
    layer: DisplayLayerState,
    /** The layer's own. */
    private source: MediaStreamTrack,
    /** Its copy, so that the last pictures don't depend on what the layer does with its own. */
    private track: MediaStreamTrack,
    private bitrate: number,
  ) {
    const position = this.scene.layers.findIndex(({ id }) => id === layer.id);
    this.last = { layer: layer as CameraLayerState, position };
    const stopped = new Promise<void>((resolve) => (this.onStop = resolve));
    this.recorder = this.startRecorder();
    this.timer = setInterval(() => this.check(), CHECK_MS);
    this.ended = stopped
      .then(() => this.becomeLayer())
      .catch((error) =>
        console.error("The recording of the camera is lost:", error),
      );
  }

  get layerName(): string {
    return this.last.layer.name;
  }

  /** So many whole ones. */
  get seconds(): number {
    return Math.floor((performance.now() - this.startedAt) / 1000);
  }

  private startRecorder(): MediaRecorder {
    const recorder = new MediaRecorder(new MediaStream([this.track]), {
      mimeType: findFormat(),
      videoBitsPerSecond: this.bitrate,
      // Not every browser knows it, and neither does TypeScript.
      videoKeyFrameIntervalDuration: WHOLE_PICTURE_MS,
    } as MediaRecorderOptions);
    const chunks: Blob[] = (this.chunks = []);
    const startedAt = (this.startedAt = performance.now());
    recorder.ondataavailable = ({ data }) => chunks.push(data);
    recorder.onerror = (event) =>
      console.warn("The recording of the camera ended early:", event);
    // Also after an error, and when the camera is gone.
    recorder.onstop = this.onStop;
    recorder.onstart = () => {
      if (this.status !== "starting") {
        return;
      }
      const now = performance.now();
      const isLate = now - startedAt > GOOD_LEAD_MS && now < this.readyBy;
      if (isLate && this.track.readyState === "live") {
        recorder.onstop = null;
        recorder.stop();
        this.recorder = this.startRecorder();
      } else {
        this.status = "recording";
      }
    };
    recorder.start();
    return recorder;
  }

  stop(): void {
    this.status = "saving";
    clearInterval(this.timer);
    if (this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
    this.track.stop();
  }

  private check(): void {
    const { layers } = getScene();
    const position = layers.findIndex(({ id }) => id === this.last.layer.id);
    if (position >= 0) {
      this.last = { layer: layers[position] as CameraLayerState, position };
    }
    if (
      position < 0 ||
      // Unplugged, or another camera was chosen.
      this.source.readyState === "ended" ||
      performance.now() - this.startedAt >= MOST_SECONDS * 1000
    ) {
      this.stop();
    }
  }

  private async becomeLayer(): Promise<void> {
    this.stop();
    const type = this.recorder.mimeType.split(";")[0];
    const recorded = new Blob(this.chunks, { type });
    const file = await finishWebm(recorded).catch((error) => {
      console.warn("The recording stays as the browser made it:", error);
      return recorded;
    });
    if (!file) {
      console.warn("The recording ended before the camera gave a picture.");
      return;
    }
    const content = await toDataUrl(file);
    // An export shows the scene as it was when it began.
    while (isExporting()) {
      await wait(CHECK_MS);
    }
    if (getScene() !== this.scene) {
      console.warn("The scene of the recording was replaced.");
      return;
    }
    const { layer } = this.last;
    executeCommand(
      new CameraToLayerCommand(layer.id, content, "recording", this.last),
    );
  }
}

export const isRecording = (): boolean => recordings.size > 0;

/** Undefined if the camera of this layer isn't recorded. */
export const recordingOf = (
  layerId: number,
): Readonly<Pick<Recording, "status" | "seconds">> | undefined =>
  recordings.get(layerId);

export type RunningRecording = Readonly<
  Pick<Recording, "status" | "seconds" | "layerName">
> & { layerId: number };

/** All of them, the oldest first, also those that are about to become a layer. */
export const runningRecordings = (): RunningRecording[] =>
  [...recordings].map(([layerId, { status, seconds, layerName }]) => ({
    layerId,
    layerName,
    status,
    seconds,
  }));

/** Does nothing while there is no picture, or the layer is recorded already. */
export const startRecording = (layer: DisplayLayerState): void => {
  const camera = runningCamera(layer.id);
  const track = (camera?.srcObject as MediaStream | undefined)
    ?.getVideoTracks()
    .find(({ readyState }) => readyState === "live");
  if (!camera || !track || !canRecord() || recordings.has(layer.id)) {
    return;
  }
  const { videoWidth, videoHeight } = camera;
  const copy = track.clone();
  let recording: Recording;
  try {
    const bitrate = calcBitrate(videoWidth, videoHeight);
    recording = new Recording(layer, track, copy, bitrate);
  } catch (error) {
    console.error("The camera can't be recorded:", error);
    copy.stop();
    return;
  }
  recordings.set(layer.id, recording);
  setUnsaved(unsaved + 1);
  void recording.ended
    .then(() => {
      recordings.delete(layer.id);
      return flushAutosave();
    })
    .finally(() => setUnsaved(unsaved - 1));
};

export const stopRecording = (layerId: number): void =>
  recordings.get(layerId)?.stop();

/** Ends all of them, and resolves when they are layers. */
export const endRecordings = async (): Promise<void> => {
  while (recordings.size > 0) {
    const all = [...recordings.values()];
    all.forEach((recording) => recording.stop());
    await Promise.all(all.map(({ ended }) => ended));
  }
};
