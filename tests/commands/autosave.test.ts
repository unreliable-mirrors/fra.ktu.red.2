import { resetScene, savedScene, scene, store } from "./scene";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { SceneState } from "fra.ktu.red-component";
import {
  executeCommand,
  redoCommand,
  undoCommand,
} from "../../src/ktu/helpers/commands_manager";
import {
  type AutosaveStatus,
  flushAutosave,
  loadRestorableSession,
  startAutosave,
  startAutosaveSession,
} from "../../src/editor/helpers/autosave";
import { save, takeSnapshot } from "../../src/editor/helpers/autosave_store";
import { SetLayerFieldCommand } from "../../src/editor/commands/layers/set_layer_field_command";
import { LoadFileCommand } from "../../src/editor/commands/load_file_command";
import { NewStateCommand } from "../../src/editor/commands/new_state_command";
import { SetSceneFieldCommand } from "../../src/editor/commands/set_scene_field_command";
import { HistoryPanelComponent } from "../../src/editor/ui/panels/history_panel";

const DATABASE = "fraktured-autosave";

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** What is in the database, read past the code under test. */
async function stored() {
  if (!(await indexedDB.databases()).some(({ name }) => name === DATABASE)) {
    return { sessions: [], scenes: [], media: {} };
  }
  const db = await result(indexedDB.open(DATABASE, 1));
  const transaction = db.transaction(["sessions", "media"]);
  const [sessions, hashes, contents] = await Promise.all([
    result(transaction.objectStore("sessions").getAll()),
    result(transaction.objectStore("media").getAllKeys()),
    result(transaction.objectStore("media").getAll()),
  ]);
  db.close();
  const media = Object.fromEntries(
    hashes.map((hash, i) => [hash as string, contents[i] as string]),
  );
  const scenes = sessions
    .sort((a, b) => (b.order ?? b.savedAt) - (a.order ?? a.savedAt))
    .map(({ scene, assets }): SceneState => ({
      ...JSON.parse(scene),
      assets: Object.fromEntries(
        assets.map((hash: string) => [hash, media[hash]]),
      ),
    }));
  return { sessions, scenes, media };
}

const autosaved = async () => {
  await flushAutosave();
  return (await stored()).scenes[0];
};

const status = () => store.getStore("autosave") as AutosaveStatus | undefined;
const setPanX = (value: number) =>
  executeCommand(new SetLayerFieldCommand(2, "panX", value));
const loadFile = (content: string, layer = 2) =>
  executeCommand(
    new LoadFileCommand("editorScene", layer, "data:image/png;base64," + content),
  );

/** As if the page was opened again. */
async function reopen() {
  await flushAutosave();
  store.setStore("autosave", undefined);
  executeCommand(new NewStateCommand());
  await flushAutosave();
  store.setStore("autosave", undefined);
  await startAutosave();
}

/** The computer's clock, until the test ends. */
function setClock(now: () => number) {
  spies.push(spyOn(Date, "now").mockImplementation(now));
}

beforeAll(() => startAutosave());

beforeEach(async () => {
  resetScene();
  await flushAutosave();
  startAutosaveSession();
  await flushAutosave();
  await result(indexedDB.deleteDatabase(DATABASE));
  window.localStorage.clear();
  store.setStore("autosave", undefined);
});

const spies: { mockRestore(): void }[] = [];
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()));

describe("what is saved", () => {
  test("every edit saves the scene", async () => {
    setPanX(0.1);
    expect(await autosaved()).toEqual(savedScene());
    setPanX(0.2);
    expect(await autosaved()).toEqual(savedScene());
  });

  // Otherwise what was undone is back after closing the tab.
  test("undo saves the scene", async () => {
    setPanX(0.1);
    await flushAutosave();
    undoCommand();
    expect(await autosaved()).toEqual(savedScene());
  });

  // Otherwise what was redone is gone after closing the tab.
  test("redo saves the scene", async () => {
    setPanX(0.1);
    undoCommand();
    await flushAutosave();
    expect(await autosaved()).toEqual(savedScene());
    redoCommand();
    expect(await autosaved()).toEqual(savedScene());
  });

  test("the scene's name and duration are saved", async () => {
    executeCommand(new SetSceneFieldCommand("name", "other"));
    executeCommand(new SetSceneFieldCommand("duration", 2));
    expect(await autosaved()).toMatchObject({ name: "other", duration: 2 });
  });

  test("a save without an edit does nothing", async () => {
    undoCommand();
    redoCommand();
    await flushAutosave();
    expect((await stored()).sessions).toEqual([]);
  });
});

