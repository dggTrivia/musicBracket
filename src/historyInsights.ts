import {
  bracketState,
  entrantTitle,
  matchRoundTitle,
  selectionScore,
  slotEntrant,
  songArtist,
} from "./engine";
import type { HistoryEntry } from "./types";

interface Track {
  id: string;
  title: string;
  artist: string;
}

interface RankedTrack extends Track {
  wins: number;
}

export interface HeadToHead {
  tracks: [RankedTrack, RankedTrack];
  played: number;
  latest: { winner: string; at: string };
}

export interface HistoryUpset {
  runId: string;
  bracket: string;
  round: string;
  at: string;
  winner: Track;
  favorite: Track;
  gap: number;
}

function creditWin<T extends { id: string }>(
  records: Map<string, T & { wins: number }>,
  item: T,
) {
  const record = records.get(item.id) ?? { ...item, wins: 0 };
  record.wins++;
  records.set(item.id, record);
}

export function historyInsights(history: HistoryEntry[]) {
  let picks = 0;
  const artists = new Map<string, number>();
  const champions = new Map<string, RankedTrack>();
  const albums = new Map<string, RankedTrack>();
  const artistChampions = new Map<
    string,
    { id: string; name: string; wins: number }
  >();
  const pairs = new Map<string, HeadToHead>();
  const upsets: HistoryUpset[] = [];

  for (const entry of history) {
    const run = entry.result;
    const credits = new Set(
      (run?.definition.artists ?? []).map((artist) => artist.name),
    );
    if (!credits.size) credits.add(entry.artist);
    for (const name of credits) {
      if (name) artists.set(name, (artists.get(name) ?? 0) + 1);
    }

    if (!run) continue;
    const state = bracketState(run);
    const final = run.definition.matches.at(-1);
    const winnerId = final && state.won[final.id];
    if (!winnerId) continue;
    const albumById = new Map(
      run.definition.albums.map((album) => [album.id, album]),
    );
    const lineup = run.definition.artists?.length
      ? run.definition.artists
      : [run.definition.artist];
    const entrants = new Map(
      run.definition.songs.map((song) => [
        song.id,
        {
          track: {
            id: song.id,
            title: entrantTitle(run.definition, song),
            artist: songArtist(run.definition, song),
          },
          song,
          album:
            albumById.get(song.albumId) ??
            song.albumIds.map((id) => albumById.get(id)).find(Boolean),
          score: selectionScore(song, run.definition.options.popularityWeight),
        },
      ]),
    );
    const champion = entrants.get(winnerId);
    if (champion) {
      creditWin(champions, champion.track);
      const artistIds =
        run.definition.options.mode === "albums"
          ? (champion.album?.artistIds ?? champion.song.artistIds)
          : champion.song.artistIds;
      for (const artist of lineup) {
        if (artistIds.includes(artist.id)) creditWin(artistChampions, artist);
      }
    }
    let upset: HistoryUpset | undefined;
    for (const match of run.definition.matches) {
      const win = state.won[match.id];
      if (!win || match.slots.length < 2 || state.skipped.has(match.id))
        continue;
      picks++;
      const winner = entrants.get(win);
      if (!winner) continue;
      if (winner.album) {
        const { album } = winner;
        const albumArtists = lineup
          .filter((artist) => album.artistIds.includes(artist.id))
          .map((artist) => artist.name);
        creditWin(albums, {
          id: album.id,
          title: album.title,
          artist:
            album.credit || albumArtists.join(" & ") || winner.track.artist,
        });
      }

      const ids = match.slots.map((slot) => slotEntrant(slot, state));
      for (const id of ids) {
        const opponent = entrants.get(id);
        if (!opponent || id === win) continue;
        const gap = opponent.score - winner.score;
        if (gap <= (upset?.gap ?? 0)) continue;
        upset = {
          runId: run.id,
          bracket: entry.name,
          round: matchRoundTitle(run.definition, match.round),
          at: entry.completedAt,
          winner: winner.track,
          favorite: opponent.track,
          gap,
        };
      }

      if (ids.length !== 2) continue;
      ids.sort();
      const first = entrants.get(ids[0])?.track;
      const second = entrants.get(ids[1])?.track;
      if (!first || !second) continue;
      const key = JSON.stringify(ids);
      const row = pairs.get(key) ?? {
        tracks: [
          { ...first, wins: 0 },
          { ...second, wins: 0 },
        ],
        played: 0,
        latest: { winner: win, at: entry.completedAt },
      };
      row.played++;
      row.tracks[win === first.id ? 0 : 1].wins++;
      if (entry.completedAt >= row.latest.at)
        row.latest = { winner: win, at: entry.completedAt };
      pairs.set(key, row);
    }
    if (upset) upsets.push(upset);
  }

  return {
    brackets: history.length,
    picks,
    artists: [...artists].sort(
      ([aName, aCount], [bName, bCount]) =>
        bCount - aCount || aName.localeCompare(bName),
    ),
    champions: [...champions.values()].sort(
      (a, b) => b.wins - a.wins || a.title.localeCompare(b.title),
    ),
    favoriteAlbums: [...albums.values()].sort(
      (a, b) => b.wins - a.wins || a.title.localeCompare(b.title),
    ),
    artistChampions: [...artistChampions.values()].sort(
      (a, b) => b.wins - a.wins || a.name.localeCompare(b.name),
    ),
    upsets: upsets.sort((a, b) => b.gap - a.gap || b.at.localeCompare(a.at)),
    headToHead: [...pairs.values()].sort(
      (a, b) => b.played - a.played || b.latest.at.localeCompare(a.latest.at),
    ),
  };
}
