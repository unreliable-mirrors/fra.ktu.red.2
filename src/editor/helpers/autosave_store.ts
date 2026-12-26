import { SceneState } from "fra.ktu.red-component";

/**
 * Where the autosave lives: an IndexedDB database with two stores.
 *
 * - `sessions`: the scenes, one for each time that the editor was opened or a file was started.
 *   The scene is JSON as in a .red file, but with `assets` empty.
 * - `media`: the content of `assets`, once for all sessions, by the hash that the scene uses.
 *
 * Every save is one transaction: all of it is stored, or nothing.
 *
 * What is older or newer is decided by `order`, not by the date, as clocks get corrected and two
 * saves can have the same time. Each save gets a higher one than all before it, and at least its
 * date, so that it fits those that have only that. The highest is in localStorage too: a page
 * that is closed has no time to read the database, where another tab may have saved.
 *
 * The browser may also drop a save of a page that goes away, even a committed one. So such a page
 * leaves its session in localStorage too, which waits for nothing, and so does the first edit after
 * a pause. New media go with it if they fit. See `leaveBehind` and `takeIn`.
 */
const DATABASE = "fraktured-autosave";

type SessionRecord = {
  id: string;
  /** Null for one brought over from localStorage that had no date. */
  savedAt: number | null;
  scene: string;
  assets: string[];
  /** Missing in what was stored before there was one: then the date counts. */
  order?: number;
  /** The sessions that its tab could restore: other tabs leave them alone. */
  offered?: string[];
};

export type SessionInfo = { id: string; savedAt: number | null };

/** A scene as it was at one moment. The media are the strings of the scene, not copies. */
export type Snapshot = SessionInfo & {
  scene: string;
  assets: Record<string, string>;
  /** The sessions that its tab can restore. */
  offered: string[];
  /** Where it belongs: given when it is stored, or before for one that isn't new. */
  order?: number;
  /** Everything was handed to the browser. */
  committed: boolean;
};

export const takeSnapshot = (
  id: string,
  savedAt: number | null,
  scene: SceneState,
  offered: string[] = [],
): Snapshot => ({
  id,
  savedAt,
  scene: JSON.stringify({ ...scene, assets: {} }),
  assets: { ...scene.assets },
  offered,
  committed: false,
});

let opening: Promise<IDBDatabase> | null = null;
let database: IDBDatabase | null = null;

const forget = () => {
  opening = null;
  database = null;
};

const open = (): Promise<IDBDatabase> => {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("sessions", { keyPath: "id" });
      request.result.createObjectStore("media");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      database = request.result;
      // The browser closed it, for example because the site's data was cleared.
      database.onclose = forget;
      // A newer version of the editor in another tab needs it.
      database.onversionchange = () => {
        database?.close();
        forget();
      };
      resolve(database);
    };
  }).catch((error) => {
    forget();
    throw error;
  });
  return opening;
};

const begin = (db: IDBDatabase, mode: IDBTransactionMode): IDBTransaction => {
  try {
    return db.transaction(["sessions", "media"], mode);
  } catch (error) {
    forget(); // Closed in the meantime: the next one opens it again.
    throw error;
  }
};

const result = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("The autosave was aborted"));
  });

const abort = (transaction?: IDBTransaction) => {
  try {
    transaction?.abort();
  } catch {
    // It is over already.
  }
};

const orderOf = ({ order, savedAt }: SessionRecord) => order ?? savedAt ?? 0;

const newestFirst = (a: SessionRecord, b: SessionRecord) =>
  orderOf(b) - orderOf(a);

/** The highest order that this tab gave or saw. */
let highest = 0;
const HIGHEST_KEY = "autosaveOrder";

const notice = (records: SessionRecord[]) => {
  highest = Math.max(highest, ...records.map(orderOf));
};

const nextOrder = (savedAt: number | null): number => {
  try {
    const shared = Number(window.localStorage.getItem(HIGHEST_KEY)) || 0;
    highest = Math.max(highest, shared);
  } catch {
    // Not allowed: what this tab knows has to do.
  }
  highest = Math.max(highest + 1, savedAt ?? 0);
  try {
    window.localStorage.setItem(HIGHEST_KEY, String(highest));
  } catch {
    // As above, or it is full.
  }
  return highest;
};

