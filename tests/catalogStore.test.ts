import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCollection, validateCatalog } from "../src/catalogStore";
import { storage } from "../src/storage";
import type { Catalog } from "../src/types";

const base: Catalog = {
  artists: [{ id: "artist", name: "Artist" }],
  albums: ["original", "extra"].map((id) => ({
    id,
    title: id,
    year: 2000,
    cover: "/record.svg",
    artistIds: ["artist"],
  })),
  songs: [
    {
      id: "track",
      title: "Track",
      artistIds: ["artist"],
      albumIds: ["original"],
      albumId: "original",
      quality: 65,
      popularity: 60,
      scoreSource: "Initial estimate",
      kind: "song",
    },
  ],
};

test("recover damaged catalog, migrate personal scores and keep legacy recording associations", async () => {
  let raw: string | null = "{";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => raw,
      removeItem: () => {
        raw = null;
      },
    },
  });
  const result = await loadCollection(base, {});
  assert.ok(result.warning);
  assert.deepEqual(result.catalog, base);
  assert.throws(() => validateCatalog({ ...base, songs: [null] as any }));
  const legacy = structuredClone(base);
  Object.assign(legacy.songs[0], {
    albumIds: ["original", "extra"],
    scoreSource: "Personal override",
    quality: 81.5,
    youtubeId: "abcdefghijk",
  });
  raw = JSON.stringify(legacy);
  const loaded = await loadCollection(base, {});
  assert.equal(loaded.warning, "");
  assert.equal(raw, null);
  const after = await loadCollection(base, await storage.sources());
  assert.equal(after.catalog.songs[0].quality, 81.5);
  assert.deepEqual(after.catalog.songs[0].albumIds, ["original", "extra"]);
  assert.equal(after.catalog.songs[0].youtubeId, "abcdefghijk");
  assert.equal((await storage.additions())?.artists.length, 0);
  assert.equal((await storage.additions())?.albums.length, 0);
});
