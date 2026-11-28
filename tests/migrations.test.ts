import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateFallbacks } from "../src/migrations";
import type { Run } from "../src/types";
test("fallback migration preserves winners and only changes identified 70-point estimates", () => {
  const songs = [
    {
      id: "estimated",
      quality: 70,
      qualityEstimated: true,
      scoreSource: "Shared bracket",
    },
    { id: "legacy", quality: 70, scoreSource: "Quality: initial estimate" },
    { id: "verified", quality: 70, scoreSource: "RYM 3.50/5" },
    {
      id: "sparse",
      quality: 50,
      qualityEstimated: true,
      scoreSource: "Quality: initial estimate",
    },
    { id: "custom", quality: 70, scoreSource: "Personal override" },
  ];
  const run = {
    definition: { songs, matches: [{ id: "same" }] },
    picks: [{ songId: "estimated" }],
    updatedAt: "unchanged",
  } as unknown as Run;
  const migrated = migrateFallbacks(run);
  assert.deepEqual(
    migrated.definition.songs.map((s) => s.quality),
    [65, 65, 70, 50, 70],
  );
  assert.equal(migrated.picks, run.picks);
  assert.equal(migrated.definition.matches, run.definition.matches);
  assert.equal(migrated.updatedAt, run.updatedAt);
  assert.equal(migrateFallbacks(migrated), migrated);
});
