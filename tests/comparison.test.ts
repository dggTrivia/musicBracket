import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareRunChoices,
  createComparisonLink,
  packComparison,
  readComparisonPicks,
  splitComparisonLink,
  winningPath,
} from "../src/comparison.ts";
import {
  choose,
  currentMatch,
  makeDefinition,
  matchSongs,
} from "../src/engine.ts";
import { historyInsights } from "../src/historyInsights.ts";
import { readChallengeLink } from "../src/share.ts";
import type {
  BracketOptions,
  Definition,
  HistoryEntry,
  Run,
} from "../src/types.ts";

function definition(size: number, options: Partial<BracketOptions> = {}) {
  return makeDefinition(
    {
      artistId: "artist",
      albumIds: ["album"],
      includeInterludes: false,
      size,
      first: 2,
      second: 2,
      seed: 16,
      name: "Test bracket",
      randomness: 0,
      ...options,
    },
    Array.from({ length: size }, (_, index) => ({
      id: `song-${index}`,
      title: `Song ${index}`,
      albumId: "album",
      albumIds: ["album"],
      artistIds: ["artist"],
      kind: "song",
      quality: 100 - index,
      popularity: 100 - index,
      scoreSource: "Test",
    })),
    [
      {
        id: "album",
        title: "Album",
        artistIds: ["artist"],
        year: 2020,
        cover: "",
      },
    ],
    { id: "artist", name: "Artist" },
  );
}

function emptyRun(definition: Definition): Run {
  return { id: crypto.randomUUID(), definition, picks: [], updatedAt: "" };
}

function play(definition: Definition, index: 0 | -1) {
  let run = emptyRun(definition);
  let match = currentMatch(run);
  while (match) {
    run = choose(run, matchSongs(run, match).at(index)!.id);
    match = currentMatch(run);
  }
  return run;
}

function historyEntry(run: Run, completedAt: string): HistoryEntry {
  return {
    id: run.id,
    name: run.definition.options.name,
    artist: run.definition.artist.name,
    winner: winningPath(run)?.song.title ?? "",
    completedAt,
    entrantCount: run.definition.songs.length,
    full: new Blob(),
    result: run,
  };
}

test("a portable comparison retains the exact bracket and stays hidden until the replay is complete", async () => {
  const original = definition(15, { first: 4, second: 3, blind: true });
  const outbound = play(original, -1);
  const base = "http://musicbracket.localhost:19473/";
  const link = await createComparisonLink(outbound, base);
  const { challengeHash, comparison } = splitComparisonLink(new URL(link).hash);
  const incoming = await readChallengeLink(challengeHash);
  assert.deepEqual(incoming, JSON.parse(JSON.stringify(original)));
  assert.equal(splitComparisonLink(challengeHash).comparison, undefined);

  const friend = readComparisonPicks(incoming, comparison!);
  assert.equal(compareRunChoices({ ...emptyRun(incoming), friend }), undefined);
  assert.throws(() => packComparison(emptyRun(incoming)), /Finish the bracket/);
  const replay = play(incoming, -1);
  const identical = compareRunChoices({ ...replay, friend })!;
  assert.equal(identical.agreed, replay.picks.length);
  assert.equal(identical.identical, replay.picks.length);
  assert.equal(identical.yourWinner.id, identical.theirWinner.id);
  assert.deepEqual(identical.differences, []);

  const divergent = compareRunChoices({ ...play(incoming, 0), friend })!;
  assert.notEqual(divergent.yourWinner.id, divergent.theirWinner.id);
  assert.equal(divergent.agreed, 0);
  assert.ok(divergent.identical < replay.picks.length);
  assert.equal(divergent.differences[0].gap, divergent.championRound);
});

test("comparison validates slot choices and rejects noncanonical or incomplete payloads", () => {
  const original = definition(2);
  assert.throws(
    () => readComparisonPicks(original, ""),
    /invalid or incomplete/,
  );
  assert.throws(
    () => readComparisonPicks(original, "2.A"),
    /invalid or incomplete/,
  );
  assert.throws(() => readComparisonPicks(original, "1.C"), /do not match/);
  assert.throws(() => readComparisonPicks(original, "1.E"), /invalid/);
  assert.throws(() => readComparisonPicks(original, "1.AA"), /invalid/);
  assert.deepEqual(readComparisonPicks(original, "1.A"), {
    version: 1,
    choices: "A",
  });
});

test("comparison distinguishes second-chance brackets that play or skip their reset", () => {
  const original = definition(12, { mode: "secondChance" });
  const skippedReset = play(original, 0);
  const playedReset = play(original, -1);
  assert.equal(playedReset.picks.length, skippedReset.picks.length + 1);
  for (const run of [skippedReset, playedReset]) {
    const packed = packComparison(run);
    const friend = readComparisonPicks(original, `1.${packed.choices}`);
    const comparison = compareRunChoices({ ...run, friend })!;
    assert.equal(comparison.agreed, run.picks.length);
    assert.equal(comparison.identical, run.picks.length);
    assert.deepEqual(comparison.differences, []);
  }
  const different = compareRunChoices(
    playedReset,
    packComparison(skippedReset),
  )!;
  assert.equal(different.theirWinner.id, winningPath(skippedReset)?.song.id);
});

