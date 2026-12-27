import { DataStore } from "fra.ktu.red-component";

/** In the DataStore as "cameras", for the camera menus. */
export type Cameras = {
  list: { id: string; label: string }[];
  /** Until the user has allowed the camera, browsers hide the names, and mostly the ids too. */
  allowed: boolean;
  /** The user or the browser has said no. Not every browser can tell. */
  refused: boolean;
};

const CHECK_MS = 1000;

let following = false;

const isRefused = async (): Promise<boolean> => {
  try {
    const name = "camera" as PermissionName;
    return (await navigator.permissions.query({ name })).state === "denied";
  } catch {
    return false;
  }
};

/** Never asks for the camera, and never fails: without access or a camera API the list is empty. */
const readCameras = async (): Promise<Cameras> => {
  let inputs: MediaDeviceInfo[] = [];
  try {
    const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
    inputs = devices.filter((device) => device.kind === "videoinput");
  } catch (error) {
    console.warn("The cameras can't be listed:", error);
  }
  return {
    list: inputs
      .map(({ deviceId, label }, i) => ({
        id: deviceId,
        label: label || `Camera ${i + 1}`,
      }))
      // One without an id can't be chosen.
      .filter(({ id }) => id),
    allowed: inputs.every(({ label }) => label),
    refused: await isRefused(),
  };
};

const refresh = async () => {
  const cameras = await readCameras();
  const before = DataStore.getInstance().getStore("cameras");
  // A menu that is open closes when it is drawn again.
  if (JSON.stringify(cameras) !== JSON.stringify(before)) {
    DataStore.getInstance().setStore("cameras", cameras);
  }
};

/** Keeps the list up to date from now on. Every camera menu calls this. */
export function followCameras(): void {
  if (following) {
    return;
  }
  following = true;
  void refresh();
  navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
  // No event tells in every browser that the user has allowed the camera.
  setInterval(() => {
    const cameras: Cameras | undefined =
      DataStore.getInstance().getStore("cameras");
    if (!cameras?.allowed && document.querySelector("camera-select")) {
      void refresh();
    }
  }, CHECK_MS);
}
