import { entrantSourceId, resolveBracket, validateDefinition } from "./engine";
import type { Definition, Run, SourceOverride } from "./types";

export type ResultView = "full" | "top" | "top8";

export function restoreResult(definition: Definition, picks: string): Run {
  if (picks.length > 25_000 || !/^[0-9]+(?:\.[0-9]+)*$/.test(picks))
    throw Error("Invalid result picks.");
  const indexes = picks.split(".");
  const run: Run = {
    id: definition.id,
    definition,
    picks: [],
    updatedAt: definition.createdAt,
  };
  let next = 0;
  const { won } = resolveBracket(definition, (match, candidates) => {
    if (next >= indexes.length) throw Error("Incomplete result.");
    const winner = definition.songs[Number(indexes[next++])]?.id;
    if (!winner || !candidates.includes(winner))
      throw Error("Invalid matchup winner.");
    run.picks.push({
      matchId: match.id,
      songId: winner,
      at: definition.createdAt,
    });
    return winner;
  });
  if (next !== indexes.length || !won[definition.matches.at(-1)!.id])
    throw Error("Invalid result picks.");
  return run;
}

export function resultPicks(run: Run) {
  const indexes = new Map(
    run.definition.songs.map((song, index) => [song.id, index]),
  );
  return run.picks.map((pick) => indexes.get(pick.songId) ?? -1).join(".");
}

export function isResultLink(hash: string) {
  return hash.startsWith("#r=") || hash.startsWith("#result=");
}

export async function createResultLink(
  run: Run,
  mode: ResultView,
  base: string,
) {
  const picks = resultPicks(run);
  restoreResult(run.definition, picks);
  const portable = await createPortableChallengeLink(run.definition, base);
  const url = new URL(base);
  const suffix = mode === "top8" ? "/8" : mode === "top" ? "/16" : "";
  if (
    /^(localhost|127(?:\.\d+){3}|\[::1\])$|\.localhost$/i.test(url.hostname)
  ) {
    url.search = "";
    url.hash =
      "#result=" +
      new URL(portable).hash.slice(prefix.length) +
      "~" +
      picks +
      suffix;
    return url.href;
  }
  const response = await fetch(new URL("/api/brackets", url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload: new URL(portable).hash, picks }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({}));
  if (
    !response.ok ||
    typeof data.id !== "string" ||
    !shareCodePattern.test(data.id)
  )
    throw Error(
      data.error ||
        "Couldn't create a result link. Try again on the hosted site.",
    );
  url.search = "";
  url.hash = "#r=" + data.id + suffix;
  return url.href;
}

