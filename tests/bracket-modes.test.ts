import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bracketDecisionCount,
  bracketStages,
  choose,
  currentMatch,
  decisionCount,
  entrantNoun,
  entrantSourceId,
  entrantTitle,
  makeDefinition,
  matchSongs,
  outcomes,
  stageRemaining,
  undo,
  validateDefinition,
  visibleMatches,
} from "../src/engine.ts";
import {
  challengeSnapshot,
  createPortableChallengeLink,
  createResultLink,
  readChallengeLink,
  readResultLink,
  restoreResult,
  resultPicks,
} from "../src/share.ts";
import type {
  Album,
  BracketOptions,
  Definition,
  Run,
  Song,
} from "../src/types.ts";

const artist = { id: "artist", name: "Artist" };
const release = (id: string, title = id): Album => ({
  id,
  title,
  artistIds: [artist.id],
  year: 2000,
  cover: "/record.svg",
});
const track = (id: string, albumIds: string[], popularity = 80): Song => ({
  id,
  title: `Track ${id}`,
  albumId: albumIds[0],
  albumIds,
  artistIds: [artist.id],
  kind: "song",
  quality: 80,
  popularity,
  scoreSource: "Fixture",
});
const options: BracketOptions = {
  artistId: artist.id,
  albumIds: ["a", "b", "c", "singles"],
  includeInterludes: false,
  size: 0,
  first: 4,
  second: 3,
  randomness: 0,
  seed: 19,
  name: "Bracket fixture",
};
const start = (definition: Definition): Run => ({
  id: definition.id,
  definition,
  picks: [],
  updatedAt: definition.createdAt,
});
const base = "http://musicbracket.localhost:19473/";

test("album brackets seed distinct releases and freeze the track used to sample each album", async () => {
  const definition = makeDefinition(
    { ...options, mode: "albums", blind: true },
    [
      track("unavailable", ["a"], 100),
      { ...track("shared", ["a", "b"]), youtubeId: "abcdefghijk" },
      track("third", ["c"]),
      track("single", ["singles"]),
    ],
    [
      release("a", "First album"),
      release("b", "Another album"),
      release("c"),
      { ...release("singles"), singles: true },
    ],
    artist,
  );
  assert.deepEqual(
    definition.songs.map((song) => song.id),
    ["album:a", "album:b", "album:c"],
  );
  const sample = definition.songs[1];
  assert.equal(entrantSourceId(sample), "shared");
  assert.equal(sample.title, "Track shared");
  assert.equal(entrantTitle(definition, sample), "Another album");
  assert.equal(entrantNoun(definition, 3), "albums");
  assert.equal(definition.albums.length, 3);
  const snapshot = challengeSnapshot(definition, {
    shared: { primary: "lmnopqrstuv", start: 8 },
  });
  assert.equal(snapshot.songs[1].youtubeId, "lmnopqrstuv");
  assert.equal(snapshot.sharedSources?.[sample.id].start, 8);
  const url = await createPortableChallengeLink(snapshot, base);
  const replay = await readChallengeLink(new URL(url).hash);
  assert.equal(replay.options.blind, true);
  assert.deepEqual(replay.matches, definition.matches);
  assert.equal(entrantTitle(replay, replay.songs[1]), "Another album");

  let run = start(replay);
  while (currentMatch(run))
    run = choose(run, matchSongs(run, currentMatch(run)!)[0].id);
  const shared = await readResultLink(
    new URL(await createResultLink(run, "full", base)).hash,
  );
  assert.equal(resultPicks(shared.run), resultPicks(run));
});

const secondChance = (size: number) =>
  makeDefinition(
    { ...options, mode: "secondChance" },
    Array.from({ length: size }, (_, i) => track(`t${i}`, ["a"])),
    [release("a")],
    artist,
  );

