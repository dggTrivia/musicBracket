import { useMemo, useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Flag,
  Play,
  Search,
  Upload,
} from "lucide-react";
import { Cover, PageTitle } from "./MusicDetails";
import type { Catalog, Artist, Song } from "../types";
import type { LocalSource } from "../catalogStore";

const pageSize = 50;
const compact = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
const filters = [
  "All tracks",
  "Missing video",
  "Estimated quality",
  "Missing streams",
  "Flagged videos",
];
export function CollectionBrowser({
  catalog,
  artists,
  sources,
  onEdit,
  onPlay,
  onImport,
  onReport,
}: {
  catalog: Catalog;
  artists: Artist[];
  sources: Record<string, LocalSource>;
  onEdit: (song: Song) => void;
  onPlay: (song: Song, artist: string) => void;
  onImport: () => void;
  onReport: (id: string) => void;
}) {
  const [artist, setArtist] = useState("all"),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState(0),
    [sort, setSort] = useState("Catalog order"),
    [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => {
    const albums = new Map(catalog.albums.map((a) => [a.id, a]));
    const names = new Map(artists.map((a) => [a.id, a.name]));
    return catalog.songs.map((song) => {
      const album = albums.get(song.albumId);
      const credit = song.artistIds
        .map((id) => names.get(id))
        .filter(Boolean)
        .join(" & ");
      return {
        song,
        album,
        credit,
        index: normalize([song.title, credit, album?.title].join(" ")),
      };
    });
  }, [catalog, artists]);
  const { counts, rows, verified } = useMemo(() => {
    const counts = filters.map(() => 0);
    let verified = 0;
    const term = normalize(query);
    const rows = entries.filter(({ song, index }) => {
      if (artist !== "all" && !song.artistIds.includes(artist)) return false;
      const local = sources[song.id];
      const estimated =
        song.qualityEstimated ?? /^Quality: .*estimate/i.test(song.scoreSource);
      if (!estimated && /RYM/i.test(song.scoreSource)) verified++;
      const tags = [
        true,
        !(local?.primary || song.youtubeId),
        estimated,
        song.streamCount == null,
        local?.reported,
      ];
      tags.forEach((tag, i) => {
        if (tag) counts[i]++;
      });
      return tags[filter] && index.includes(term);
    });
    if (sort !== "Catalog order")
      rows.sort((a, b) => {
        switch (sort) {
          case "Quality":
            return b.song.quality - a.song.quality;
          case "Popularity":
            return b.song.popularity - a.song.popularity;
          case "Streams":
            return (b.song.streamCount ?? -1) - (a.song.streamCount ?? -1);
          case "Release year":
            return (b.album?.year ?? 0) - (a.album?.year ?? 0);
          case "Album":
            return (a.album?.title ?? "").localeCompare(b.album?.title ?? "");
          default:
            return a.song.title.localeCompare(b.song.title);
        }
      });
    return { counts, rows, verified };
  }, [entries, artist, sources, query, filter, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const changePage = (n: number) => {
    setPage(n);
    top.current?.scrollIntoView({ block: "start" });
  };
  const pager = (
    <div className="collection-pager">
      <span role="status">
        {rows.length
          ? `${current * pageSize + 1}–${Math.min((current + 1) * pageSize, rows.length)} of ${rows.length.toLocaleString()}`
          : "No matching tracks"}
      </span>
      {pages > 1 && (
        <>
          <button
            className="icon-button"
            aria-label="Previous page"
            disabled={!current}
            onClick={() => changePage(current - 1)}
          >
            <ArrowLeft size={17} />
          </button>
          <select
            aria-label="Page"
            value={current}
            onChange={(e) => changePage(+e.target.value)}
          >
            {Array.from({ length: pages }, (_, n) => (
              <option key={n} value={n}>
                {n + 1} / {pages}
              </option>
            ))}
          </select>
          <button
            className="icon-button"
            aria-label="Next page"
            disabled={current >= pages - 1}
            onClick={() => changePage(current + 1)}
          >
            <ArrowRight size={17} />
          </button>
        </>
      )}
    </div>
  );
  return (
    <>
      <PageTitle
        title="Music library"
        text={`${artist === "all" ? artists.length + " artists" : artists.find((a) => a.id === artist)?.name} · ${catalog.albums.filter((a) => !a.singles && (artist === "all" || a.artistIds.includes(artist))).length} albums · ${counts[0].toLocaleString()} tracks · ${verified.toLocaleString()} verified quality scores`}
      />
      <div className="library-tools" ref={top}>
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="Search library"
            placeholder="Song, artist or album…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label="Filter library by artist"
          value={artist}
          onChange={(e) => {
            setArtist(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All artists</option>
          {artists.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort library"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            setPage(0);
          }}
        >
          {[
            "Catalog order",
            "Song title",
            "Quality",
            "Popularity",
            "Streams",
            "Release year",
            "Album",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button className="secondary" onClick={onImport}>
          <Upload size={15} /> Import catalog
        </button>
      </div>
      <div
        className="collection-filters"
        role="group"
        aria-label="Catalog health"
      >
        {filters.map((label, i) => (
          <button
            key={label}
            className="secondary"
            aria-pressed={filter === i}
            onClick={() => {
              setFilter(i);
              setPage(0);
            }}
          >
            {label} <strong>{counts[i].toLocaleString()}</strong>
          </button>
        ))}
      </div>
      <p className="field-note">
        Select a title to edit it. Flags and edits are saved in this browser.
      </p>
      {pager}
      <div className="library-table">
        <div className="library-table-head">
          <span>Song / album</span>
          <span>Quality / 10</span>
          <span>Popularity</span>
          <span>Video</span>
        </div>
        {rows
          .slice(current * pageSize, (current + 1) * pageSize)
          .map(({ song, album, credit }) => (
            <div className="library-row" key={song.id}>
              <div>
                <button
                  className="icon-button library-play"
                  aria-label={"Play " + song.title}
                  onClick={() => onPlay(song, credit)}
                >
                  <Play size={15} />
                </button>
                <button
                  className="library-song-details"
                  onClick={() => onEdit(song)}
                >
                  <Cover song={song} albums={catalog.albums} />
                  <span>
                    <strong>{song.title}</strong>
                    <small>
                      {credit} · {album?.title} · {album?.year}
                      {song.kind !== "song" ? " · " + song.kind : ""}
                    </small>
                  </span>
                </button>
              </div>
              <span title={song.scoreSource}>
                {(song.quality / 10).toFixed(2)}
                {song.qualityEstimated ? "*" : ""}
              </span>
              <span title={song.scoreSource}>
                {Math.round(song.popularity)}
                {song.streamCount != null && (
                  <small>{compact.format(song.streamCount)} streams</small>
                )}
              </span>
              <span>
                <button className="text-button" onClick={() => onEdit(song)}>
                  {sources[song.id]?.primary || song.youtubeId
                    ? "Edit"
                    : "Add link"}
                </button>
                <button
                  className="icon-button"
                  aria-label={"Flag video for " + song.title}
                  aria-pressed={!!sources[song.id]?.reported}
                  onClick={() => onReport(song.id)}
                >
                  <Flag
                    size={15}
                    fill={sources[song.id]?.reported ? "currentColor" : "none"}
                  />
                </button>
              </span>
            </div>
          ))}
      </div>
      {!rows.length && (
        <button
          className="secondary"
          onClick={() => {
            setQuery("");
            setArtist("all");
            setFilter(0);
            setPage(0);
          }}
        >
          Clear filters
        </button>
      )}
      {rows.length > pageSize && pager}
      <p className="field-note">
        * Estimated quality. Popularity is scored out of 100.
      </p>
    </>
  );
}
