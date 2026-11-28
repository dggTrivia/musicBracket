import { TriangleAlert, Disc3, ArrowRight } from "lucide-react";
import type { Song, Album } from "../types";
const streamCountFormat = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function SongScores({
  song,
  streamCount,
}: {
  song: Song;
  streamCount?: number;
}) {
  const streams =
    streamCount ?? song.streamCount ?? song.popularitySource?.streams;
  const hasStreams =
    typeof streams === "number" &&
    Number.isSafeInteger(streams) &&
    streams >= 0;
  return (
    <div className="song-scores">
      <span>
        Quality <strong>{(song.quality / 10).toFixed(2)}/10</strong>
        {(song.qualityEstimated ??
          /^Quality: .*estimate/i.test(song.scoreSource)) && (
          <span
            className="quality-estimate"
            role="img"
            aria-label="Fallback quality score"
            title="Fallback quality score · No verified RYM rating was used."
          >
            <TriangleAlert size={13} aria-hidden="true" />
          </span>
        )}
      </span>
      <span>
        Popularity <strong>{Math.round(song.popularity)}/100</strong>{" "}
        {hasStreams && (
          <em title={`${streams.toLocaleString()} Spotify streams`}>
            ({streamCountFormat.format(streams)} streams)
          </em>
        )}
      </span>
    </div>
  );
}

export function Cover({ song, albums }: { song: Song; albums: Album[] }) {
  const album =
    albums.find((a) => a.id === song.albumId) ||
    albums.find((a) => song.albumIds.includes(a.id));
  return (
    <img
      className="cover-thumb"
      src={album?.cover || "/record.svg"}
      alt=""
      onError={(e) => {
        e.currentTarget.onerror = null;
        e.currentTarget.src = "/record.svg";
      }}
    />
  );
}
export function PageTitle({ title, text }: { title: string; text: string }) {
  return (
    <div className="page-intro compact">
      <div>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </div>
  );
}
export function Empty({
  title,
  text,
  action,
  onAction,
}: {
  title: string;
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="empty-state">
      <Disc3 size={40} />
      <h2>{title}</h2>
      <p>{text}</p>
      <button className="primary" onClick={onAction}>
        {action}
        <ArrowRight size={16} />
      </button>
    </div>
  );
}