test("second chance advances every song through two losses, including preliminary byes", () => {
  const byes = secondChance(5)
    .matches.filter((match) => match.round === 0 && match.slots.length === 1)
    .flatMap((match) =>
      match.slots.flatMap((slot) => ("songId" in slot ? [slot.songId] : [])),
    );
  assert.deepEqual(byes.sort(), ["t0", "t1", "t2"]);
  for (const count of Array.from({ length: 47 }, (_, i) => i + 2)) {
    for (const winReset of [false, true]) {
      const definition = secondChance(count);
      const losses = new Map(definition.songs.map((song) => [song.id, 0]));
      const stages = bracketStages(count, definition.options);
      assert.equal(validateDefinition(definition), definition);
      assert.equal(
        bracketDecisionCount(count, definition.options),
        2 * count - 1,
      );
      assert.equal(
        stages.reduce((sum, stage) => sum + stage.matches, 0),
        2 * count - 1,
      );
      assert.equal(stages.at(-1)?.optional, true);
      assert.ok(definition.matches.every((match) => match.slots.length <= 2));
      let run = start(definition);
      for (let match = currentMatch(run); match; match = currentMatch(run)) {
        const candidates = matchSongs(run, match);
        assert.equal(candidates.length, 2);
        assert.notEqual(candidates[0].id, candidates[1].id);
        assert.ok(candidates.every((song) => losses.get(song.id)! < 2));
        if (match.branch === "winners")
          assert.ok(candidates.every((song) => losses.get(song.id) === 0));
        if (match.branch === "losers" || match.branch === "reset")
          assert.ok(candidates.every((song) => losses.get(song.id) === 1));
        if (match.branch === "grandFinal")
          assert.deepEqual(
            candidates.map((song) => losses.get(song.id)),
            [0, 1],
          );
        const upper =
          match.branch === "grandFinal"
            ? Number(winReset)
            : (count + run.picks.length) % 2;
        const loser = candidates[1 - upper].id;
        losses.set(loser, losses.get(loser)! + 1);
        run = choose(run, candidates[upper].id);
      }
      const champion = outcomes(run)[definition.matches.at(-1)!.id];
      assert.ok(champion);
      assert.equal(losses.get(champion), Number(winReset));
      assert.ok(
        [...losses]
          .filter(([id]) => id !== champion)
          .every(([, loss]) => loss === 2),
      );
      assert.equal(run.picks.length, 2 * count - 2 + Number(winReset));
      assert.equal(decisionCount(definition, run), run.picks.length);
      assert.equal(
        visibleMatches(run).some((match) => match.branch === "reset"),
        winReset,
      );
      assert.ok(
        visibleMatches(run, 8).every(
          (match) => stageRemaining(definition, match.round) <= 8,
        ),
      );
    }
  }
});

test("undo and shared results preserve the optional grand final reset", async () => {
  const definition = secondChance(7);
  const snapshot = challengeSnapshot(definition, {});
  const replay = await readChallengeLink(
    new URL(await createPortableChallengeLink(snapshot, base)).hash,
  );
  assert.deepEqual(replay.matches, definition.matches);
  let beforeFinal = start(replay);
  for (
    let match = currentMatch(beforeFinal)!;
    match.branch !== "grandFinal";
    match = currentMatch(beforeFinal)!
  ) {
    beforeFinal = choose(beforeFinal, matchSongs(beforeFinal, match)[0].id);
  }
  const finalists = matchSongs(beforeFinal, currentMatch(beforeFinal)!);
  const straightWin = choose(beforeFinal, finalists[0].id);
  assert.equal(currentMatch(straightWin), undefined);
  const resetRun = choose(undo(straightWin), finalists[1].id);
  assert.equal(currentMatch(resetRun)?.branch, "reset");
  assert.throws(
    () => restoreResult(replay, resultPicks(resetRun)),
    /Incomplete result/,
  );
  const afterReset = choose(resetRun, finalists[1].id);
  assert.deepEqual(undo(afterReset).picks, resetRun.picks);
  for (const complete of [straightWin, afterReset]) {
    const restored = await readResultLink(
      new URL(await createResultLink(complete, "full", base)).hash,
    );
    assert.equal(resultPicks(restored.run), resultPicks(complete));
    assert.deepEqual(outcomes(restored.run), outcomes(complete));
  }
  const broken = structuredClone(replay);
  const loserMatch = broken.matches.find((match) => match.branch === "losers")!;
  loserMatch.slots[0] = { matchId: broken.matches[0].id };
  assert.throws(
    () => validateDefinition(broken),
    /Invalid second-chance progression/,
  );
});
