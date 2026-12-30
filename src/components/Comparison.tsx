import { useId, useRef, useState } from "react";
import { Copy, GitCompareArrows, Trophy } from "lucide-react";
import {
  compareRunChoices,
  createComparisonLink,
  winningPath,
  type ComparisonResult,
  type ComparisonRun,
} from "../comparison";
import {
  entrantNoun,
  entrantTitle,
  matchRoundTitle,
  songArtist,
} from "../engine";
import type { Run, Song } from "../types";
import { Cover } from "./MusicDetails";
import "../comparison.css";

export function ComparisonInvite({ run }: { run: Run }) {
  const linkField = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const copy = async () => {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const url =
        link || (await createComparisonLink(run, window.location.href));
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        setStatus("Comparison link copied.");
      } catch {
        setStatus("Copy the link from the field below.");
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The comparison link could not be created. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="compare-invite">
      <summary>
        <GitCompareArrows size={17} aria-hidden="true" />
        Compare with a friend
      </summary>
      <div className="compare-invite-body">
        <p>
          Send a link to the same bracket. The link includes your picks, and
          your friend sees the comparison after they finish.
        </p>
        <button
          className="secondary"
          type="button"
          onClick={() => void copy()}
          disabled={busy}
        >
          <Copy size={15} aria-hidden="true" />
          {busy ? "Creating link…" : "Copy comparison link"}
        </button>
        {link && (
          <input
            ref={linkField}
            aria-label="Comparison link"
            value={link}
            readOnly
            onFocus={() => linkField.current?.select()}
          />
        )}
        {status && <small role="status">{status}</small>}
        {error && <small role="alert">{error}</small>}
      </div>
    </details>
  );
}

function WinnerTrack({
  run,
  song,
  label,
}: {
  run: Run;
  song: Song;
  label: string;
}) {
  return (
    <div className="compare-winner">
      <Cover song={song} albums={run.definition.albums} />
      <div>
        <small>{label}</small>
        <strong>{entrantTitle(run.definition, song)}</strong>
        <span>{songArtist(run.definition, song)}</span>
      </div>
    </div>
  );
}

export function RunComparison({
  run,
  friend,
}: {
  run: ComparisonRun;
  friend?: ComparisonResult;
}) {
  const titleId = useId();
  const comparison = compareRunChoices(run, friend);
  if (!comparison) return null;
  const {
    yourWinner,
    theirWinner,
    identical,
    agreed,
    differences,
    championRound,
  } = comparison;
  const finish = (round: number) =>
    round === championRound
      ? "Champion"
      : `Out · ${matchRoundTitle(run.definition, round)}`;

  return (
    <section className="run-comparison" aria-labelledby={titleId}>
      <div className="compare-heading">
        <h2 id={titleId}>Your friend comparison</h2>
        <div className="compare-agreement">
          <strong>
            {identical ? Math.round((agreed / identical) * 100) : 0}%
          </strong>
          <span>
            agreement · {agreed} of {identical} identical{" "}
            {identical === 1 ? "matchup" : "matchups"}
          </span>
        </div>
      </div>
      <div className="compare-winners">
        <WinnerTrack run={run} song={yourWinner} label="Your winner" />
        <WinnerTrack run={run} song={theirWinner} label="Friend’s winner" />
      </div>
      {differences.length ? (
        <table className="compare-differences">
          <caption>Biggest disagreements</caption>
          <thead>
            <tr>
              <th scope="col">
                {run.definition.options.mode === "albums" ? "Album" : "Song"}
              </th>
              <th scope="col">You</th>
              <th scope="col">Friend</th>
            </tr>
          </thead>
          <tbody>
            {differences.slice(0, 5).map(({ song, yours, theirs }) => (
              <tr key={song.id}>
                <th scope="row">{entrantTitle(run.definition, song)}</th>
                <td>{finish(yours)}</td>
                <td>{finish(theirs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="compare-same-picks">
          {agreed === run.picks.length
            ? "You made the same picks all the way through."
            : "Every entry finished at the same stage."}
        </p>
      )}
    </section>
  );
}

export function WinnerShowcase({ run }: { run: Run }) {
  const path = winningPath(run);
  if (!path) return null;
  const { song, wins, defeated } = path;
  const album = run.definition.albums.find((item) => item.id === song.albumId);
  const count = run.definition.songs.length;
  return (
    <div className="winner-showcase">
      <div className="winner-showcase-art">
        <Cover song={song} albums={run.definition.albums} />
      </div>
      <div className="winner-showcase-details">
        <span className="winner-showcase-label">
          <Trophy size={17} aria-hidden="true" /> Your winner
        </span>
        <h1>{entrantTitle(run.definition, song)}</h1>
        <p>
          {songArtist(run.definition, song)}
          {album && run.definition.options.mode !== "albums" && (
            <> · {album.title}</>
          )}
        </p>
        <div className="winner-showcase-stats">
          <span>
            {count} {entrantNoun(run.definition, count)}
          </span>
          <span>
            {wins} {wins === 1 ? "matchup win" : "matchup wins"}
          </span>
          <span>
            {run.picks.length} {run.picks.length === 1 ? "pick" : "picks"} made
          </span>
        </div>
        {defeated.length > 0 && (
          <details className="winner-showcase-path">
            <summary>Road to the title</summary>
            <p>
              {defeated
                .map((opponent) => entrantTitle(run.definition, opponent))
                .join(" · ")}
            </p>
          </details>
        )}
      </div>
    </div>
  );
}