describe("gathering", () => {
  test("a dragged slider is one save, of the last value", async () => {
    const transactions = spyOn(IDBDatabase.prototype, "transaction");
    spies.push(transactions);
    for (let i = 1; i <= 50; i++) {
      setPanX(i / 100);
    }
    expect(transactions).not.toHaveBeenCalled();
    while (transactions.mock.calls.length === 0) {
      await Bun.sleep(10);
    }
    await flushAutosave();
    expect(transactions).toHaveBeenCalledTimes(1);
    expect((await stored()).scenes[0]).toEqual(savedScene());
  });

  test("a long drag is saved on the way", async () => {
    // It never rests, so without a save on the way this runs out of time.
    for (let i = 1; (await stored()).sessions.length === 0; i++) {
      setPanX(i / 100);
      await Bun.sleep(50);
    }
  });

  test("a page that goes away saves at once", async () => {
    await startAutosave();
    setPanX(0.1);
    const left = savedScene();
    window.dispatchEvent(new Event("pagehide"));
    // If it is saved only now, this is in it.
    scene().name = "too late";
    await flushAutosave();
    expect((await stored()).scenes[0]).toEqual(left);
  });

  test("and also what it was just about to save, with its picture", async () => {
    await startAutosave();
    loadFile("AAAA");
    const flushed = flushAutosave();
    setPanX(0.1);
    window.dispatchEvent(new Event("pagehide"));
    await flushed;
    expect((await stored()).scenes[0]).toEqual(savedScene());
  });
});

describe("a page that goes away while the browser drops its saves", () => {
  const leave = () => window.dispatchEvent(new Event("pagehide"));
  const left = () => Object.keys(window.localStorage).filter((key) => key.startsWith("autosaveLeft:"));
  /** Every save of a scene with this in it is undone by the browser. */
  const drop = (text = "") => {
    const put = IDBObjectStore.prototype.put;
    spies.push(
      spyOn(console, "warn").mockImplementation(() => {}),
      spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof put>
      ) {
        const request = put.apply(this, args);
        if (this.name === "sessions" && args[0].scene.includes(text)) {
          const { transaction } = this;
          spies.push(spyOn(transaction, "commit").mockImplementation(() => transaction.abort()));
        }
        return request;
      }),
    );
  };
  /** The next page, which knows only what is in the browser. */
  const nextPage = async () => {
    await Bun.sleep(20);
    spies.splice(0).forEach((spy) => spy.mockRestore());
    await startAutosave();
    return (await stored()).scenes[0];
  };

  test("keeps the first edit, with its picture", async () => {
    drop();
    loadFile("AAAA");
    leave();
    const expected = savedScene();
    await Bun.sleep(20);
    expect((await stored()).sessions).toEqual([]);
    expect(await nextPage()).toEqual(expected);
    expect(left()).toEqual([]);
  });

  test.each(["edit", "undo"])("keeps an %s after a pause, though the page is stopped without being told", async (last) => {
    if (last === "undo") {
      setPanX(0.1);
      await flushAutosave();
      undoCommand();
    } else {
      loadFile("AAAA");
    }
    // Nothing was sent to the database yet.
    const before = (await stored()).sessions.length;
    expect(before).toBe(last === "undo" ? 1 : 0);
    expect(await nextPage()).toEqual(savedScene());
  });

  test("keeps an edit before the database is open", async () => {
    spies.push(
      spyOn(console, "warn").mockImplementation(() => {}),
      spyOn(indexedDB, "open").mockImplementation(() => {
        throw new DOMException("gone", "AbortError");
      }),
    );
    setPanX(0.1);
    leave();
    expect(await nextPage()).toEqual(savedScene());
  });

  test("keeps an edit made while the one before was being saved, though that one ends well", async () => {
    drop("latest");
    loadFile("AAAA");
    const flushed = flushAutosave();
    executeCommand(new SetSceneFieldCommand("name", "latest"));
    leave();
    void flushed;
    await Bun.sleep(20);
    expect((await stored()).scenes[0]!.name).not.toBe("latest");
    expect(await nextPage()).toEqual(savedScene());
  });

  test("keeps the scene before it, if a picture fits nowhere", async () => {
    setPanX(0.1);
    const good = await autosaved();
    drop();
    const storage = window.localStorage;
    const small = {
      getItem: (key: string) => storage.getItem(key),
      setItem(key: string, value: string) {
        if (value.includes("AAAA")) {
          throw new DOMException("full", "QuotaExceededError");
        }
        storage.setItem(key, value);
      },
    };
    const use = (value: unknown) => Object.defineProperty(window, "localStorage", { value, configurable: true });
    use(small);
    spies.push({ mockRestore: () => use(storage) });
    loadFile("AAAA");
    leave();
    expect(Object.keys(storage).join()).toContain("autosaveLeft:");
    expect(await nextPage()).toEqual(good!);
    expect(left()).toEqual([]);
  });

  test("leaves nothing behind when it was only hidden", async () => {
    setPanX(0.1);
    leave();
    expect(left()).toHaveLength(1);
    await flushAutosave();
    expect(left()).toEqual([]);
  });

  test("doesn't bring back what is older than the database", async () => {
    drop();
    setPanX(0.1);
    leave();
    const [key] = left();
    const old = window.localStorage.getItem(key!)!;
    await Bun.sleep(20);
    spies.splice(0).forEach((spy) => spy.mockRestore());
    setPanX(0.2);
    await flushAutosave();
    window.localStorage.setItem(key!, old);
    window.localStorage.setItem("autosaveLeft:broken", "{");
    expect(await nextPage()).toEqual(savedScene());
    expect(left()).toEqual([]);
  });
});

