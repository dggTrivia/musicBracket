import type { Catalog, Song, SourceOverride } from "./types";
import { storage } from "./storage";

const empty = (): Catalog => ({ artists: [], albums: [], songs: [] });
export function validateCatalog(value: Catalog) {
  const ids = (x: unknown): x is string[] =>
    Array.isArray(x) && x.every((id) => typeof id === "string" && id.length);
  const validName = (name: unknown) => typeof name === "string" && name.trim();
  if (
    !value ||
    !Array.isArray(value.artists) ||
    !Array.isArray(value.albums) ||
    !Array.isArray(value.songs) ||
    !value.artists.every((a) => a && validName(a.id) && validName(a.name)) ||
    !value.albums.every(
      (a) =>
        a &&
        validName(a.id) &&
        validName(a.title) &&
        ids(a.artistIds) &&
        Number.isFinite(a.year) &&
        typeof a.cover === "string",
    ) ||
    !value.songs.every(
      (s) =>
        s &&
        validName(s.id) &&
        validName(s.title) &&
        ids(s.artistIds) &&
        ids(s.albumIds) &&
        validName(s.albumId) &&
        Number.isFinite(s.quality) &&
        Number.isFinite(s.popularity) &&
        typeof s.scoreSource === "string",
    )
  )
    throw Error("Invalid catalog. Check the artists, albums and song details.");
  return value;
}
function merge<T extends { id: string }>(a: T[], b: T[]) {
  return [...new Map([...a, ...b].map((entry) => [entry.id, entry])).values()];
}
export function mergeCatalog(base: Catalog, additions: Catalog): Catalog {
  return {
    artists: merge(base.artists, additions.artists),
    albums: merge(base.albums, additions.albums),
    songs: merge(base.songs, additions.songs),
  };
}

export type ScoreEdit = Pick<Song, "quality" | "popularity">;
export type LocalSource = SourceOverride & { score?: ScoreEdit };
export function applyScore(song: Song, edit?: ScoreEdit): Song {
  return edit
    ? {
        ...song,
        ...edit,
        scoreSource: "Personal override",
        qualityEstimated: undefined,
      }
    : song;
}
export async function loadCollection(
  base: Catalog,
  sources: Record<string, LocalSource>,
) {
  let warning = "";
  let extra = empty();
  try {
    extra = validateCatalog((await storage.additions()) ?? empty());
    const raw = localStorage.getItem("musicbracket.catalog");
    if (raw) {
      const old = validateCatalog(JSON.parse(raw));
      const published = new Map(base.songs.map((s) => [s.id, s]));
      const artistIds = new Set(base.artists.map((a) => a.id));
      const albumIds = new Set(base.albums.map((a) => a.id));
      const additions = {
        artists: old.artists.filter((a) => !artistIds.has(a.id)),
        albums: old.albums.filter((a) => !albumIds.has(a.id)),
        songs: old.songs.filter((s) => !published.has(s.id)),
      };
      for (const song of old.songs) {
        const current = published.get(song.id);
        if (!current) continue;
        if (
          song.scoreSource === "Personal override" &&
          !sources[song.id]?.score
        ) {
          const score = { quality: song.quality, popularity: song.popularity };
          sources[song.id] = { ...sources[song.id], score };
          await storage.saveSource(song.id, sources[song.id]);
        }
        if (
          song.albumIds.some((id) => !current.albumIds.includes(id)) ||
          song.artistIds.some((id) => !current.artistIds.includes(id)) ||
          (!current.youtubeId && song.youtubeId) ||
          (!current.backupYoutubeId && song.backupYoutubeId)
        ) {
          additions.songs.push({
            ...current,
            youtubeId: current.youtubeId ?? song.youtubeId,
            backupYoutubeId: current.backupYoutubeId ?? song.backupYoutubeId,
            albumIds: [...new Set([...current.albumIds, ...song.albumIds])],
            artistIds: [...new Set([...current.artistIds, ...song.artistIds])],
          });
        }
      }
      extra = mergeCatalog(additions, extra);
      await storage.saveAdditions(extra);
      localStorage.removeItem("musicbracket.catalog");
    }
  } catch {
    warning =
      "Your local catalog couldn’t be loaded. The built-in collection and saved brackets are available. You can reimport a catalog in Music library.";
  }
  const catalog = mergeCatalog(base, extra);
  catalog.songs = catalog.songs.map((song) => {
    // The source catalog stores provenance; the production build flattens it.
    const published =
      song.streamCount == null && song.popularitySource?.streams != null
        ? { ...song, streamCount: song.popularitySource.streams }
        : song;
    return applyScore(published, sources[song.id]?.score);
  });
  return { catalog, warning };
}