test("history counts completed brackets, picks and direct head-to-head wins", () => {
  const original = definition(2);
  const first = play(original, 0);
  const second = play(original, -1);
  const legacy = historyEntry(play(definition(8), 0), "2024-06-02");
  delete legacy.result;
  const group = play(definition(6, { first: 4 }), 0);
  const insight = historyInsights([
    historyEntry(first, "2024-05-30"),
    historyEntry(second, "2024-06-01"),
    legacy,
    historyEntry(group, "2024-06-02"),
  ]);
  assert.equal(insight.brackets, 4);
  assert.equal(insight.picks, 2 + group.picks.length);
  assert.deepEqual(insight.artists, [["Artist", 4]]);
  assert.deepEqual(insight.champions[0].wins, 2);
  const duel = insight.headToHead[0];
  assert.equal(duel.played, 3);
  assert.deepEqual(duel.tracks.map((track) => track.wins).sort(), [1, 2]);
  assert.equal(duel.latest.winner, winningPath(group)?.song.id);
  assert.equal(
    insight.headToHead.reduce((total, pair) => total + pair.played, 0),
    3,
  );
});

test("history credits only the played release and awards artist titles for a collaboration", () => {
  const original = definition(2);
  const artists = [
    { id: "artist", name: "One" },
    { id: "second", name: "Two" },
  ];
  original.artist = artists[0];
  original.artists = artists;
  original.songs[0].artistIds = ["artist", "second"];
  original.songs[0].albumIds = ["album", "compilation"];
  original.songs[1].artistIds = ["second"];
  original.songs[1].albumId = "other";
  original.songs[1].albumIds = ["other"];
  original.albums.push(
    {
      ...original.albums[0],
      id: "other",
      title: "Other album",
      artistIds: ["second"],
    },
    { ...original.albums[0], id: "compilation", title: "Compilation" },
  );

  const winner = choose(emptyRun(original), original.songs[0].id);
  const repeat = choose(emptyRun(original), original.songs[0].id);
  const alternate = choose(emptyRun(original), original.songs[1].id);
  const stats = historyInsights([
    historyEntry(winner, "2024-06-01"),
    historyEntry(repeat, "2024-06-02"),
    historyEntry(alternate, "2024-06-03"),
  ]);
  assert.deepEqual(stats.favoriteAlbums, [
    { id: "album", title: "Album", artist: "One", wins: 2 },
    { id: "other", title: "Other album", artist: "Two", wins: 1 },
  ]);
  assert.deepEqual(stats.artistChampions, [
    { id: "second", name: "Two", wins: 3 },
    { id: "artist", name: "One", wins: 2 },
  ]);

  const albumBracket = makeDefinition(
    {
      ...original.options,
      mode: "albums",
      albumIds: ["album", "other"],
      artistAlbums: { artist: ["album"], second: ["other"] },
    },
    original.songs,
    original.albums,
    original.artist,
    artists,
  );
  const albumWinner = choose(emptyRun(albumBracket), "album:album");
  assert.deepEqual(
    historyInsights([historyEntry(albumWinner, "2024-06-04")]).artistChampions,
    [{ id: "artist", name: "One", wins: 1 }],
  );
});

test("history ranks each run's biggest upset by its actual weighted score gap", () => {
  const original = definition(3, { first: 3 });
  const [one, two, three] = original.songs;
  Object.assign(one, { quality: 98, popularity: 10 });
  Object.assign(two, { quality: 80, popularity: 70 });
  Object.assign(three, { quality: 65, popularity: 90 });
  const weightedDefinition = (popularityWeight: number) => ({
    ...original,
    options: { ...original.options, popularityWeight },
  });
  const popularityRun = choose(emptyRun(weightedDefinition(100)), one.id);
  const qualityRun = choose(emptyRun(weightedDefinition(0)), three.id);
  const combinedRun = choose(emptyRun(weightedDefinition(25)), three.id);
  const expectedWin = choose(emptyRun(weightedDefinition(100)), three.id);
  const { upsets } = historyInsights([
    historyEntry(qualityRun, "2024-06-01"),
    historyEntry(combinedRun, "2024-06-02"),
    historyEntry(popularityRun, "2024-06-03"),
    historyEntry(expectedWin, "2024-06-04"),
  ]);
  assert.deepEqual(
    upsets.map(({ runId, winner, favorite, gap }) => [
      runId,
      winner.id,
      favorite.id,
      gap,
    ]),
    [
      [popularityRun.id, one.id, three.id, 80],
      [qualityRun.id, three.id, one.id, 33],
      [combinedRun.id, three.id, two.id, 6.25],
    ],
  );
});

test("the last played match wins the head-to-head recency tie within a completed run", () => {
  const original = definition(2, { mode: "secondChance" });
  const [upper, lower] = original.songs;
  const opener = choose(emptyRun(original), upper.id);
  const grandFinal = choose(opener, lower.id);
  const run = choose(grandFinal, lower.id);
  assert.equal(run.picks.length, 3);
  assert.notEqual(run.picks[0].songId, run.picks[2].songId);

  const stats = historyInsights([historyEntry(run, "2024-06-01")]);
  assert.equal(stats.headToHead[0].played, 3);
  assert.equal(stats.headToHead[0].latest.winner, run.picks[2].songId);
  assert.equal(stats.favoriteAlbums[0].wins, 3);
});
