import { SceneState } from "fra.ktu.red-component";

/**
 * Where the autosave lives: an IndexedDB database with two stores.
 *
 * - `sessions`: the scenes, one for each time that the editor was opened or a file was started.
 *   The scene is JSON as in a .red file, but with `assets` empty.
 * - `media`: the content of `assets`, once for all sessions, by the hash that the scene uses.
 *
 * Every save is one transaction: all of it is stored, or nothing.
 */
const DATABASE = "fraktured-autosave";

type SessionRecord = {
  id: string;
  /** Null for one brought over from localStorage that had no date. */
  savedAt: number | null;
  scene: string;
  assets: string[];
};

export type SessionInfo = { id: string; savedAt: number | null };

/** A scene as it was at one moment. The media are the strings of the scene, not copies. */
export type Snapshot = SessionInfo & {
  scene: string;
  assets: Record<string, string>;
  /** From here on the browser finishes the save, even if the page is gone. */
  committed: boolean;
};

export const takeSnapshot = (
  id: string,
  savedAt: number | null,
  scene: SceneState,
): Snapshot => ({
  id,
  savedAt,
  scene: JSON.stringify({ ...scene, assets: {} }),
  assets: { ...scene.assets },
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

const newestFirst = (a: SessionInfo, b: SessionInfo) =>
  (b.savedAt ?? 0) - (a.savedAt ?? 0);

const put = (transaction: IDBTransaction, snapshot: Snapshot, media: string[]) => {
  for (const hash of media) {
    transaction.objectStore("media").put(snapshot.assets[hash], hash);
  }
  const { id, savedAt, scene } = snapshot;
  const record: SessionRecord = {
    id,
    savedAt,
    scene,
    assets: Object.keys(snapshot.assets),
  };
  transaction.objectStore("sessions").put(record);
  transaction.commit();
  snapshot.committed = true;
};

/**
 * Stores the snapshot, and removes what isn't needed any more: all sessions but this one, those in
 * `keep` and the newest of the others, which may belong to another tab; and their media.
 */
export async function save(snapshot: Snapshot, keep: string[]): Promise<void> {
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
    const others = records
      .filter(({ id }) => id !== snapshot.id)
      .sort(newestFirst);
    const newest = others.find(({ id }) => !keep.includes(id));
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
    const isStored = new Set(stored);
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

/** The newest session, besides the one with the id `except`, of which nothing is missing. */
export async function findNewest(except: string): Promise<SessionInfo | null> {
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
  const isStored = new Set(stored);
  const newest = records
    .sort(newestFirst)
    .find(
      ({ id, assets }) =>
        id !== except && assets.every((hash) => isStored.has(hash)),
    );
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