describe("media", () => {
  test("are stored once, apart from the scene", async () => {
    const puts = spyOn(IDBObjectStore.prototype, "put");
    spies.push(puts);
    loadFile("AAAA", 2);
    loadFile("AAAA", 3);
    await flushAutosave();
    setPanX(0.1);
    await flushAutosave();
    setPanX(0.2);
    expect(await autosaved()).toEqual(savedScene());

    const { sessions, media } = await stored();
    expect(Object.values(media)).toEqual(["data:image/png;base64,AAAA"]);
    expect(JSON.stringify(sessions)).not.toContain("AAAA");
    expect(puts.mock.calls.filter(([value]) => typeof value === "string")).toHaveLength(1);
  });

  const clocks: Record<string, () => () => number> = {
    running: () => Date.now,
    // Sessions saved within the same millisecond.
    "standing still": () => () => 1_800_000_000_000,
    // Corrected again and again: every session seems older than the one before.
    "going back": () => {
      let now = 1_800_000_000_000;
      return () => (now -= 60_000);
    },
  };
  test.each(Object.keys(clocks))("are shared by two sessions, and go with the last one, with the clock %s", async (clock) => {
    setClock(clocks[clock]!());
    loadFile("AAAA");
    executeCommand(new NewStateCommand(savedScene()));
    setPanX(0.1);
    await flushAutosave();
    const both = await stored();
    expect(both.sessions).toHaveLength(2);
    expect(Object.keys(both.media)).toHaveLength(1);

    for (let i = 0; i < 3; i++) {
      executeCommand(new NewStateCommand());
      executeCommand(new SetSceneFieldCommand("name", "empty " + i));
      await flushAutosave();
    }
    const { scenes, media } = await stored();
    expect(scenes.map(({ name }) => name)).toEqual(["empty 2", "empty 1", "empty 0"]);
    expect(media).toEqual({});
  });

  test("that an undo took out of the scene are removed", async () => {
    loadFile("AAAA");
    await flushAutosave();
    undoCommand();
    await flushAutosave();
    expect((await stored()).media).toEqual({});
  });
});