const isWhole = (stored: ReadonlySet<string>) => (record: SessionRecord) =>
  record.assets.every((hash) => stored.has(hash));

const recordOf = (snapshot: Snapshot): SessionRecord => {
  const { id, savedAt, scene, offered } = snapshot;
  // The same one if it is stored twice.
  const order = (snapshot.order ??= nextOrder(savedAt));
  return { id, savedAt, scene, assets: Object.keys(snapshot.assets), order, offered };
};

const put = (transaction: IDBTransaction, snapshot: Snapshot, media: string[]) => {
  for (const hash of media) {
    transaction.objectStore("media").put(snapshot.assets[hash], hash);
  }
  transaction.objectStore("sessions").put(recordOf(snapshot));
  transaction.commit();
  snapshot.committed = true;
};

/** In localStorage, followed by the id of the session. */
const LEFT_KEY = "autosaveLeft:";
type Left = SessionRecord & {
  /** Those that may not be in the database, by hash. */
  media: Record<string, string>;
};
/** More never fits, and trying takes time. */
const LEFT_MAX = 5_242_880;
/** By session, the order of what this page left. */
const left = new Map<string, number>();

/**
 * For a page that is or may be going away: keeps the snapshot in localStorage until it is stored. `stored`
 * are the media that this session saved before.
 */
export function leaveBehind(
  snapshot: Snapshot,
  stored: ReadonlySet<string>,
): void {
  const record = recordOf(snapshot);
  // A page that is closed is hidden first.
  if ((left.get(snapshot.id) ?? -1) >= record.order!) {
    return;
  }
  const added = Object.entries(snapshot.assets).filter(
    ([hash]) => !stored.has(hash),
  );
  const size = added.reduce((sum, [, content]) => sum + content.length, 0);
  // Without them it still counts if the database gets them in time.
  const tries = size < LEFT_MAX ? [Object.fromEntries(added), {}] : [{}];
  for (const media of tries) {
    try {
      const text = JSON.stringify({ ...record, media } satisfies Left);
      window.localStorage.setItem(LEFT_KEY + snapshot.id, text);
      left.set(snapshot.id, record.order!);
      return;
    } catch {
      // Full, or not allowed: then it depends on the database alone.
    }
  }
}

/** The page is still there, and the database has the snapshot. A newer one that was left stays. */
export function forgetLeft({ id, order }: Snapshot): void {
  if (left.has(id) && left.get(id)! <= order!) {
    window.localStorage.removeItem(LEFT_KEY + id);
    left.delete(id);
  }
}

const parseLeft = (text: string): Left | null => {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed?.assets) ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * Moves what closed pages left behind into the database, if it is newer than what they stored
 * there. One with media that are in neither place is dropped: the save before it stays.
 */
export async function takeIn(): Promise<void> {
  const found = Object.entries(window.localStorage).filter(([key]) =>
    key.startsWith(LEFT_KEY),
  );
  if (found.length === 0) {
    return;
  }
  // It waits for the last saves of those pages, if they are still on their way.
  const transaction = begin(await open(), "readwrite");
  const done = finished(transaction);
  const sessions = transaction.objectStore("sessions");
  const mediaStore = transaction.objectStore("media");
  const write = async () => {
    const [records, stored] = await Promise.all([
      result(sessions.getAll() as IDBRequest<SessionRecord[]>),
      result(mediaStore.getAllKeys() as IDBRequest<string[]>),
    ]);
    for (const [, text] of found) {
      const parsed = parseLeft(text);
      if (!parsed) {
        continue;
      }
      const { media, ...record } = parsed;
      const before = records.find(({ id }) => id === record.id);
      const isNewer = !before || orderOf(record) > orderOf(before);
      const there = new Set([...stored, ...Object.keys(media)]);
      if (isNewer && isWhole(there)(record)) {
        Object.entries(media).forEach(([hash, content]) =>
          mediaStore.put(content, hash),
        );
        sessions.put(record);
      }
    }
  };
  await Promise.all([done, write()]);
  for (const [key, text] of found) {
    // Unless its page, which is still there, left another one in the meantime.
    if (window.localStorage.getItem(key) === text) {
      window.localStorage.removeItem(key);
    }
  }
}

