import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { createParty, partyRoom } from "../server/party.ts";
import { sqlitePartyDatabase } from "../server/party-local.mjs";
import {
  choose,
  currentMatch,
  makeDefinition,
  matchSongs,
} from "../src/engine.ts";
import {
  createPartyToken,
  partyCodePattern,
  type PartyState,
} from "../src/party.ts";
import { createPortableChallengeLink } from "../src/share.ts";
import type { Album, BracketOptions, Run, Song } from "../src/types.ts";

const base = "https://musicbracket.test";
const artist = { id: "fixture", name: "Fixture Artist" };
const albums: Album[] = Array.from({ length: 4 }, (_, index) => ({
  id: `album-${index}`,
  title: `Album ${index}`,
  artistIds: [artist.id],
  year: 2000 + index,
  cover: `/covers/fixture-${index}.jpg`,
}));
const songs: Song[] = albums.map((album, index) => ({
  id: `track-${index}`,
  title: `Fixture Track ${index}`,
  artistIds: [artist.id],
  albumIds: [album.id],
  albumId: album.id,
  kind: "song",
  quality: 100 - index,
  popularity: 100 - index,
  scoreSource: "Fixture",
}));

function fixture(options: Partial<BracketOptions> = {}) {
  return makeDefinition(
    {
      artistId: artist.id,
      albumIds: albums.map((album) => album.id),
      includeInterludes: false,
      size: 0,
      first: 2,
      second: 2,
      randomness: 0,
      seed: 1,
      name: "Fixture Room",
      ...options,
    },
    songs,
    albums,
    artist,
  );
}

function testDb(t: TestContext) {
  const database = new DatabaseSync(":memory:");
  const env = { BRACKETS: sqlitePartyDatabase(database) };
  t.after(() => database.close());
  return { database, env };
}

function makeRequest(
  path: string,
  body?: object,
  keys: { host?: string; voter?: string; origin?: string } = {},
) {
  const headers = new Headers();
  if (body) {
    headers.set("Origin", keys.origin ?? base);
    headers.set("Content-Type", "application/json");
  }
  if (keys.host) headers.set("X-Party-Host", keys.host);
  if (keys.voter) headers.set("X-Party-Voter", keys.voter);
  return new Request(base + "/api/party" + path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers,
  });
}

test("party guests get one anonymous ballot per matchup and only the host advances", async (t) => {
  const { database, env } = testDb(t);
  const definition = fixture();
  const host = createPartyToken();
  const voter = createPartyToken();
  const secondVoter = createPartyToken();
  const payload = new URL(await createPortableChallengeLink(definition, base))
    .hash;

  const untrusted = await createParty(
    makeRequest(
      "",
      { payload, picks: [] },
      {
        host,
        origin: "https://other.test",
      },
    ),
    env,
  );
  assert.equal(untrusted.status, 403);
  const created = await createParty(
    makeRequest("", { payload, picks: [] }, { host }),
    env,
  );
  assert.equal(created.status, 201);
  const { code } = await created.json();
  assert.match(code, partyCodePattern);
  const room = (
    body?: object,
    keys?: Parameters<typeof makeRequest>[2],
    query = "",
  ) => partyRoom(makeRequest("/" + code + query, body, keys), env, code);

  const initial: PartyState = await (await room(undefined, { voter })).json();
  assert.equal(initial.host, false);
  assert.equal(initial.hostPicks, undefined);
  assert.equal(initial.revision, 0);
  assert.equal(initial.match?.number, 1);
  assert.equal(initial.match?.songs.length, 2);
  assert.equal(initial.match?.stage, "Semifinals");
  const [first, second] = initial.match!.songs.map((entry) => entry.song.id);
  assert.equal(
    (await room({ action: "advance", revision: 0, songId: first }, { voter }))
      .status,
    403,
  );

  const cue = {
    action: "playback",
    revision: 0,
    songId: first,
    playing: true,
    seconds: 12.5,
  };
  assert.equal((await room(cue, { voter })).status, 403);
  for (const invalid of [
    { songId: "unknown" },
    { seconds: -1 },
    { seconds: "1" },
    { playing: 1 },
  ])
    assert.equal((await room({ ...cue, ...invalid }, { host })).status, 400);
  assert.equal((await room(cue, { host })).status, 200);
  const listener: PartyState = await (await room(undefined, { voter })).json();
  assert.equal(listener.playback?.seconds, 12.5);
  assert.equal(listener.playback?.playing, true);
  assert.equal(listener.playback?.songId, first);
  assert.ok(listener.serverTime >= listener.playback!.updatedAt);
  assert.equal(
    (
      await room(
        { ...cue, songId: second, playing: false, seconds: 40 },
        { host },
      )
    ).status,
    200,
  );
  const firstVote = await room(
    { action: "vote", revision: 0, songId: first },
    { voter },
  );
  assert.equal(firstVote.status, 200);
  assert.equal((await firstVote.json()).vote, first);
  const repeatVote: PartyState = await (
    await room({ action: "vote", revision: 0, songId: second }, { voter })
  ).json();
  assert.equal(repeatVote.vote, first);
  assert.equal(repeatVote.votes[first], 1);
  assert.equal(repeatVote.votes[second], 0);
  const otherVote = await room(
    { action: "vote", revision: 0, songId: second },
    { voter: secondVoter },
  );
  assert.equal(otherVote.status, 200);
  const hostView: PartyState = await (await room(undefined, { host })).json();
  assert.equal(hostView.playback?.songId, second);
  assert.equal(hostView.playback?.playing, false);
  assert.equal(hostView.playback?.seconds, 40);
  assert.equal(hostView.host, true);
  assert.deepEqual(hostView.hostPicks, []);
  assert.deepEqual(hostView.votes, { [first]: 1, [second]: 1 });

  const advance = await room(
    { action: "advance", revision: 0, songId: first },
    { host },
  );
  assert.equal(advance.status, 200);
  const next: PartyState = await advance.json();
  assert.equal(next.revision, 1);
  assert.equal(next.playback, undefined);
  assert.equal((await room(cue, { host })).status, 409);
  assert.equal(next.hostPicks?.[0].songId, first);
  assert.equal(next.match?.number, 2);
  assert.equal(
    Object.values(next.votes).reduce((a, b) => a + b, 0),
    0,
  );
  assert.equal(
    (await room({ action: "vote", revision: 0, songId: first }, { voter }))
      .status,
    409,
  );
  assert.equal(
    (await room({ action: "advance", revision: 0, songId: first }, { host }))
      .status,
    409,
  );
  assert.equal(
    (await (await room(undefined, { host }, "?since=1")).json()).hostPicks,
    undefined,
  );

  const secondWinner = next.match!.songs[0].song.id;
  const final: PartyState = await (
    await room(
      { action: "advance", revision: 1, songId: secondWinner },
      { host },
    )
  ).json();
  assert.equal(final.match?.stage, "Final");
  const completed: PartyState = await (
    await room({ action: "advance", revision: 2, songId: first }, { host })
  ).json();
  assert.equal(completed.match, undefined);
  assert.equal(completed.winner?.song.id, first);
  assert.equal(completed.hostPicks?.length, 3);
  assert.equal(
    (await (await room(undefined, { voter })).json()).winner.song.id,
    first,
  );
  database.exec("UPDATE party_rooms SET expires_at = 0");
  assert.equal((await room()).status, 404);
});