describe("the last session", () => {
  test("is offered after opening the editor again, with its date", async () => {
    const from = Date.now();
    loadFile("AAAA");
    const before = savedScene();
    await reopen();
    expect(scene().layers).toHaveLength(1);
    expect(status()!.restorable!.savedAt).toBeWithin(from, Date.now() + 1);
    expect(await loadRestorableSession()).toEqual(before);
  });

  test("New File keeps the previous one restorable, also when edited just before", async () => {
    setPanX(0.1);
    const before = savedScene();
    executeCommand(new NewStateCommand());
    // At once: it may still be on its way to the database.
    expect(await loadRestorableSession()).toEqual(before);
    // Nothing was done in the new one: the offer stays.
    executeCommand(new NewStateCommand());
    expect(await loadRestorableSession()).toEqual(before);
  });

  test("Restore right after New File gives that file, not the one offered before", async () => {
    setPanX(0.1);
    executeCommand(new NewStateCommand());
    await flushAutosave();
    executeCommand(new SetSceneFieldCommand("name", "second"));
    executeCommand(new NewStateCommand());
    expect((await loadRestorableSession())!.name).toBe("second");
  });

  test("a file on its way to the database isn't removed by the next one", async () => {
    await save(takeSnapshot("other tab", Date.now() + 60_000, savedScene()), []);
    executeCommand(new SetSceneFieldCommand("name", "first"));
    executeCommand(new NewStateCommand());
    executeCommand(new SetSceneFieldCommand("name", "second"));
    expect((await loadRestorableSession())!.name).toBe("first");
  });

  test.each([0, -3_600_000])("is the one saved last, with the clock changed by %d ms", async (change) => {
    const start = Date.now();
    setClock(() => start);
    await save(takeSnapshot("z before", Date.now(), savedScene()), []);
    setClock(() => start + change);
    await save(takeSnapshot("a after", Date.now(), savedScene()), []);
    await save(takeSnapshot("m last", Date.now(), savedScene()), []);
    await startAutosave();
    expect(status()!.restorable!.id).toBe("m last");
  });

  test("is the one of the page that closed last, though it couldn't read what another tab stored", async () => {
    const start = Date.now();
    await startAutosave();
    setPanX(0.1);
    await flushAutosave();
    // Another tab saves more often, and the clock goes back.
    const theirs = (await stored()).sessions[0].order + 90_000;
    const other = { ...takeSnapshot("other tab", start, savedScene()), order: theirs };
    await save(other, []);
    window.localStorage.setItem("autosaveOrder", String(theirs));
    setClock(() => start - 3_600_000);
    setPanX(0.2);
    window.dispatchEvent(new Event("pagehide"));
    await flushAutosave();
    const { sessions } = await stored();
    expect(sessions).toHaveLength(2);
    expect(sessions[0].id).not.toBe("other tab");
    expect(sessions[0].order).toBe(theirs + 1);
  });

  test("is found by its date in a database from before there was an order", async () => {
    await save(takeSnapshot("any", 1, savedScene()), []);
    const db = await result(indexedDB.open(DATABASE, 1));
    const sessions = db.transaction("sessions", "readwrite").objectStore("sessions");
    const { order: _order, offered: _offered, ...old } = await result(sessions.get("any"));
    // The clock was ahead then, and is right by now.
    const future = Date.now() + 3_600_000;
    sessions.put({ ...old, id: "older", savedAt: future - 1 });
    await result(sessions.put({ ...old, id: "newer", savedAt: future }));
    await result(sessions.delete("any"));
    db.close();
    await startAutosave();
    expect(status()!.restorable).toEqual({ id: "newer", savedAt: future });
    setPanX(0.1);
    await flushAutosave();
    const { sessions: after } = await stored();
    expect(after.slice(1).map(({ id }) => id)).toEqual(["newer", "older"]);
    expect(after[0].savedAt).toBeLessThan(future);
  });

  test("a restored one is stored again, so that both stay within reach", async () => {
    const panel = HistoryPanelComponent({
      binding: "commandsQueue,redoQueue,autosave",
    }) as Element & { restoreSession(): Promise<void> };
    executeCommand(new SetSceneFieldCommand("name", "first"));
    executeCommand(new NewStateCommand());
    executeCommand(new SetSceneFieldCommand("name", "second"));
    await panel.restoreSession();
    expect(scene().name).toBe("first");
    await panel.restoreSession();
    expect(scene().name).toBe("second");
    await panel.restoreSession();
    expect(scene().name).toBe("first");
  });

  test("stays offered while the new one is edited", async () => {
    setPanX(0.1);
    const before = savedScene();
    await reopen();
    executeCommand(new SetSceneFieldCommand("name", "new"));
    expect(await loadRestorableSession()).toEqual(before);
    await reopen();
    expect((await loadRestorableSession())!.name).toBe("new");
  });

  test("with a missing picture isn't offered: the one before is", async () => {
    await save(takeSnapshot("whole", 1, savedScene()), []);
    await save(
      takeSnapshot("half", 2, { ...savedScene(), assets: { gone: "x" } }),
      [],
    );
    const db = await result(indexedDB.open(DATABASE, 1));
    await result(
      db.transaction("media", "readwrite").objectStore("media").delete("gone"),
    );
    db.close();
    await startAutosave();
    expect(status()!.restorable!.id).toBe("whole");
  });

  test("another tab's session is left alone", async () => {
    await save(takeSnapshot("other tab", Date.now(), savedScene()), []);
    for (let i = 1; i <= 3; i++) {
      setPanX(i / 10);
      await flushAutosave();
    }
    const ids = (await stored()).sessions.map(({ id }) => id);
    expect(ids).toHaveLength(2);
    expect(ids).toContain("other tab");
  });

  test("another tab's session stays after several files in this one", async () => {
    await save(takeSnapshot("other tab", Date.now(), savedScene()), []);
    for (const name of ["one", "two", "three", "four"]) {
      executeCommand(new SetSceneFieldCommand("name", name));
      await flushAutosave();
      executeCommand(new NewStateCommand());
    }
    expect((await stored()).sessions.map(({ id }) => id)).toContain("other tab");
    expect((await loadRestorableSession())!.name).toBe("four");
  });

  test("what another tab offers stays too", async () => {
    await save(takeSnapshot("its last", Date.now(), savedScene()), []);
    await save(takeSnapshot("its current", Date.now(), savedScene(), ["its last"]), []);
    setPanX(0.1);
    await flushAutosave();
    const ids = (await stored()).sessions.map(({ id }) => id);
    expect(ids).toHaveLength(3);
    expect(ids).toContain("its last");
  });

  test("of this tab is offered after a reload, not a newer one of another tab", async () => {
    executeCommand(new SetSceneFieldCommand("name", "mine"));
    await flushAutosave();
    const theirs = { ...savedScene(), name: "theirs" };
    await save(takeSnapshot("other tab", Date.now() + 1000, theirs), []);
    await reopen();
    expect((await loadRestorableSession())!.name).toBe("mine");
  });

  test("that another tab removed: the newest one is offered instead", async () => {
    await save(takeSnapshot("newest", 5, savedScene()), []);
    store.setStore("autosave", {
      restorable: { id: "gone", savedAt: 1 },
      failed: false,
    });
    expect(await loadRestorableSession()).toBeNull();
    expect(status()!.restorable).toEqual({ id: "newest", savedAt: 5 });
  });
});

