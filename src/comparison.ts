import {
  bracketState,
  decisionCount,
  resolveBracket,
  slotEntrant,
} from "./engine";
import { createChallengeLink } from "./share";
import type { Definition, Match, Run, Song } from "./types";

export interface ComparisonResult {
  version: 1;
  choices: string;
}

export type ComparisonRun = Run & { friend?: ComparisonResult };

const comparisonKey = "&compare=";
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function splitComparisonLink(hash: string) {
  const index = hash.indexOf(comparisonKey);
  if (index === -1) return { challengeHash: hash };
  return {
    challengeHash: hash.slice(0, index),
    comparison: hash.slice(index + comparisonKey.length),
  };
}

function candidates(match: Match, state: ReturnType<typeof bracketState>) {
  return match.slots.map((slot) => slotEntrant(slot, state));
}

export function packComparison(run: Run): ComparisonResult {
  const state = bracketState(run);
  let choices = "";
  let packed = 0;
  let offset = 0;
  for (const match of run.definition.matches) {
    const winner = state.won[match.id];
    if (!winner) throw Error("Finish the bracket to share your picks.");
    if (match.slots.length === 1 || state.skipped.has(match.id)) continue;
    const choice = candidates(match, state).indexOf(winner);
    packed |= choice << offset;
    offset += 2;
    // A match has at most four slots. One URL-safe character fits three picks.
    if (offset === 6) {
      choices += alphabet[packed];
      packed = 0;
      offset = 0;
    }
  }
  if (offset > 0) choices += alphabet[packed];
  return { version: 1, choices };
}

function comparisonState(definition: Definition, result: ComparisonResult) {
  const maximum = decisionCount(definition);
  if (
    result.version !== 1 ||
    typeof result.choices !== "string" ||
    result.choices.length > Math.ceil(maximum / 3) ||
    !/^[\w-]+$/.test(result.choices)
  )
    throw Error("The comparison picks in this link are invalid.");

  let index = 0;
  const state = resolveBracket(definition, (_match, songs) => {
    if (index >= result.choices.length * 3)
      throw Error("The comparison picks in this link are incomplete.");
    const packed = alphabet.indexOf(result.choices[Math.floor(index / 3)]);
    const choice = (packed >> ((index % 3) * 2)) & 3;
    const winner = songs[choice];
    if (!winner) throw Error("The comparison picks do not match this bracket.");
    index++;
    return winner;
  });
  if (result.choices.length !== Math.ceil(index / 3))
    throw Error("The comparison picks in this link are invalid.");
  if (index % 3) {
    const last = alphabet.indexOf(result.choices.at(-1)!);
    if (last >> ((index % 3) * 2))
      throw Error("The comparison picks in this link are invalid.");
  }
  return state;
}

export function readComparisonPicks(definition: Definition, payload: string) {
  if (!payload.startsWith("1."))
    throw Error("This comparison link is invalid or incomplete.");
  const result: ComparisonResult = { version: 1, choices: payload.slice(2) };
  comparisonState(definition, result);
  return result;
}

export async function createComparisonLink(run: Run, base: string) {
  const result = packComparison(run);
  const url = new URL(await createChallengeLink(run.definition, base));
  url.hash += `${comparisonKey}${result.version}.${result.choices}`;
  return url.href;
}

export function compareRunChoices(run: ComparisonRun, friend = run.friend) {
  const final = run.definition.matches.at(-1);
  if (!friend || !final) return;
  const local = bracketState(run);
  const localChampion = local.won[final.id];
  if (!localChampion) return;
  let remote: ReturnType<typeof comparisonState>;
  try {
    remote = comparisonState(run.definition, friend);
  } catch {
    return;
  }
  const friendChampion = remote.won[final.id];
  let identical = 0;
  let agreed = 0;
  const localRound = new Map<string, number>();
  const friendRound = new Map<string, number>();
  for (const match of run.definition.matches) {
    const localSongs = local.skipped.has(match.id)
      ? []
      : candidates(match, local);
    const friendSongs = remote.skipped.has(match.id)
      ? []
      : candidates(match, remote);
    for (const id of localSongs) localRound.set(id, match.round);
    for (const id of friendSongs) friendRound.set(id, match.round);
    if (
      localSongs.length > 1 &&
      localSongs.every((id) => friendSongs.includes(id))
    ) {
      identical++;
      if (local.won[match.id] === remote.won[match.id]) agreed++;
    }
  }

  const championRound = final.round + 1;
  localRound.set(localChampion, championRound);
  friendRound.set(friendChampion, championRound);
  const differences = run.definition.songs
    .flatMap((song) => {
      const yours = localRound.get(song.id) ?? 0;
      const theirs = friendRound.get(song.id) ?? 0;
      const gap = Math.abs(yours - theirs);
      return gap ? [{ song, yours, theirs, gap }] : [];
    })
    .sort(
      (a, b) =>
        b.gap - a.gap ||
        Math.max(b.yours, b.theirs) - Math.max(a.yours, a.theirs) ||
        a.song.title.localeCompare(b.song.title),
    );
  const songById = new Map(run.definition.songs.map((song) => [song.id, song]));
  const yourWinner = songById.get(localChampion);
  const theirWinner = songById.get(friendChampion);
  if (!yourWinner || !theirWinner) return;
  return {
    yourWinner,
    theirWinner,
    identical,
    agreed,
    differences,
    championRound,
  };
}

export function winningPath(run: Run) {
  const state = bracketState(run);
  const final = run.definition.matches.at(-1);
  const winner = final && state.won[final.id];
  if (!winner) return;
  const songById = new Map(run.definition.songs.map((song) => [song.id, song]));
  const song = songById.get(winner);
  if (!song) return;
  const defeated: Song[] = [];
  let wins = 0;
  for (const match of run.definition.matches) {
    if (
      match.slots.length < 2 ||
      state.won[match.id] !== winner ||
      state.skipped.has(match.id)
    )
      continue;
    wins++;
    for (const id of candidates(match, state)) {
      const opponent = songById.get(id);
      if (id !== winner && opponent) defeated.push(opponent);
    }
  }
  return { song, wins, defeated };
}
