import { DataStore, SceneState } from "fra.ktu.red-component";
import {
  findNewest,
  load,
  save,
  saveAtOnce,
  SessionInfo,
  Snapshot,
  takeSnapshot,
} from "./autosave_store";
import { bringOverFromLocalStorage } from "./autosave_from_local_storage";

/** Edits within this time are saved together. */
const GATHER_MS = 500;
/** After a failure, edits try again only this often: a video that doesn't fit takes time to refuse. */
const RETRY_MS = 10_000;

/** In the DataStore as "autosave", for the history panel. */
export type AutosaveStatus = {
  /** What the history panel offers to restore. */
  restorable: SessionInfo | null;
  failed: boolean;
};

/** From opening the editor, or starting a file, until the next one. */
type Session = {
  id: string;
  /** When it was last stored; null if it never was. */
  savedAt: number | null;
  /** The media that were stored with it. */
  media: Set<string>;
  /** Something changed since the last snapshot, or that one couldn't be stored. */
  isDirty: boolean;
};

const newSession = (): Session => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  savedAt: null,
  media: new Set(),
  isDirty: false,
});

let session = newSession();
let timer: ReturnType<typeof setTimeout> | null = null;
/** The snapshots on their way to the database, oldest first. */
const saving = new Map<Snapshot, { session: Session; done: Promise<void> }>();

const status = (): AutosaveStatus =>
  DataStore.getInstance().getStore("autosave") ?? {
    restorable: null,
    failed: false,
  };

const setStatus = (change: Partial<AutosaveStatus>) =>
  DataStore.getInstance().setStore("autosave", { ...status(), ...change });

const setFailed = (failed: boolean) => {
  if (status().failed !== failed) {
    setStatus({ failed });
  }
};

const snapshotOf = (of: Session): Snapshot => {
  of.isDirty = false;
  return takeSnapshot(
    of.id,
    Date.now(),
    DataStore.getInstance().getStore("editorScene") as SceneState,
  );
};

/** Follows a save to its end. Never rejects. */
const follow = (
  snapshot: Snapshot,
  of: Session,
  stored: Promise<void>,
): Promise<void> => {
  const done = stored.then(
    () => {
      of.savedAt = snapshot.savedAt;
      of.media = new Set(Object.keys(snapshot.assets));
      setFailed(false);
    },
    (error) => {
      console.warn("The scene couldn't be autosaved:", error);
      of.isDirty = true;
      setFailed(true);
    },
  );
  const entry = { session: of, done };
  saving.set(snapshot, entry);
  return done.then(() => {
    // The same snapshot may have been sent once more, by a page that was hidden.
    if (saving.get(snapshot) === entry) {
      saving.delete(snapshot);
    }
  });
};

const start = (of: Session): Promise<void> => {
  const snapshot = snapshotOf(of);
  const offered = status().restorable;
  return follow(snapshot, of, save(snapshot, offered ? [offered.id] : []));
};

const stopTimer = () => {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
};

const onTimer = async () => {
  timer = null;
  if (saving.size > 0) {
    await settled();
  }
  if (session.isDirty && timer === null) {
    void start(session);
  }
};

const settled = () => Promise.all([...saving.values()].map(({ done }) => done));

/** After every edit, undo and redo. Returns at once: the scene is stored a moment later. */
export function scheduleAutosave(): void {
  session.isDirty = true;
  timer ??= setTimeout(onTimer, status().failed ? RETRY_MS : GATHER_MS);
}

/** Stores now what is waiting, and resolves when nothing is on its way any more. */
export async function flushAutosave(): Promise<void> {
  stopTimer();
  if (session.isDirty) {
    void start(session);
  }
  while (saving.size > 0) {
    await settled();
  }
}

/** Another scene is about to replace this one, which stays restorable if it was ever edited. */
export function startAutosaveSession(): void {
  stopTimer();
  const previous = session;
  session = newSession();
  if (previous.isDirty) {
    void start(previous);
  }
  void settled().then(() => {
    if (previous.savedAt !== null) {
      setStatus({
        restorable: { id: previous.id, savedAt: previous.savedAt },
      });
    }
  });
}

/** The page is hidden or closed, and may never run again. */
const onLeaving = () => {
  stopTimer();
  const unsent = [...saving].filter(([snapshot]) => !snapshot.committed);
  for (const [snapshot, { session: of }] of unsent) {
    const stored = saveAtOnce(snapshot, of.media);
    if (stored) {
      void follow(snapshot, of, stored);
    }
  }
  if (session.isDirty) {
    const snapshot = snapshotOf(session);
    void follow(
      snapshot,
      session,
      saveAtOnce(snapshot, session.media) ?? save(snapshot, []),
    );
  }
};

/** Once, when the editor opens. */
export async function startAutosave(): Promise<void> {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      onLeaving();
    }
  });
  window.addEventListener("pagehide", onLeaving);
  try {
    await bringOverFromLocalStorage();
  } catch (error) {
    console.warn("The last session couldn't be moved:", error);
    setFailed(true);
  }
  try {
    const restorable = await findNewest(session.id);
    // Unless a file was started in the meantime.
    if (!status().restorable) {
      setStatus({ restorable });
    }
  } catch (error) {
    console.warn("The autosave can't be used:", error);
    setFailed(true);
  }
}

/** The scene that the history panel offers, or null if it is gone. */
export async function loadRestorableSession(): Promise<SceneState | null> {
  const { restorable } = status();
  if (!restorable) {
    return null;
  }
  try {
    await flushAutosave();
    const scene = await load(restorable.id);
    if (!scene) {
      setStatus({ restorable: await findNewest(session.id) });
    }
    return scene;
  } catch (error) {
    console.warn("The last session couldn't be loaded:", error);
    return null;
  }
}
