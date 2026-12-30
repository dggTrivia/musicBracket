import { migrateFallbacks } from "./migrations";
import type { LocalSource } from "./catalogStore";
import type { Catalog, HistoryEntry, Run, Settings } from "./types";
import { currentMatch } from "./engine";
function historySummary(entry: HistoryEntry): HistoryEntry {
  return {
    ...entry,
    full: entry.thumbnail ?? new Blob(),
    top: undefined,
    top8: undefined,
    summary: true,
  };
}
const database = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("musicbracket", 2);
  request.onupgradeneeded = () => {
    for (const name of ["runs", "history", "settings", "sources"])
      if (!request.result.objectStoreNames.contains(name))
        request.result.createObjectStore(name);
    const summaries = request.result.createObjectStore("history-summaries");
    const cursor = request.transaction!.objectStore("history").openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      summaries.put(historySummary(row.value), row.key);
      row.continue();
    };
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function readPreference<T>(key: string): Promise<T | undefined> {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("settings", "readonly");
    const req = tx.objectStore("settings").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function put(store: string, key: string, value: unknown) {
  const db = await database;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function remove(store: string, key: string) {
  const db = await database;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => {
      announce();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}
const changes =
  typeof window !== "undefined" && "BroadcastChannel" in window
    ? new BroadcastChannel("musicbracket-library")
    : null;
function announce() {
  changes?.postMessage("refresh");
}
export const storage = {
  subscribe(listener: () => void) {
    changes?.addEventListener("message", listener);
    return () => changes?.removeEventListener("message", listener);
  },
  library: async () => {
    const db = await database;
    return new Promise<{ runs: Run[]; history: HistoryEntry[] }>(
      (resolve, reject) => {
        const tx = db.transaction(
          ["runs", "history", "history-summaries"],
          "readwrite",
        );
        const store = tx.objectStore("runs");
        const runs = store.getAll();
        const history = tx.objectStore("history-summaries").getAll();
        let active: Run[] = [];
        history.onsuccess = () => {
          const archived = new Set(
            (history.result as HistoryEntry[]).map((entry) => entry.id),
          );
          active = (runs.result as Run[])
            .map((run) => {
              const migrated = migrateFallbacks(run);
              if (migrated !== run) store.put(migrated, migrated.id);
              return migrated;
            })
            .filter((run) => {
              if (!archived.has(run.id)) return true;
              store.delete(run.id);
              return false;
            });
          for (const entry of history.result as HistoryEntry[]) {
            if (!entry.result) continue;
            const result = migrateFallbacks(entry.result);
            if (result !== entry.result) {
              entry.result = result;
              tx.objectStore("history-summaries").put(
                historySummary(entry),
                entry.id,
              );
            }
          }
        };
        tx.oncomplete = () =>
          resolve({
            runs: active.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
            history: (history.result as HistoryEntry[]).sort((a, b) =>
              b.completedAt.localeCompare(a.completedAt),
            ),
          });
        tx.onabort = () => reject(tx.error);
      },
    );
  },
  saveRun: async (run: Run, { previous }: { previous?: Run } = {}) => {
    run = migrateFallbacks(run);
    const db = await database;
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["runs", "history"], "readwrite"),
        store = tx.objectStore("runs"),
        request = store.getAll(),
        archived = tx.objectStore("history").getKey(run.id);
      let failure: string | undefined;
      archived.onsuccess = () => {
        const list = request.result as Run[];
        const saved = list.find((r) => r.id === run.id);
        if (archived.result !== undefined || (previous && !saved)) {
          failure = "This run has already been finished or deleted.";
          tx.abort();
          return;
        }
        if (
          previous &&
          (saved?.updatedAt !== previous.updatedAt ||
            saved.picks.length !== previous.picks.length)
        ) {
          failure =
            "This run changed in another tab. Reopen it from Active runs.";
          tx.abort();
          return;
        }
        if (
          currentMatch(run) &&
          !list.some((r) => r.id === run.id && currentMatch(r)) &&
          list.filter((r) => currentMatch(r)).length >= 5
        ) {
          failure =
            "Five active runs are already saved. Finish or delete one before starting another.";
          tx.abort();
          return;
        }
        store.put(run, run.id);
      };
      tx.oncomplete = () => {
        announce();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(failure ? Error(failure) : tx.error);
    });
  },
  deleteRun: (id: string) => remove("runs", id),
  historyEntry: async (id: string) => {
    const db = await database;
    return new Promise<HistoryEntry>((resolve, reject) => {
      const tx = db.transaction("history");
      const request = tx.objectStore("history").get(id);
      request.onsuccess = () => {
        const entry = request.result as HistoryEntry | undefined;
        if (!entry) return reject(Error("Result no longer exists."));
        resolve(
          entry.result
            ? { ...entry, result: migrateFallbacks(entry.result) }
            : entry,
        );
      };
      request.onerror = () => reject(request.error);
    });
  },
  deleteHistory: async (id: string) => {
    const db = await database;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["history", "history-summaries"], "readwrite");
      tx.objectStore("history").delete(id);
      tx.objectStore("history-summaries").delete(id);
      tx.oncomplete = () => {
        announce();
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    });
  },
  clearBrackets: async () => {
    const db = await database;
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        ["runs", "history", "history-summaries"],
        "readwrite",
      );
      tx.objectStore("runs").clear();
      tx.objectStore("history").clear();
      tx.objectStore("history-summaries").clear();
      tx.oncomplete = () => {
        announce();
        resolve();
      };
      tx.onabort = () =>
        reject(tx.error ?? Error("Saved brackets could not be cleared."));
    });
  },
  archive: async (entry: HistoryEntry) => {
    const db = await database;
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(
        ["runs", "history", "history-summaries"],
        "readwrite",
      );
      const runs = tx.objectStore("runs");
      const request = runs.get(entry.id);
      let archived = false;
      request.onsuccess = () => {
        const saved = request.result as Run | undefined;
        if (!saved || currentMatch(saved)) return;
        if (entry.result && saved.updatedAt !== entry.result.updatedAt) return;
        archived = true;
        tx.objectStore("history").put(entry, entry.id);
        tx.objectStore("history-summaries").put(
          historySummary(entry),
          entry.id,
        );
        runs.delete(entry.id);
      };
      tx.oncomplete = () => {
        if (archived) announce();
        resolve(archived);
      };
      tx.onabort = () => reject(tx.error);
    });
  },
  settings: () => readPreference<Settings>("preferences"),
  additions: () => readPreference<Catalog>("additions"),
  saveAdditions: (c: Catalog) => put("settings", "additions", c),
  saveSettings: (s: Settings) => put("settings", "preferences", s),
  sources: async () => {
    const db = await database;
    return new Promise<Record<string, LocalSource>>((resolve, reject) => {
      const tx = db.transaction("sources");
      const os = tx.objectStore("sources");
      const keys = os.getAllKeys(),
        values = os.getAll();
      tx.oncomplete = () =>
        resolve(
          Object.fromEntries(values.result.map((v, i) => [keys.result[i], v])),
        );
      tx.onerror = () => reject(tx.error);
    });
  },
  saveSource: (id: string, s: LocalSource) => put("sources", id, s),
};
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
