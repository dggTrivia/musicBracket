import {
  choose,
  currentMatch,
  decisionCount,
  entrantTitle,
  matchRoundTitle,
  matchSongs,
  outcomes,
  resolveBracket,
  songArtist,
} from "../src/engine";
import {
  createPartyCode,
  partyCodePattern,
  partyRoomLifetime,
  partyTokenPattern,
} from "../src/party";
import type { PartySong, PartyState, PartyView } from "../src/party";
import { readChallengeLink } from "../src/share";
import type { Definition, Pick, Run, Song } from "../src/types";

type BoundValue = string | number;
interface PartyStatement {
  bind(...values: BoundValue[]): PartyStatement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface PartyDatabase {
  prepare(sql: string): PartyStatement;
}

export interface PartyEnvironment {
  BRACKETS?: PartyDatabase;
}

interface RoomRow {
  view: string;
  revision: number;
  version: number;
  expires_at: number;
  ballots: string;
  host_picks: string | null;
  host: number;
}

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const error = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers });
const missingRoom = () =>
  error("This party has ended or the room code is incorrect.", 404);
const staleMatch = () =>
  error("The matchup has moved on. Check the current songs.", 409);
const noHost = () => error("Only the room host can advance the bracket.", 403);
const maxRooms = 100;
const maxVotes = 64;
const videoPattern = /^[\w-]{11}$/;
const localArtwork = /^\/(?:covers|artists)\/[\w.-]+$/;

const schemas = new WeakMap<PartyDatabase, Promise<void>>();

