import { DataStore, DisplayLayerState } from "fra.ktu.red-component";
import type { Sprite } from "pixi.js";
import { Cameras } from "./cameras";

/** A picture of 1920 by 1080 takes 0.3 to 0.6 MB. As PNG it takes 3 to 7, more than a page that is left can keep (ADR 0006). */
const QUALITY = 0.92;

/** The camera of a layer as it runs, with its stream in `srcObject`. Undefined while it gives no picture. */
export const runningCamera = (
  layerId: number,
): HTMLVideoElement | undefined => {
  const instances: { id: number; mainSprite?: Sprite }[] =
    DataStore.getInstance().getStore("instances.editorScene.layers") ?? [];
  const sprite = instances.find(({ id }) => id === layerId)?.mainSprite;
  const video = sprite?.texture?.source?.resource;
  return video instanceof HTMLVideoElement &&
    // When it is unplugged, the last picture stays.
    (video.srcObject as MediaStream | null)?.active &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.videoWidth > 0
    ? video
    : undefined;
};

/** Why there is no picture, or empty if there is one. */
export const whyNoPicture = (layer: DisplayLayerState): string => {
  if (runningCamera(layer.id)) {
    return "";
  }
  const cameras: Cameras | undefined =
    DataStore.getInstance().getStore("cameras");
  if (cameras?.allowed && cameras.list.length === 0) {
    return "No camera is connected";
  }
  if (cameras?.refused) {
    return "The camera is not allowed";
  }
  return "Waiting for the camera";
};

/** What the camera gives now, in its own size and as it comes, as a data URL. Undefined while it gives nothing. */
export const takePicture = (layerId: number): string | undefined => {
  const video = runningCamera(layerId);
  if (!video) {
    return undefined;
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d")!.drawImage(video, 0, 0);
  return canvas.toDataURL("image/jpeg", QUALITY);
};
