import { SceneState } from "fra.ktu.red-component";
import { save, takeSnapshot } from "./autosave_store";

/** Where the autosave was before IndexedDB, the newer one first. */
const KEYS = ["autosavedState", "lastSessionState"];

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Reads `{ data, dataAt }`, the same as JSON inside JSON, or a scene by itself. */
const read = (
  text: string,
): { scene: SceneState; savedAt: number | null } | null => {
  let saved: any = parse(text);
  if (typeof saved === "string") {
    saved = parse(saved);
  }
  const scene = saved?.data ?? saved;
  if (!Array.isArray(scene?.layers)) {
    return null;
  }
  return {
    scene,
    savedAt: typeof saved.dataAt === "number" ? saved.dataAt : null,
  };
};

/**
 * Moves the session that would have been offered. Only when it is safely stored it is removed
 * from localStorage; what can't be read stays there.
 */
export async function bringOverFromLocalStorage(): Promise<void> {
  const found = KEYS.map((key) => {
    const text = window.localStorage.getItem(key);
    return { key, text, session: text === null ? null : read(text) };
  }).filter(({ session }) => session !== null);
  if (found.length === 0) {
    return;
  }

  const { scene, savedAt } = found[0].session!;
  // The same id if this is interrupted and done again.
  await save(takeSnapshot(`localStorage-${savedAt}`, savedAt, scene), []);

  for (const { key, text } of found) {
    // An older version of the editor in another tab may have saved since.
    if (window.localStorage.getItem(key) === text) {
      window.localStorage.removeItem(key);
    }
  }
}