function prepareSchema(db: PartyDatabase) {
  let pending = schemas.get(db);
  if (!pending) {
    pending = (async () => {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS party_rooms (
          code TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL,
          host_hash TEXT NOT NULL,
          view TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 0,
          version INTEGER NOT NULL DEFAULT 0,
          ballots TEXT NOT NULL DEFAULT '{}',
          ballot_count INTEGER NOT NULL DEFAULT 0,
          picks TEXT NOT NULL,
          payload TEXT NOT NULL
        )`,
        )
        .run();
      await db
        .prepare(
          "CREATE INDEX IF NOT EXISTS party_rooms_expiry ON party_rooms (expires_at)",
        )
        .run();
    })().catch((cause) => {
      schemas.delete(db);
      throw cause;
    });
    schemas.set(db, pending);
  }
  return pending;
}

function inputError(request: Request) {
  if (request.headers.get("Origin") !== new URL(request.url).origin)
    return error("Open party voting from MusicBracket.", 403);
  if (!request.headers.get("Content-Type")?.startsWith("application/json"))
    return error("Send a party request as JSON.", 415);
}

async function readInput(
  request: Request,
  limit: number,
): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Missing party request.");
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw Error("This party request is too large.");
      }
      body += decoder.decode(value, { stream: true });
    }
    const input: unknown = JSON.parse(body + decoder.decode());
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw Error("Invalid party request.");
    return input as Record<string, unknown>;
  } finally {
    reader.releaseLock();
  }
}

async function hostHash(request: Request) {
  const token = request.headers.get("X-Party-Host") ?? "";
  if (!partyTokenPattern.test(token)) return "";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function partySong(
  definition: Definition,
  song: Song,
  blindLabel?: string,
): PartySong {
  const album =
    definition.albums.find((entry) => entry.id === song.albumId) ??
    definition.albums.find((entry) => song.albumIds.includes(entry.id));
  const source = definition.sharedSources?.[song.id];
  const youtubeId = source?.primary ?? song.youtubeId;
  const backupYoutubeId = source?.backup ?? song.backupYoutubeId;
  return {
    song: {
      id: song.id,
      title: blindLabel ?? song.title.slice(0, 240),
      youtubeId:
        youtubeId && videoPattern.test(youtubeId) ? youtubeId : undefined,
      backupYoutubeId:
        backupYoutubeId && videoPattern.test(backupYoutubeId)
          ? backupYoutubeId
          : undefined,
    },
    label: blindLabel ?? entrantTitle(definition, song).slice(0, 240),
    artist: blindLabel ? "" : songArtist(definition, song).slice(0, 240),
    album: blindLabel ? undefined : album?.title.slice(0, 180),
    cover: blindLabel
      ? undefined
      : album && localArtwork.test(album.cover)
        ? album.cover
        : "/record.svg",
    start: definition.options.startAt40
      ? song.duration && song.duration <= 40
        ? 0
        : 40
      : source?.start,
  };
}

function roomView(run: Run): PartyView {
  const { definition } = run;
  const match = currentMatch(run);
  const identity = {
    name: (definition.options.name || definition.artist.name).slice(0, 180),
    artist: definition.artist.name.slice(0, 180),
  };
  if (match)
    return {
      ...identity,
      match: {
        id: match.id,
        stage: matchRoundTitle(definition, match.round),
        number: run.picks.length + 1,
        total:
          definition.options.mode === "secondChance"
            ? undefined
            : decisionCount(definition),
        songs: matchSongs(run, match).map((song, index) =>
          partySong(
            definition,
            song,
            definition.options.blind ? `Track ${"ABCD"[index]}` : undefined,
          ),
        ),
      },
    };

  const won = outcomes(run);
  const lastPick = run.picks.at(-1);
  const winnerId = won[definition.matches.at(-1)!.id] ?? lastPick?.songId;
  const winner = definition.songs.find((song) => song.id === winnerId);
  if (!winner) throw Error("Invalid party winner.");
  return { ...identity, winner: partySong(definition, winner) };
}

function runWithPicks(definition: Definition, picks: Pick[] = []): Run {
  return {
    id: definition.id,
    definition,
    picks,
    updatedAt: picks.at(-1)?.at ?? definition.createdAt,
  };
}

function initialRun(definition: Definition, indexes: unknown[]) {
  if (indexes.length >= decisionCount(definition))
    throw Error("The bracket is finished.");
  const picks: Pick[] = [];
  const at = new Date().toISOString();
  resolveBracket(definition, (match, candidates) => {
    if (picks.length === indexes.length) return;
    const index = indexes[picks.length];
    if (typeof index !== "number" || !Number.isInteger(index))
      throw Error("Invalid party pick.");
    const songId = definition.songs[index]?.id;
    if (!songId || !candidates.includes(songId))
      throw Error("Invalid party pick.");
    picks.push({ matchId: match.id, songId, at });
    return songId;
  });
  if (picks.length !== indexes.length) throw Error("Invalid party picks.");
  const run = runWithPicks(definition, picks);
  if (!currentMatch(run)) throw Error("The bracket is finished.");
  return run;
}

async function readRoom(
  db: PartyDatabase,
  code: string,
  host: string,
  voter: string,
  since: number,
): Promise<PartyState | undefined> {
  const row = await db
    .prepare(
      `SELECT view, revision, version, expires_at, ballots,
      host_hash = ?1 AS host,
      CASE WHEN host_hash = ?1 AND revision <> ?2 THEN picks END AS host_picks
      FROM party_rooms WHERE code = ?3 AND expires_at > ?4`,
    )
    .bind(host, since, code, Date.now())
    .first<RoomRow>();
  if (!row) return;
  const view = JSON.parse(row.view) as PartyView;
  const ballots = JSON.parse(row.ballots) as Record<string, string>;
  const votes: Record<string, number> = Object.create(null);
  for (const entry of view.match?.songs ?? []) votes[entry.song.id] = 0;
  for (const songId of Object.values(ballots)) votes[songId]++;
  return {
    ...view,
    serverTime: Date.now(),
    code,
    expiresAt: row.expires_at,
    revision: row.revision,
    version: row.version,
    host: Boolean(row.host),
    votes,
    vote: partyTokenPattern.test(voter) ? ballots[voter] : undefined,
    hostPicks: row.host_picks
      ? (JSON.parse(row.host_picks) as Pick[])
      : undefined,
  };
}

function requestFailed(cause: unknown) {
  if (
    cause instanceof Error &&
    /no such table: party_rooms/i.test(cause.message)
  )
    return missingRoom();
  console.error(
    JSON.stringify({
      event: "party_request_failed",
      message: cause instanceof Error ? cause.message : "Database error",
    }),
  );
  return error(
    "Party voting is temporarily unavailable. Try again in a moment.",
    503,
  );
}

export async function createParty(request: Request, env: PartyEnvironment) {
  if (request.method !== "POST")
    return error("Use POST to open a party room.", 405);
  const invalid = inputError(request);
  if (invalid) return invalid;
  const db = env.BRACKETS;
  if (!db) return requestFailed("Missing BRACKETS binding.");
  const host = await hostHash(request);
  if (!host) return error("A host key is required to create a party.", 400);

  let payload: string;
  let run: Run;
  let view: PartyView;
  try {
    const input = await readInput(request, 90_000);
    if (
      typeof input.payload !== "string" ||
      !input.payload.startsWith("#bracket=v1.") ||
      !Array.isArray(input.picks)
    )
      return error("An unfinished bracket is required to start a party.", 400);
    payload = input.payload;
    run = initialRun(await readChallengeLink(payload), input.picks);
    view = roomView(run);
  } catch {
    return error("This bracket could not be opened as a party.", 400);
  }

  try {
    await prepareSchema(db);
    const now = Date.now();
    await db
      .prepare(
        `DELETE FROM party_rooms WHERE code IN (
        SELECT code FROM party_rooms WHERE expires_at <= ? ORDER BY expires_at LIMIT 100
      )`,
      )
      .bind(now)
      .run();

    const expiresAt = now + partyRoomLifetime;
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = createPartyCode();
      const saved = await db
        .prepare(
          `INSERT INTO party_rooms (code, expires_at, host_hash, payload, picks, view)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM party_rooms WHERE expires_at > ?) < ?
        ON CONFLICT(code) DO NOTHING`,
        )
        .bind(
          code,
          expiresAt,
          host,
          payload,
          JSON.stringify(run.picks),
          JSON.stringify(view),
          now,
          maxRooms,
        )
        .run();
      if (saved.meta.changes)
        return Response.json({ code, expiresAt }, { headers, status: 201 });
    }
    return error("All party rooms are in use. Try again later.", 429);
  } catch (cause) {
    return requestFailed(cause);
  }
}

async function castVote(
  db: PartyDatabase,
  existing: PartyState,
  voter: string,
  songId: string,
) {
  if (!partyTokenPattern.test(voter))
    return error("Refresh this page before voting.", 400);
  // The match revision protects against late ballots. An existing ballot is final.
  const result = await db
    .prepare(
      `UPDATE party_rooms
      SET ballots = json_set(ballots, ?1, ?2),
        ballot_count = ballot_count + 1, version = version + 1
      WHERE code = ?3 AND revision = ?4 AND expires_at > ?5
        AND json_extract(ballots, ?1) IS NULL AND ballot_count < ?6`,
    )
    .bind(
      `$."${voter}"`,
      songId,
      existing.code,
      existing.revision,
      Date.now(),
      maxVotes,
    )
    .run();
  if (!result.meta.changes) {
    const state = await readRoom(
      db,
      existing.code,
      "",
      voter,
      existing.revision,
    );
    if (!state) return missingRoom();
    if (state.revision !== existing.revision) return staleMatch();
    if (state.vote) return Response.json(state, { headers });
    return error("This matchup has reached its limit of 64 votes.", 429);
  }
}

async function advanceRoom(
  db: PartyDatabase,
  existing: PartyState,
  host: string,
  songId: string,
) {
  if (!existing.host) return noHost();
  const row = await db
    .prepare(
      "SELECT payload, picks FROM party_rooms WHERE code = ? AND revision = ?",
    )
    .bind(existing.code, existing.revision)
    .first<{ payload: string; picks: string }>();
  if (!row) return staleMatch();
  const definition = await readChallengeLink(row.payload);
  const run = choose(
    runWithPicks(definition, JSON.parse(row.picks) as Pick[]),
    songId,
  );
  const result = await db
    .prepare(
      `UPDATE party_rooms SET view = ?, picks = ?, revision = revision + 1,
      version = version + 1, ballots = '{}', ballot_count = 0
      WHERE code = ? AND host_hash = ? AND revision = ? AND expires_at > ?`,
    )
    .bind(
      JSON.stringify(roomView(run)),
      JSON.stringify(run.picks),
      existing.code,
      host,
      existing.revision,
      Date.now(),
    )
    .run();
  if (!result.meta.changes) return staleMatch();
}

export async function partyRoom(
  request: Request,
  env: PartyEnvironment,
  code: string,
) {
  if (!partyCodePattern.test(code))
    return error("Enter the six-character room code from your host.", 400);
  if (request.method !== "GET" && request.method !== "POST")
    return error("Use GET to join a room and POST to act in it.", 405);
  const db = env.BRACKETS;
  if (!db) return requestFailed("Missing BRACKETS binding.");
  const voter = request.headers.get("X-Party-Voter") ?? "";
  const host = await hostHash(request);
  try {
    const since = Number(new URL(request.url).searchParams.get("since") ?? -1);
    if (request.method === "GET") {
      const room = await readRoom(
        db,
        code,
        host,
        voter,
        Number.isSafeInteger(since) ? since : -1,
      );
      return room ? Response.json(room, { headers }) : missingRoom();
    }

    const invalid = inputError(request);
    if (invalid) return invalid;
    let input: Record<string, unknown>;
    try {
      input = await readInput(request, 4_096);
    } catch {
      return error("This party action is invalid.", 400);
    }
    if (
      (input.action !== "vote" &&
        input.action !== "advance" &&
        input.action !== "playback") ||
      typeof input.songId !== "string"
    )
      return error("This party action is invalid.", 400);
    const existing = await readRoom(
      db,
      code,
      host,
      voter,
      Number.isSafeInteger(since) ? since : -1,
    );
    if (!existing) return missingRoom();
    if (input.action !== "vote" && !existing.host) return noHost();
    if (!existing.match || existing.revision !== input.revision)
      return staleMatch();
    if (!existing.match.songs.some((entry) => entry.song.id === input.songId))
      return error("That song is outside the current matchup.", 400);

    if (input.action === "playback") {
      const { seconds, playing, songId } = input;
      if (
        typeof playing !== "boolean" ||
        typeof seconds !== "number" ||
        !Number.isFinite(seconds) ||
        seconds < 0 ||
        seconds > 86400
      )
        return error("Invalid playback position.", 400);
      const updatedAt = Date.now();
      // Advancing replaces the entire view, so a cue never carries into the next matchup.
      const result = await db
        .prepare(
          `UPDATE party_rooms SET view = json_set(view, '$.playback', json(?)),
         version = version + 1 WHERE code = ? AND host_hash = ? AND revision = ? AND expires_at > ?`,
        )
        .bind(
          JSON.stringify({ songId, seconds, playing, updatedAt }),
          code,
          host,
          existing.revision,
          updatedAt,
        )
        .run();
      return result.meta.changes
        ? Response.json({ updatedAt }, { headers })
        : staleMatch();
    }
    const rejected =
      input.action === "vote"
        ? await castVote(db, existing, voter, input.songId)
        : await advanceRoom(db, existing, host, input.songId);
    if (rejected) return rejected;
    const updated = await readRoom(
      db,
      code,
      host,
      voter,
      Number.isSafeInteger(since) ? since : -1,
    );
    return updated ? Response.json(updated, { headers }) : missingRoom();
  } catch (cause) {
    return requestFailed(cause);
  }
}
