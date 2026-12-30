import { challengeSnapshot, createPortableChallengeLink } from "./share";
import { entrantSourceId } from "./engine";
import type { Pick, Run, Song, SourceOverride } from "./types";

const roomAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const sessionHosts = new Map<string, PartyHostSession>();
export const partyCodePattern = new RegExp(`^[${roomAlphabet}]{6}$`);
export const partyTokenPattern = /^[a-f0-9]{32}$/;
export const partyRoomLifetime = 6 * 60 * 60 * 1_000;

export type PartySong = {
  song: PickSong;
  label: string;
  artist: string;
  album?: string;
  cover?: string;
  start?: number;
};

export type PickSong = {
  id: Song["id"];
  title: Song["title"];
  youtubeId?: Song["youtubeId"];
  backupYoutubeId?: Song["backupYoutubeId"];
};

export type PartyMatchup = {
  id: string;
  stage: string;
  number: number;
  total?: number;
  songs: PartySong[];
};

export type PartyView = {
  name: string;
  artist: string;
} & (
  { match: PartyMatchup; winner?: never } | { match?: never; winner: PartySong }
);

export const playbackTimeout = 45_000;
export type PartyPlayback = {
  songId: string;
  playing: boolean;
  seconds: number;
  updatedAt: number;
};

export function playbackTime(cue: PartyPlayback, now: number) {
  return (
    cue.seconds + (cue.playing ? Math.max(0, now - cue.updatedAt) / 1000 : 0)
  );
}

export type PartyState = PartyView & {
  serverTime: number;
  playback?: PartyPlayback;
  code: string;
  expiresAt: number;
  revision: number;
  version: number;
  host: boolean;
  votes: Record<string, number>;
  vote?: string;
  hostPicks?: Pick[];
};

export type PartyHostSession = {
  token: string;
  runId: string;
  expiresAt: number;
};

export function createPartyCode() {
  const random = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(random, (value) => roomAlphabet[value & 31]).join("");
}

export function createPartyToken() {
  return crypto.randomUUID().replaceAll("-", "");
}

export function isPartyLink(hash: string) {
  return hash === "#party" || hash.startsWith("#party=");
}

export function partyUrl(code: string, base = location.href) {
  const url = new URL(base);
  url.search = "";
  url.hash = `party=${code}`;
  return url.href;
}

function readStored<T>(
  key: string,
  valid: (value: T) => boolean,
): T | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && valid(value)) return value;
  } catch {
    // A private browser can disable storage.
  }
}

function hostStorageKey(code: string) {
  return `musicbracket.party.host.${code}`;
}

export function readPartyHost(code: string) {
  const session = sessionHosts.get(code);
  if (session && session.expiresAt > Date.now()) return session;
  return readStored<PartyHostSession>(
    hostStorageKey(code),
    (value) =>
      partyTokenPattern.test(value.token) &&
      typeof value.runId === "string" &&
      value.expiresAt > Date.now(),
  );
}

function rememberPartyHost(code: string, value: PartyHostSession) {
  for (const [key, session] of sessionHosts) {
    if (session.expiresAt <= Date.now()) sessionHosts.delete(key);
  }
  sessionHosts.set(code, value);
  try {
    const expired: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(hostStorageKey("")) && !readPartyHost(key.slice(-6)))
        expired.push(key);
    }
    for (const key of expired) localStorage.removeItem(key);
    localStorage.setItem(hostStorageKey(code), JSON.stringify(value));
  } catch {
    // The active page keeps its host access when storage is unavailable.
  }
}

export function partyVoterToken() {
  const key = "musicbracket.party.voter";
  const existing = readStored<string>(
    key,
    (value) => typeof value === "string" && partyTokenPattern.test(value),
  );
  if (existing) return existing;
  const token = createPartyToken();
  try {
    localStorage.setItem(key, JSON.stringify(token));
  } catch {
    // This view keeps the generated token until it closes.
  }
  return token;
}

export class PartyRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function partyRequest<T>(
  path: string,
  options: {
    body?: object;
    host?: string;
    voter?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers = new Headers();
  if (options.body) headers.set("Content-Type", "application/json");
  if (options.host) headers.set("X-Party-Host", options.host);
  if (options.voter) headers.set("X-Party-Voter", options.voter);
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetch(`/api/party${path}`, {
    method: options.body ? "POST" : "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout,
  });
  const data = await response.json().catch(() => undefined);
  if (!response.ok || !data) {
    throw new PartyRequestError(
      typeof data?.error === "string"
        ? data.error
        : "Party voting is temporarily unavailable. Try again in a moment.",
      response.status,
    );
  }
  return data as T;
}

export async function openPartyRoom(
  run: Run,
  sources: Record<string, SourceOverride>,
  catalogSongs: Song[] = [],
) {
  const current = new Map(catalogSongs.map((song) => [song.id, song]));
  const definition = run.definition;
  const overrides = Object.fromEntries(
    definition.songs.map((song) => [
      song.id,
      {
        ...definition.sharedSources?.[song.id],
        ...sources[entrantSourceId(song)],
        ...sources[song.id],
      },
    ]),
  );
  const url = await createPortableChallengeLink(
    challengeSnapshot(
      definition.sharedSources
        ? definition
        : {
            ...definition,
            songs: definition.songs.map((song) => {
              const entry = current.get(entrantSourceId(song));
              return entry
                ? {
                    ...song,
                    youtubeId: entry.youtubeId,
                    backupYoutubeId: entry.backupYoutubeId,
                  }
                : song;
            }),
          },
      overrides,
    ),
    location.href,
  );
  const token = createPartyToken();
  const indexes = new Map(
    run.definition.songs.map((song, index) => [song.id, index]),
  );
  const { code, expiresAt } = await partyRequest<{
    code: string;
    expiresAt: number;
  }>("", {
    body: {
      payload: new URL(url).hash,
      picks: run.picks.map((pick) => indexes.get(pick.songId)),
    },
    host: token,
  });
  rememberPartyHost(code, { token, runId: run.id, expiresAt });
  location.hash = `party=${code}`;
}