export async function readResultLink(hash: string) {
  if (hash.startsWith("#result=")) {
    const portable = /^#result=([\w-]+)~([0-9.]+)(\/(?:16|8))?$/.exec(hash);
    if (!portable || hash.length > maxLinkPayload + 25_020)
      throw Error("This result link is invalid.");
    return {
      run: restoreResult(
        await readChallengeLink(prefix + portable[1]),
        portable[2],
      ),
      mode:
        portable[3] === "/8"
          ? ("top8" as const)
          : portable[3]
            ? ("top" as const)
            : ("full" as const),
    };
  }
  const match = /^#r=([\w-]{16})(\/(?:16|8))?$/.exec(hash);
  if (!match) throw Error("This result link is invalid.");
  const response = await fetch(`/api/brackets/${match[1]}`, {
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || "Couldn't load this result.");
  const [definition, picks] =
    typeof data.payload === "string" ? data.payload.split("~") : [];
  if (!definition?.startsWith("#bracket=v1.") || !picks)
    throw Error("This link has no finished result.");
  const run = restoreResult(await readChallengeLink(definition), picks);
  return {
    run,
    mode:
      match[2] === "/8"
        ? ("top8" as const)
        : match[2]
          ? ("top" as const)
          : ("full" as const),
  };
}

const prefix = "#bracket=v1.";
const shortPrefix = "#b=";
export const shareCodePattern = /^[A-Za-z0-9_-]{16}$/;
const maxLinkPayload = 64_000;
const maxSnapshotBytes = 8_000_000;

export function challengeSnapshot(
  definition: Definition,
  overrides: Record<string, SourceOverride>,
): Definition {
  const sharedSources: Record<string, SourceOverride> = {};
  const songs = definition.songs.map((song) => {
    const source = {
      ...overrides[entrantSourceId(song)],
      ...overrides[song.id],
    };
    if (typeof source.start === "number")
      sharedSources[song.id] = { start: source.start };
    return {
      id: song.id,
      ...(song.sourceSongId ? { sourceSongId: song.sourceSongId } : {}),
      title: song.title,
      artistIds: song.artistIds,
      albumIds: song.albumIds,
      albumId: song.albumId,
      kind: song.kind,
      quality: song.quality,
      qualityEstimated:
        (song.qualityEstimated ??
          /^Quality: .*estimate/i.test(song.scoreSource)) ||
        undefined,
      popularity: song.popularity,
      scoreSource: "Shared bracket",
      duration: song.duration,
      youtubeId: source.primary || song.youtubeId,
      backupYoutubeId: source.backup || song.backupYoutubeId,
    };
  });
  return {
    version: 1,
    id: definition.id,
    createdAt: definition.createdAt,
    artist: definition.artist,
    artists: definition.artists,
    options: definition.options,
    roundSizes: definition.roundSizes,
    matches: definition.matches,
    albums: definition.albums.map(
      ({ id, title, artistIds, year, cover, credit }) => ({
        id,
        title,
        artistIds,
        year,
        cover,
        credit,
      }),
    ),
    songs,
    sharedSources,
  };
}

export function isChallengeLink(hash: string) {
  return hash.startsWith("#bracket=") || hash.startsWith(shortPrefix);
}

export async function createChallengeLink(
  definition: Definition,
  base: string,
) {
  const url = new URL(base);
  const portable = await createPortableChallengeLink(definition, base);
  if (/^(localhost|127(?:\.\d+){3}|\[::1\])$|\.localhost$/i.test(url.hostname))
    return portable;
  const response = await fetch(new URL("/api/brackets", url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload: new URL(portable).hash }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !shareCodePattern.test(data.id))
    throw Error(
      data.error || "The bracket link could not be created. Please try again.",
    );
  url.search = "";
  url.hash = shortPrefix + data.id;
  return url.href;
}

export async function createPortableChallengeLink(
  definition: Definition,
  base: string,
) {
  const data = JSON.stringify(definition);
  const compressed = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  const payload = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  if (payload.length > maxLinkPayload) {
    throw Error("This bracket is too large to share. Try a smaller bracket.");
  }
  const url = new URL(base);
  url.hash = prefix + payload;
  return url.href;
}

export async function readChallengeLink(hash: string) {
  if (hash.startsWith(shortPrefix)) {
    const id = hash.slice(shortPrefix.length);
    if (!shareCodePattern.test(id))
      throw Error("This bracket link is invalid or incomplete.");
    const response = await fetch(`/api/brackets/${id}`, {
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Error(
        data.error ||
          "This shared bracket could not be loaded. Please try again.",
      );
    if (typeof data.payload !== "string" || !data.payload.startsWith(prefix))
      throw Error("This shared bracket is invalid.");
    return readChallengeLink(data.payload);
  }
  const payload = hash.slice(prefix.length);
  if (
    !hash.startsWith(prefix) ||
    !/^[\w-]+$/.test(payload) ||
    payload.length > maxLinkPayload
  )
    throw Error("This challenge link is invalid or incomplete.");
  const bytes = Uint8Array.from(
    atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let json = "";
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxSnapshotBytes) {
        await reader.cancel();
        throw Error("This challenge is too large.");
      }
      json += decoder.decode(value, { stream: true });
    }
    return validateDefinition(JSON.parse(json + decoder.decode()));
  } finally {
    reader.releaseLock();
  }
}