/**
 * Stores the snapshot, and removes what isn't needed any more: all sessions but this one, those
 * that this tab offers, and the newest of the others; and their media. The newest may belong to
 * another tab: one that isn't in `own`, those of this tab, goes first, and what it offers stays.
 */
export async function save(snapshot: Snapshot, own: string[]): Promise<void> {
  // Without waiting if possible: the transactions run in the order in which they begin.
  const transaction = begin(database ?? (await open()), "readwrite");
  const done = finished(transaction);
  const sessions = transaction.objectStore("sessions");
  const media = transaction.objectStore("media");

  const write = async () => {
    const [records, stored] = await Promise.all([
      result(sessions.getAll() as IDBRequest<SessionRecord[]>),
      result(media.getAllKeys() as IDBRequest<string[]>),
    ]);
    notice(records);
    const isStored = new Set(stored);
    const others = records
      .filter(({ id }) => id !== snapshot.id)
      .sort(newestFirst);
    const candidates = others
      .filter(({ id }) => !snapshot.offered.includes(id))
      .filter(isWhole(isStored));
    const newest =
      candidates.find(({ id }) => !own.includes(id)) ?? candidates[0];
    const isOther = newest && !own.includes(newest.id);
    const keep = [
      ...snapshot.offered,
      ...((isOther && newest.offered) || []),
    ];
    const kept = others.filter(
      (other) => other === newest || keep.includes(other.id),
    );
    const needed = new Set([
      ...Object.keys(snapshot.assets),
      ...kept.flatMap(({ assets }) => assets),
    ]);
    for (const other of others) {
      if (!kept.includes(other)) {
        sessions.delete(other.id);
      }
    }
    for (const hash of stored) {
      if (!needed.has(hash)) {
        media.delete(hash);
      }
    }
    put(
      transaction,
      snapshot,
      Object.keys(snapshot.assets).filter((hash) => !isStored.has(hash)),
    );
  };

  await Promise.all([
    done,
    write().catch((error) => {
      abort(transaction);
      throw error;
    }),
  ]);
}

/**
 * For a page that is going away: hands everything to the browser at once, without reading first.
 * `stored` are the media that this session saved before. Null if there is no database at hand.
 */
export function saveAtOnce(
  snapshot: Snapshot,
  stored: ReadonlySet<string>,
): Promise<void> | null {
  if (!database) {
    return null;
  }
  let transaction: IDBTransaction | undefined;
  try {
    transaction = begin(database, "readwrite");
    const done = finished(transaction);
    put(
      transaction,
      snapshot,
      Object.keys(snapshot.assets).filter((hash) => !stored.has(hash)),
    );
    return done;
  } catch (error) {
    abort(transaction);
    return Promise.reject(error);
  }
}

/**
 * The newest session, besides the one with the id `except`, of which nothing is missing: of those
 * in `own` if there is one, or else of all.
 */
export async function findNewest(
  except: string,
  own: string[],
): Promise<SessionInfo | null> {
  const transaction = begin(await open(), "readonly");
  const [records, stored] = await Promise.all([
    result(
      transaction.objectStore("sessions").getAll() as IDBRequest<
        SessionRecord[]
      >,
    ),
    result(
      transaction.objectStore("media").getAllKeys() as IDBRequest<string[]>,
    ),
  ]);
  notice(records);
  const whole = records
    .filter(({ id }) => id !== except)
    .filter(isWhole(new Set(stored)))
    .sort(newestFirst);
  const newest = whole.find(({ id }) => own.includes(id)) ?? whole[0];
  return newest ? { id: newest.id, savedAt: newest.savedAt } : null;
}

/** Null if the session, or a part of it, is gone. */
export async function load(id: string): Promise<SceneState | null> {
  const transaction = begin(await open(), "readonly");
  const record = await result(
    transaction.objectStore("sessions").get(id) as IDBRequest<
      SessionRecord | undefined
    >,
  );
  if (!record) {
    return null;
  }
  const media = transaction.objectStore("media");
  const contents = await Promise.all(
    record.assets.map(
      (hash) => result(media.get(hash)) as Promise<string | undefined>,
    ),
  );
  if (contents.includes(undefined)) {
    return null;
  }
  const scene = JSON.parse(record.scene) as SceneState;
  record.assets.forEach((hash, i) => (scene.assets[hash] = contents[i]!));
  return scene;
}
