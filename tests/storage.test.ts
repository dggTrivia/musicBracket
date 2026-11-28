import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeDefinition, choose } from "../src/engine";
import type { Song, Run, HistoryEntry } from "../src/types";

test("existing IndexedDB history upgrades to lazy summaries and archives/deletes atomically", async () => {
  const tracks: Song[] = ["a", "b"].map((id) => ({
    id,
    title: id,
    artistIds: ["artist"],
    albumIds: ["album"],
    albumId: "album",
    kind: "song",
    quality: 70,
    popularity: 50,
    scoreSource: "Quality: initial estimate",
  }));
  const definition = makeDefinition(
    {
      artistId: "artist",
      albumIds: ["album"],
      includeInterludes: false,
      size: 0,
      first: 2,
      second: 2,
      randomness: 0,
      seed: 1,
      name: "Test",
    },
    tracks,
    [],
    { id: "artist", name: "Artist" },
  );
  const base: Run = {
    id: "active",
    definition,
    picks: [],
    updatedAt: "before",
  };
  const completed = choose({ ...base, id: "old" }, tracks[0].id);
  const old: HistoryEntry = {
    id: "old",
    name: "Old",
    artist: "Artist",
    winner: "a",
    completedAt: "2026-01-01",
    entrantCount: 2,
    full: new Blob(["original PNG"]),
    result: completed,
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("musicbracket", 1);
    r.onupgradeneeded = () => {
      for (const s of ["runs", "history", "settings", "sources"])
        r.result.createObjectStore(s);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["runs", "history"], "readwrite");
    tx.objectStore("runs").put(base, base.id);
    tx.objectStore("history").put(old, old.id);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  const { storage } = await import("../src/storage");
  let saved = await storage.library();
  assert.equal(saved.runs[0].definition.songs[0].quality, 65);
  assert.equal(saved.history[0].summary, true);
  assert.equal(saved.history[0].full.size, 0);
  const loaded = await storage.historyEntry("old");
  assert.equal(await loaded.full.text(), "original PNG");
  assert.equal(loaded.result!.definition.songs[0].quality, 65);
  const finished = choose(saved.runs[0], "a");
  await storage.saveRun(finished, { previous: saved.runs[0] });
  assert.equal(
    await storage.archive({ ...old, id: "active", result: finished }),
    true,
  );
  saved = await storage.library();
  assert.equal(saved.runs.length, 0);
  assert.equal(saved.history.length, 2);
  await storage.deleteHistory("old");
  await assert.rejects(storage.historyEntry("old"));
  await storage.clearBrackets();
  saved = await storage.library();
  assert.equal(saved.history.length, 0);
});
