import type {
  Album,
  Artist,
  BracketOptions,
  Definition,
  Match,
  MatchSlot,
  Run,
  Song,
} from "./types";
import { roundTitle } from "./roundTitle";
export function random(seed: number) {
  let a = seed | 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const defaultPopularityWeight = 60;
export const selectionScore = (
  s: Song,
  popularityWeight = defaultPopularityWeight,
) =>
  s.popularity * (popularityWeight / 100) +
  s.quality * ((100 - popularityWeight) / 100);
export const seedingScore = selectionScore;
export function groupSizes(n: number, cap: number): number[] {
  if (n < 2) return [];
  // Choose a power-of-two survivor count within the cap, allowing byes if needed.
  let survivors = 2 ** Math.ceil(Math.log2(Math.ceil(n / cap)));
  if (cap > 2) {
    const candidates = [];
    for (let k = 1; k <= n / 2; k *= 2)
      if (n >= 2 * k && n <= cap * k) candidates.push(k);
    if (candidates.length) survivors = Math.min(...candidates);
  }
  const sizes = Array(survivors).fill(Math.floor(n / survivors));
  for (let i = 0; i < n % survivors; i++) sizes[i]++;
  // A classic preliminary round uses byes rather than groups larger than two.
  if (cap === 2) {
    const target = 2 ** Math.floor(Math.log2(n));
    if (target === n) return Array(n / 2).fill(2);
    return [...Array(n - target).fill(2), ...Array(2 * target - n).fill(1)];
  }
  return sizes;
}
export function plan(n: number, first: number, second: number) {
  const rounds: number[][] = [];
  let round = 0;
  while (n > 1) {
    const sizes = groupSizes(n, round === 0 ? first : round === 1 ? second : 2);
    rounds.push(sizes);
    n = sizes.length;
    round++;
  }
  return rounds;
}
function seedOrder(n: number): number[] {
  if (n === 1) return [1];
  const prev = seedOrder(n / 2);
  return prev.flatMap((x) => [x, n + 1 - x]);
}

function eligibleSong(song: Song, options: BracketOptions) {
  return (
    (options.includeInterludes || song.kind === "song") &&
    (!options.verifiedQualityOnly ||
      (!(
        song.qualityEstimated ?? /^Quality: .*estimate/i.test(song.scoreSource)
      ) &&
        /RYM/i.test(song.scoreSource)))
  );
}

function albumEntrants(
  options: BracketOptions,
  songs: Song[],
  albums: Album[],
): Song[] {
  const selected = new Set(
    Object.values(
      options.artistAlbums ?? { [options.artistId]: options.albumIds },
    ).flat(),
  );
  const representatives = new Map<string, Song>();
  const hasVideo = (song: Song) =>
    Number(Boolean(song.youtubeId || song.backupYoutubeId));
  const score = (song: Song) => selectionScore(song, options.popularityWeight);
  const ranked = songs
    .filter((song) => eligibleSong(song, options))
    .sort(
      (a, b) =>
        hasVideo(b) - hasVideo(a) ||
        score(b) - score(a) ||
        a.id.localeCompare(b.id),
    );
  for (const song of ranked) {
    for (const id of song.albumIds) {
      if (selected.has(id) && !representatives.has(id))
        representatives.set(id, song);
    }
  }
  return albums.flatMap((album) => {
    const track = representatives.get(album.id);
    if (album.singles || !track) return [];
    return [
      {
        ...track,
        id: `album:${album.id}`,
        sourceSongId: track.id,
        albumId: album.id,
        albumIds: [album.id],
      },
    ];
  });
}

export function selectEntrants(
  options: BracketOptions,
  allSongs: Song[],
  albums: Album[] = [],
) {
  const songs =
    options.mode === "albums"
      ? albumEntrants(options, allSongs, albums)
      : allSongs;
  const score = (song: Song) => selectionScore(song, options.popularityWeight);
  const rng = random(options.seed);
  const selection = new Map(
    [...songs]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((song) => [
        song.id,
        score(song) +
          (rng() - 0.5) * (options.size ? options.randomness : 0) * 0.7,
      ]),
  );
  const albumById = new Map(albums.map((album) => [album.id, album]));
  const albumSets = Object.entries(
    options.artistAlbums ?? { [options.artistId]: options.albumIds },
  ).map(([artistId, albums]) => ({ artistId, albums: new Set(albums) }));
  const ranked = songs
    .filter((song) => eligibleSong(song, options))
    .sort(
      (a, b) =>
        selection.get(b.id)! - selection.get(a.id)! || a.id.localeCompare(b.id),
    );
  const pools = albumSets.map(({ artistId, albums }) => ({
    artistId,
    songs: ranked.filter(
      (song) =>
        (options.mode === "albums"
          ? albumById.get(song.albumId)?.artistIds
          : song.artistIds
        )?.includes(artistId) && song.albumIds.some((id) => albums.has(id)),
    ),
    used: 0,
    cursor: 0,
  }));
  const entrants: Song[] = [];
  const owners = new Map<string, string>();
  const limit = options.size || ranked.length;
  while (entrants.length < limit) {
    for (const pool of pools) {
      while (owners.has(pool.songs[pool.cursor]?.id)) pool.cursor++;
    }
    const next = pools
      .filter((pool) => pool.cursor < pool.songs.length)
      .sort(
        (a, b) =>
          a.used - b.used ||
          a.songs.length - a.cursor - (b.songs.length - b.cursor) ||
          score(b.songs[b.cursor]) - score(a.songs[a.cursor]),
      )[0];
    if (!next) break;
    const song = next.songs[next.cursor++];
    next.used++;
    owners.set(song.id, next.artistId);
    entrants.push(song);
  }
  return {
    entrants,
    owners,
    counts: new Map(pools.map((p) => [p.artistId, p.used])),
  };
}

export function songArtist(definition: Definition, song: Song) {
  return (
    definition.artists
      ?.filter((artist) => song.artistIds.includes(artist.id))
      .map((artist) => artist.name)
      .join(" & ") || definition.artist.name
  );
}

export function entrantTitle(definition: Definition, song: Song) {
  return definition.options.mode === "albums"
    ? (definition.albums.find((album) => album.id === song.albumId)?.title ??
        song.title)
    : song.title;
}

export function entrantNoun(
  definition: Pick<Definition, "options">,
  count: number,
) {
  const noun = definition.options.mode === "albums" ? "album" : "song";
  return count === 1 ? noun : `${noun}s`;
}

export function entrantSourceId(song: Song) {
  return song.sourceSongId ?? song.id;
}

export function makeDefinition(
  options: BracketOptions,
  allSongs: Song[],
  albums: Album[],
  artist: Artist,
  artists?: Artist[],
): Definition {
  const rng = random(options.seed);
  const score = (song: Song) => seedingScore(song, options.popularityWeight);
  const { entrants, owners } = selectEntrants(options, allSongs, albums);
  if (entrants.length < 2)
    throw Error(
      `Select at least two ${entrantNoun({ options }, 2)} to start a bracket.`,
    );
  const sorted = entrants
    .map((s) => ({
      s,
      score: score(s) + (rng() - 0.5) * options.randomness * 0.34,
    }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.s);
  const rounds = modePlan(sorted.length, options);
  const groups: Song[][] = rounds[0].map(() => []);
  // Balanced bracket ordering protects seeds across later branches, not just in round one.
  const order = seedOrder(groups.length).map((x) => x - 1);
  const capacities = rounds[0];
  const distribution: Song[] = [];
  for (let start = 0; start < sorted.length; start += groups.length) {
    const band = sorted.slice(start, start + groups.length);
    if (Math.floor(start / groups.length) % 2 === 1) band.reverse();
    distribution.push(...band);
  }
  distribution.forEach((song) => {
    const eligible = order.filter((i) => groups[i].length < capacities[i]);
    const min = Math.min(...eligible.map((i) => groups[i].length));
    let bucket = eligible.filter((i) => groups[i].length === min);
    if (min === 0) {
      const chosen = order.find((i) => bucket.includes(i))!;
      groups[chosen].push(song);
      return;
    }
    // Weak seeds fill the opposite edge of each quality band; album ties get a small penalty.
    bucket = bucket.sort((a, b) => {
      const groupScore = (group: Song[]) =>
        group.reduce((s, x) => s + score(x), 0) / group.length -
        (group.some((x) => x.albumId === song.albumId) ? 1.5 : 0) -
        (artists && group.some((x) => owners.get(x.id) === owners.get(song.id))
          ? 5
          : 0);
      return groupScore(groups[b]) - groupScore(groups[a]);
    });
    const choice =
      options.randomness > 70 && bucket.length > 1 && rng() < 0.15
        ? bucket[1]
        : bucket[0];
    groups[choice].push(song);
  });
  const matches = makeMatches(
    groups.map((group) => group.map((song) => song.id)),
    rounds,
    options,
  );
  return {
    version: 1,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    options,
    songs: entrants,
    albums: albums.filter((a) =>
      entrants.some((s) => s.albumIds.includes(a.id)),
    ),
    artist,
    ...(artists ? { artists } : {}),
    matches,
    roundSizes: [
      entrants.length,
      ...matchRounds(matches).map((stage) => stage.length),
    ],
  };
}

function modePlan(n: number, options: BracketOptions) {
  if (options.mode !== "secondChance")
    return plan(n, options.first, options.second);
  const rounds = plan(n, 2, 2);
  if (!rounds.length) return rounds;
  const capacities = [...rounds[0]].sort((a, b) => a - b);
  seedOrder(capacities.length).forEach((seed, i) => {
    rounds[0][seed - 1] = capacities[i];
  });
  return rounds;
}

function makeMatches(
  groups: string[][],
  rounds: number[][],
  options: BracketOptions,
) {
  const winners: Match[][] = [];
  let previous: string[] = [];
  rounds.forEach((sizes, r) => {
    let offset = 0;
    const stage = sizes.map((count, i) => {
      const match = {
        id: `r${r}-m${i}`,
        round: r,
        slots:
          r === 0
            ? groups[i].map((songId) => ({ songId }))
            : previous
                .slice(offset, offset + count)
                .map((matchId) => ({ matchId })),
      };
      offset += count;
      return match;
    });
    winners.push(stage);
    previous = stage.map((match) => match.id);
  });
  return options.mode === "secondChance"
    ? addSecondChance(winners)
    : winners.flat();
}

function addSecondChance(winners: Match[][]) {
  const matches: Match[] = [];
  let round = 0;
  const append = (stage: Match[], branch: NonNullable<Match["branch"]>) => {
    if (!stage.length) return;
    matches.push(...stage.map((match) => ({ ...match, round, branch })));
    round++;
  };
  const drop = (match: Match): MatchSlot => ({
    matchId: match.id,
    advance: "loser",
  });
  const lowerStage = (groups: (MatchSlot | undefined)[][]) => {
    const stage: Match[] = [];
    const survivors = groups.map((group, i) => {
      const slots = group.filter((slot): slot is MatchSlot => Boolean(slot));
      if (slots.length < 2) return slots[0];
      const id = `l${round}-m${i}`;
      stage.push({ id, slots, round });
      return { matchId: id };
    });
    append(stage, "losers");
    return survivors;
  };
  const pair = (slots: (MatchSlot | undefined)[]) =>
    lowerStage(
      Array.from({ length: slots.length / 2 }, (_, i) =>
        slots.slice(i * 2, i * 2 + 2),
      ),
    );

  append(winners[0], "winners");
  let lower = winners[0].map((match) =>
    match.slots.length === 2 ? drop(match) : undefined,
  );
  if (lower.length > 1) lower = pair(lower);
  for (const stage of winners.slice(1)) {
    append(stage, "winners");
    // Cross into the neighboring branch so first-round opponents have room to advance before a rematch.
    lower = lowerStage(
      stage.map((match, i) => [
        lower[stage.length > 1 ? i ^ 1 : i],
        drop(match),
      ]),
    );
    if (lower.length > 1) lower = pair(lower);
  }
  const final = {
    id: "grand-final",
    round,
    slots: [{ matchId: winners.at(-1)![0].id }, lower[0]!],
  };
  append([final], "grandFinal");
  append(
    [
      {
        id: "grand-final-reset",
        round,
        slots: [{ matchId: final.id }, drop(final)],
      },
    ],
    "reset",
  );
  return matches;
}

function matchRounds(matches: Match[]) {
  const rounds: Match[][] = [];
  for (const match of matches) (rounds[match.round] ??= []).push(match);
  return rounds;
}

function stageTitle(
  branch: Match["branch"],
  branchRound: number,
  total: number,
) {
  switch (branch) {
    case "winners":
      return branchRound === total
        ? "Winners Final"
        : `Winners Round ${branchRound}`;
    case "losers":
      return branchRound === total
        ? "Second Chance Final"
        : `Second Chance Round ${branchRound}`;
    case "grandFinal":
      return "Grand Final";
    case "reset":
      return "Grand Final Reset";
    default:
      return roundTitle(branchRound - 1, total);
  }
}

export function matchRoundTitle(definition: Definition, round: number) {
  const rounds = matchRounds(definition.matches);
  const branch = rounds[round]?.[0].branch;
  const parallel = rounds.filter((matches) => matches[0].branch === branch);
  const branchRound =
    parallel.findIndex((matches) => matches[0].round === round) + 1;
  return stageTitle(branch, branchRound, parallel.length);
}

export function stageRemaining(definition: Definition, round: number) {
  if (definition.options.mode !== "secondChance")
    return definition.roundSizes[round];
  if (
    definition.matches.some(
      (match) => match.round === round && match.branch === "reset",
    )
  )
    return 2;
  return (
    definition.songs.length -
    definition.matches.filter(
      (match) => match.round < round && match.branch === "losers",
    ).length
  );
}

export function bracketStages(n: number, options: BracketOptions) {
  if (n < 2) return [];
  const plan = modePlan(n, options);
  const groups = plan[0].map((count, i) =>
    Array.from({ length: count }, (_, j) => `${i}:${j}`),
  );
  const rounds = matchRounds(makeMatches(groups, plan, options));
  let active = n;
  return rounds.map((stage, index) => {
    const branch = stage[0].branch;
    const parallel = rounds.filter((stage) => stage[0].branch === branch);
    const entrants = active;
    const matches = stage.filter((match) => match.slots.length > 1).length;
    if (!branch) active = stage.length;
    if (branch === "losers") active -= matches;
    return {
      title: stageTitle(branch, parallel.indexOf(stage) + 1, parallel.length),
      entrants,
      matches,
      byes: stage.length - matches,
      round: index,
      optional: branch === "reset",
    };
  });
}

export function bracketDecisionCount(n: number, options: BracketOptions) {
  return options.mode === "secondChance" && n >= 2
    ? 2 * n - 1
    : bracketStages(n, options).reduce(
        (count, stage) => count + stage.matches,
        0,
      );
}

export function slotEntrant(
  slot: MatchSlot,
  state: { won: Record<string, string>; lost: Record<string, string> },
) {
  if ("songId" in slot) return slot.songId;
  return (slot.advance === "loser" ? state.lost : state.won)[slot.matchId];
}

export function resolveBracket(
  definition: Definition,
  pick: (match: Match, candidates: string[]) => string | undefined,
) {
  const won: Record<string, string> = Object.create(null);
  const lost: Record<string, string> = Object.create(null);
  const skipped = new Set<string>();
  const state = { won, lost, skipped };
  let grandFinalNeedsReset = false;
  for (const match of definition.matches) {
    const candidates = match.slots.map((slot) => slotEntrant(slot, state));
    if (!candidates.every(Boolean)) continue;
    if (match.branch === "reset" && !grandFinalNeedsReset) {
      won[match.id] = candidates[0];
      skipped.add(match.id);
      continue;
    }
    const winner =
      candidates.length === 1 ? candidates[0] : pick(match, candidates);
    if (!winner || !candidates.includes(winner)) continue;
    won[match.id] = winner;
    if (candidates.length === 2)
      lost[match.id] = candidates.find((id) => id !== winner)!;
    if (match.branch === "grandFinal")
      grandFinalNeedsReset = winner === candidates[1];
  }
  return state;
}

export function bracketState(run: Run) {
  const picks = new Map(run.picks.map((pick) => [pick.matchId, pick.songId]));
  return resolveBracket(run.definition, (match) => picks.get(match.id));
}

export function outcomes(run: Run) {
  return bracketState(run).won;
}

export function visibleMatches(run: Run, limit?: number) {
  const { skipped } = bracketState(run);
  const rounds =
    limit === undefined
      ? undefined
      : new Set(
          matchRounds(run.definition.matches)
            .map((stage) => stage[0].round)
            .filter((round) => stageRemaining(run.definition, round) <= limit),
        );
  return run.definition.matches.filter(
    (match) => !skipped.has(match.id) && (!rounds || rounds.has(match.round)),
  );
}
export function currentMatch(run: Run) {
  const state = bracketState(run);
  return run.definition.matches.find(
    (match) =>
      !state.won[match.id] &&
      match.slots.every((slot) => slotEntrant(slot, state)),
  );
}
export function matchSongs(run: Run, match: Match, state = bracketState(run)) {
  return match.slots.flatMap((slot) => {
    const song = run.definition.songs.find(
      (song) => song.id === slotEntrant(slot, state),
    );
    return song ? [song] : [];
  });
}
export function choose(
  run: Run,
  songId: string,
  position?: Run["picks"][number]["position"],
): Run {
  const m = currentMatch(run);
  if (!m || !matchSongs(run, m).some((s) => s.id === songId))
    throw Error(
      `This ${entrantNoun(run.definition, 1)} is not in the current matchup.`,
    );
  return {
    ...run,
    picks: [
      ...run.picks,
      {
        matchId: m.id,
        songId,
        at: new Date().toISOString(),
        ...(position ? { position } : {}),
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}
export function undo(run: Run): Run {
  return {
    ...run,
    picks: run.picks.slice(0, -1),
    updatedAt: new Date().toISOString(),
  };
}
export function decisionCount(d: Definition, run?: Run) {
  const skipped = run && bracketState(run).skipped;
  return d.matches.filter(
    (match) => match.slots.length > 1 && !skipped?.has(match.id),
  ).length;
}
export function validateDefinition(d: Definition) {
  if (
    !d ||
    d.version !== 1 ||
    !d.artist ||
    !Array.isArray(d.songs) ||
    d.songs.length < 2 ||
    d.songs.length > 5000 ||
    !Array.isArray(d.matches) ||
    d.matches.length > (d.options?.mode === "secondChance" ? 15000 : 10000) ||
    !d.options ||
    !Array.isArray(d.albums) ||
    !Array.isArray(d.roundSizes) ||
    typeof d.artist.name !== "string" ||
    !d.matches.length
  )
    throw Error("Invalid bracket file.");
  const songs = new Set(d.songs.map((s) => s.id));
  if (
    (d.artists !== undefined &&
      (!Array.isArray(d.artists) ||
        d.artists.length > 26 ||
        d.artists.some(
          (artist) =>
            !artist ||
            typeof artist.id !== "string" ||
            typeof artist.name !== "string",
        ))) ||
    typeof d.options.name !== "string" ||
    (d.options.mode !== undefined &&
      !["classic", "albums", "secondChance"].includes(d.options.mode)) ||
    (d.options.blind !== undefined && typeof d.options.blind !== "boolean") ||
    (d.options.popularityWeight !== undefined &&
      (!Number.isInteger(d.options.popularityWeight) ||
        d.options.popularityWeight < 0 ||
        d.options.popularityWeight > 100)) ||
    d.albums.some(
      (album) =>
        !album ||
        typeof album.id !== "string" ||
        typeof album.title !== "string" ||
        typeof album.cover !== "string" ||
        !Array.isArray(album.artistIds),
    ) ||
    (d.sharedSources !== undefined &&
      (!d.sharedSources ||
        typeof d.sharedSources !== "object" ||
        Array.isArray(d.sharedSources) ||
        Object.values(d.sharedSources).some(
          (source) =>
            !source ||
            (source.start !== undefined &&
              (!Number.isFinite(source.start) || source.start < 0)) ||
            (source.primary !== undefined &&
              !/^[\w-]{11}$/.test(source.primary)) ||
            (source.backup !== undefined &&
              !/^[\w-]{11}$/.test(source.backup)) ||
            (source.reported !== undefined &&
              typeof source.reported !== "boolean"),
        )))
  )
    throw Error("Invalid bracket details.");
  if (
    songs.size !== d.songs.length ||
    d.songs.some(
      (s) =>
        typeof s.id !== "string" ||
        typeof s.title !== "string" ||
        !Array.isArray(s.albumIds) ||
        !Array.isArray(s.artistIds) ||
        !Number.isFinite(s.quality) ||
        !Number.isFinite(s.popularity),
    )
  )
    throw Error("Invalid song data.");
  if (d.options.mode === "albums") {
    const albums = new Set(
      d.albums.filter((album) => !album.singles).map((album) => album.id),
    );
    const selected = new Set(d.songs.map((song) => song.albumId));
    if (
      selected.size !== songs.size ||
      d.songs.some(
        (song) =>
          !albums.has(song.albumId) ||
          song.id !== `album:${song.albumId}` ||
          !song.albumIds.includes(song.albumId) ||
          typeof song.sourceSongId !== "string" ||
          !song.sourceSongId,
      )
    )
      throw Error("Invalid album bracket entries.");
  } else if (d.songs.some((song) => song.sourceSongId !== undefined)) {
    throw Error("Invalid song data.");
  }
  if (d.options.mode === "secondChance") {
    validateSecondChance(d, songs);
    return d;
  }
  const known = new Set<string>();
  const consumed = new Set<string>();
  const entrants = new Set<string>();
  const byId = new Map<string, Match>();
  for (const m of d.matches) {
    if (
      !m ||
      typeof m.id !== "string" ||
      m.branch !== undefined ||
      !Number.isInteger(m.round) ||
      m.round < 0 ||
      known.has(m.id) ||
      !Array.isArray(m.slots) ||
      m.slots.length < 1 ||
      m.slots.length > 4
    )
      throw Error("Invalid matchup.");
    for (const x of m.slots) {
      if (
        !x ||
        ("songId" in x
          ? !songs.has(x.songId) || entrants.has(x.songId) || m.round !== 0
          : x.advance !== undefined ||
            !known.has(x.matchId) ||
            consumed.has(x.matchId) ||
            byId.get(x.matchId)?.round !== m.round - 1)
      )
        throw Error("Invalid bracket progression.");
      if ("songId" in x) entrants.add(x.songId);
      else consumed.add(x.matchId);
    }
    known.add(m.id);
    byId.set(m.id, m);
  }
  if (entrants.size !== songs.size || consumed.size !== d.matches.length - 1)
    throw Error("The file does not contain one complete tournament tree.");
  return d;
}

function validateSecondChance(d: Definition, songs: Set<string>) {
  const rounds = modePlan(songs.size, d.options);
  const remaining = new Set(songs);
  const groups = rounds[0].map((count, i) => {
    const opening = d.matches[i];
    if (!Array.isArray(opening?.slots) || opening.slots.length !== count)
      throw Error("Invalid second-chance opening round.");
    return opening.slots.map((slot) => {
      if (!slot || !("songId" in slot) || !remaining.delete(slot.songId))
        throw Error("Invalid second-chance entrant.");
      return slot.songId;
    });
  });
  const expected = makeMatches(groups, rounds, d.options);
  if (
    d.matches.length !== expected.length ||
    expected.some((match, i) => {
      const actual = d.matches[i];
      return (
        !actual ||
        actual.id !== match.id ||
        actual.round !== match.round ||
        actual.branch !== match.branch ||
        !Array.isArray(actual.slots) ||
        actual.slots.length !== match.slots.length ||
        match.slots.some((slot, j) => {
          const actualSlot = actual.slots[j];
          if (!actualSlot) return true;
          if ("songId" in slot)
            return (
              !("songId" in actualSlot) || slot.songId !== actualSlot.songId
            );
          return (
            "songId" in actualSlot ||
            slot.matchId !== actualSlot.matchId ||
            slot.advance !== actualSlot.advance
          );
        })
      );
    })
  )
    throw Error("Invalid second-chance progression.");
  const roundSizes = [
    songs.size,
    ...matchRounds(expected).map((stage) => stage.length),
  ];
  if (
    d.roundSizes.length !== roundSizes.length ||
    roundSizes.some((count, i) => count !== d.roundSizes[i])
  )
    throw Error("Invalid second-chance rounds.");
}
