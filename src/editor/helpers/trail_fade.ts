import { DataStore, type SceneState } from "fra.ktu.red-component";

/** The scene with what only the editor uses. The library leaves other fields as they are. */
export type EditorScene = SceneState & {
  /** The share of what trails keep that goes away per step of 1/30 second. Older files lack it. */
  trailFade?: number;
};

/** From 0, where trails stay for ever, to 1, where there are none. */
export const getTrailFade = (): number => {
  const fade: unknown = DataStore.getInstance().getStore(
    "editorScene.trailFade",
  );
  return typeof fade === "number" && fade > 0 ? Math.min(fade, 1) : 0;
};