test("a room resumes existing picks while preserving double elimination and blind labels", async (t) => {
  const { env } = testDb(t);
  const definition = fixture({ mode: "secondChance", blind: true });
  const host = createPartyToken();
  let run: Run = {
    definition,
    id: definition.id,
    picks: [],
    updatedAt: definition.createdAt,
  };
  for (let index = 0; index < 2; index++)
    run = choose(run, matchSongs(run, currentMatch(run)!)[0].id);

  const payload = new URL(await createPortableChallengeLink(definition, base))
    .hash;
  const picks = run.picks.map((pick) =>
    definition.songs.findIndex((song) => song.id === pick.songId),
  );
  const created = await createParty(
    makeRequest("", { payload, picks }, { host }),
    env,
  );
  assert.equal(created.status, 201);
  const { code } = await created.json();
  const room = (body?: object) =>
    partyRoom(makeRequest("/" + code, body, { host }), env, code);
  let state: PartyState = await (await room()).json();
  assert.equal(state.match?.number, 3);
  assert.deepEqual(
    state.match?.songs.map((entry) => entry.label),
    ["Track A", "Track B"],
  );
  assert.deepEqual(
    state.match?.songs.map((entry) => entry.cover),
    [undefined, undefined],
  );

  while (state.match) {
    const match = currentMatch(run)!;
    assert.equal(state.match.id, match.id);
    const entrants = matchSongs(run, match);
    const winner =
      match.branch === "grandFinal" ? entrants[1].id : entrants[0].id;
    run = choose(run, winner);
    const response = await room({
      action: "advance",
      revision: state.revision,
      songId: winner,
    });
    assert.equal(response.status, 200);
    state = await response.json();
  }

  assert.ok(
    run.picks.some((pick) => pick.matchId === definition.matches.at(-1)?.id),
  );
  assert.deepEqual(
    state.hostPicks?.map((pick) => pick.songId),
    run.picks.map((pick) => pick.songId),
  );
  assert.equal(state.winner?.song.id, run.picks.at(-1)?.songId);
  assert.equal(
    state.winner?.song.title,
    songs.find((song) => song.id === run.picks.at(-1)?.songId)?.title,
  );
});

test("album rooms present album names and keep the representative track for listening", async (t) => {
  const { env } = testDb(t);
  const definition = fixture({ mode: "albums" });
  const payload = new URL(await createPortableChallengeLink(definition, base))
    .hash;
  const host = createPartyToken();
  const created = await createParty(
    makeRequest("", { payload, picks: [] }, { host }),
    env,
  );
  assert.equal(created.status, 201);
  const { code } = await created.json();
  const state: PartyState = await (
    await partyRoom(makeRequest("/" + code), env, code)
  ).json();
  assert.equal(state.match?.songs.length, 2);
  for (const entry of state.match?.songs ?? []) {
    assert.match(entry.label, /^Album \d$/);
    assert.match(entry.song.title, /^Fixture Track \d$/);
  }
});