describe("moving over from localStorage", () => {
  const named = (name: string) => ({ ...savedScene(), name });
  const current = (name: string, dataAt?: number) =>
    window.localStorage.setItem(
      "autosavedState",
      JSON.stringify({ data: named(name), dataAt }),
    );
  // JSON inside JSON.
  const last = (name: string, dataAt?: number) =>
    window.localStorage.setItem(
      "lastSessionState",
      JSON.stringify(JSON.stringify({ data: named(name), dataAt })),
    );

  test("the session that would have been offered, with its date and pictures", async () => {
    loadFile("AAAA");
    current("current", 2000);
    last("last", 1000);
    const expected = named("current");
    // What this test did itself is not to be found.
    await flushAutosave();
    await result(indexedDB.deleteDatabase(DATABASE));
    await startAutosave();
    expect(status()!.restorable!.savedAt).toBe(2000);
    expect(await loadRestorableSession()).toEqual(expected);
    expect(window.localStorage.getItem("autosavedState")).toBeNull();
    expect(window.localStorage.getItem("lastSessionState")).toBeNull();
  });

  test("only a last session, as JSON inside JSON", async () => {
    last("last", 1000);
    await startAutosave();
    expect(status()!.restorable!.savedAt).toBe(1000);
    expect((await loadRestorableSession())!.name).toBe("last");
    expect(window.localStorage.length).toBe(0);
  });

  test("a scene by itself, without a date", async () => {
    window.localStorage.setItem("lastSessionState", JSON.stringify(named("bare")));
    await startAutosave();
    expect(status()!.restorable!.savedAt).toBeNull();
    expect((await loadRestorableSession())!.name).toBe("bare");
  });

  test("what can't be read stays, and doesn't hide the other", async () => {
    window.localStorage.setItem("autosavedState", '{"data":{"name":"cut o');
    last("last", 1000);
    await startAutosave();
    expect((await loadRestorableSession())!.name).toBe("last");
    expect(window.localStorage.getItem("autosavedState")).not.toBeNull();
    expect(window.localStorage.getItem("lastSessionState")).toBeNull();
  });

  test("it stays there if it can't be stored", async () => {
    current("current", 2000);
    last("last", 1000);
    spies.push(
      spyOn(console, "warn").mockImplementation(() => {}),
      spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      }),
    );
    await startAutosave();
    expect(window.localStorage.length).toBe(2);
    expect(status()!.failed).toBe(true);

    spies.splice(0).forEach((spy) => spy.mockRestore());
    await startAutosave();
    expect((await loadRestorableSession())!.name).toBe("current");
    expect(window.localStorage.length).toBe(0);
  });

  test("a newer session in the database is the one offered", async () => {
    await save(takeSnapshot("newer", 3000, named("newer")), []);
    current("current", 2000);
    await startAutosave();
    expect((await loadRestorableSession())!.name).toBe("newer");
  });
});

