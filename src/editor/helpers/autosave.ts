import { DataStore, SceneState } from "fra.ktu.red-component";
import {
  findNewest,
  forgetLeft,
  leaveBehind,
  load,
  save,
  saveAtOnce,
  SessionInfo,
  Snapshot,
  takeIn,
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
/** The ids of the earlier sessions of this tab, also from before a reload. */
let own: string[] = [];
const OWN_KEY = "autosaveSessions";
/** More than there are ever stored. */
const OWN_MAX = 20;
/** False until the database was asked for the session to offer. */
let isOfferKnown = false;
/** Resolves when the session before this one is offered, if it was ever edited. */
let offering: Promise<void> = Promise.resolve();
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

/** What the user can restore, or could in a moment. None of it may be removed. */
const offeredIds = (): string[] => {
  const { restorable } = status();
  const ids = new Set([...saving.values()].map(({ session }) => session.id));
  if (restorable) {
    ids.add(restorable.id);
  }
  if (!isOfferKnown) {
    own.forEach((id) => ids.add(id));
  }
  return [...ids];
};

const snapshotOf = (of: Session): Snapshot =>
  takeSnapshot(
    of.id,
    Date.now(),
    DataStore.getInstance().getStore("editorScene") as SceneState,
    offeredIds().filter((id) => id !== of.id),
  );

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
      forgetLeft(snapshot);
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
  of.isDirty = false;
  return follow(snapshot, of, save(snapshot, own));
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

/**
 * After every edit, undo and redo. Returns at once: the scene is stored a moment later. The first
 * edit after a pause is left in localStorage already, as a slow page that is closed may be stopped
 * without being told.
 */
export function scheduleAutosave(): void {
  session.isDirty = true;
  if (timer === null) {
    timer = setTimeout(onTimer, status().failed ? RETRY_MS : GATHER_MS);
    const edited = session;
    // When the edit is done: an undo announces itself first.
    queueMicrotask(() => {
      if (session === edited && session.isDirty) {
        leaveBehind(snapshotOf(session), session.media);
      }
    });
  }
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
  await offering;
}

/** Another scene is about to replace this one, which stays restorable if it was ever edited. */
export function startAutosaveSession(): void {
  stopTimer();
  const previous = session;
  session = newSession();
  if (previous.isDirty) {
    void start(previous);
  }
  own = [...own, previous.id].slice(-OWN_MAX);
  const offer = () => {
    if (previous.savedAt !== null) {
      setStatus({
        restorable: { id: previous.id, savedAt: previous.savedAt },
      });
    }
  };
  if (saving.size > 0) {
    offering = settled().then(offer);
  } else {
    offer();
  }
}

/**
 * The sessions of this tab from before a reload. While the page is open they aren't in
 * sessionStorage, as a duplicated tab gets a copy of that and would take them for its own.
 */
const takeOwn = (): string[] => {
  try {
    const ids = JSON.parse(window.sessionStorage.getItem(OWN_KEY) ?? "[]");
    window.sessionStorage.removeItem(OWN_KEY);
    return ids;
  } catch {
    return [];
  }
};

const leaveOwn = () => {
  try {
    const ids = JSON.stringify([...own, session.id]);
    window.sessionStorage.setItem(OWN_KEY, ids);
  } catch {
    // Then the newest session of all tabs is offered.
  }
};

/** The page is hidden or closed, and may never run again. */
const onLeaving = () => {
  stopTimer();
  // Also what is committed: the browser may still drop it.
  for (const [snapshot, { session: of }] of saving) {
    leaveBehind(snapshot, of.media);
  }
  const unsent = [...saving].filter(([snapshot]) => !snapshot.committed);
  for (const [snapshot, { session: of }] of unsent) {
    const stored = saveAtOnce(snapshot, of.media);
    if (stored) {
      void follow(snapshot, of, stored);
    }
  }
  if (session.isDirty) {
    const snapshot = snapshotOf(session);
    session.isDirty = false;
    leaveBehind(snapshot, session.media);
    void follow(
      snapshot,
      session,
      saveAtOnce(snapshot, session.media) ?? save(snapshot, own),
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
  window.addEventListener("pagehide", () => {
    leaveOwn();
    onLeaving();
  });
  // The page is back as it was, with its own list.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      takeOwn();
    }
  });
  own = [...takeOwn(), ...own];
  try {
    await takeIn();
    await bringOverFromLocalStorage(own);
  } catch (error) {
    console.warn("The last session couldn't be moved:", error);
    setFailed(true);
  }
  try {
    const restorable = await findNewest(session.id, own);
    isOfferKnown = true;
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
  try {
    // First: the scene that was just replaced may be on its way, and is the one to offer.
    await flushAutosave();
    const { restorable } = status();
    if (!restorable) {
      return null;
    }
    const scene = await load(restorable.id);
    if (!scene) {
      setStatus({ restorable: await findNewest(session.id, own) });
    }
    return scene;
  } catch (error) {
    console.warn("The last session couldn't be loaded:", error);
    return null;
  }
}