describe("when storing fails", () => {
  const full = () => {
    const put = IDBObjectStore.prototype.put;
    spies.push(
      spyOn(console, "warn").mockImplementation(() => {}),
      // As a full disk: a scene still fits, a picture doesn't.
      spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof put>
      ) {
        if (this.name === "media") {
          throw new DOMException("full", "QuotaExceededError");
        }
        return put.apply(this, args);
      }),
    );
  };

  test("the edit goes through, and the last good save stays", async () => {
    setPanX(0.1);
    const good = await autosaved();
    full();
    loadFile("AAAA");
    expect(Object.keys(scene().assets)).toHaveLength(1);
    expect(await autosaved()).toEqual(good);
    expect(status()!.failed).toBe(true);
  });

  test("the panel says so once, and stops when it works again", async () => {
    const panel = HistoryPanelComponent({
      binding: "commandsQueue,redoQueue,autosave",
    });
    document.body.appendChild(panel);
    const notices = () => panel.querySelectorAll(".autosave-failed").length;
    setPanX(0.1);
    await flushAutosave();
    expect(notices()).toBe(0);
    full();
    loadFile("AAAA");
    await flushAutosave();
    setPanX(0.2);
    await flushAutosave();
    expect(notices()).toBe(1);
    spies.splice(0).forEach((spy) => spy.mockRestore());
    setPanX(0.3);
    await flushAutosave();
    expect(notices()).toBe(0);
    expect(await autosaved()).toEqual(savedScene());
    panel.remove();
  });

  test("without a database the editor works, and says it at the start", async () => {
    spies.push(
      spyOn(console, "warn").mockImplementation(() => {}),
      spyOn(indexedDB, "open").mockImplementation(() => {
        throw new DOMException("no", "SecurityError");
      }),
    );
    await startAutosave();
    expect(status()).toEqual({ restorable: null, failed: true });
    setPanX(0.1);
    await flushAutosave();
    executeCommand(new NewStateCommand());
    expect(scene().layers).toHaveLength(1);
    expect(await loadRestorableSession()).toBeNull();
  });
});
