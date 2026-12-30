import { useEffect, useRef, useState, useLayoutEffect, useId } from "react";
import { X, Download, Trophy, Link2, Check, Play } from "lucide-react";
import type { Run, Song, SourceOverride } from "../types";
import type { ResultView } from "../share";
import { challengeSnapshot } from "../share";
import { exportBracket } from "../exports";
import { imageModes } from "../imageViews";
import {
  bracketState,
  currentMatch,
  entrantNoun,
  entrantTitle,
  matchRoundTitle,
  outcomes,
  slotEntrant,
  songArtist,
  visibleMatches,
} from "../engine";
import { download } from "../storage";
import { SongPlayer } from "../Player";
import { useDialogFocus } from "../useDialogFocus";
import { Cover } from "./MusicDetails";
function resultModes(run: Run): ResultView[] {
  return imageModes(run.definition.songs.length);
}

export type ResultTheme = Parameters<typeof exportBracket>[2];

export function SharedResultImage({
  result,
  theme,
  status,
}: {
  result?: { run: Run; mode: ResultView };
  theme: ResultTheme;
  status: string;
}) {
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  const mode =
    result && resultModes(result.run).includes(result.mode)
      ? result.mode
      : "full";
  useEffect(() => {
    setImage("");
    setFailed(false);
    if (!result) return;
    let cancelled = false;
    let url = "";
    exportBracket(
      result.run,
      mode === "full" ? "full" : "top",
      theme,
      mode === "top8" ? 8 : 16,
    )
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setImage(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [result, mode, theme]);
  const label =
    mode === "top8" ? "Final 8" : mode === "top" ? "Final 16" : "Full bracket";
  return (
    <main className="shared-result-image">
      {image ? (
        <>
          <a
            className="secondary result-share"
            href={image}
            download={
              mode === "top8"
                ? "final-8.png"
                : mode === "top"
                  ? "final-16.png"
                  : "full-bracket.png"
            }
          >
            <Download size={15} /> Download PNG
          </a>
          <img
            src={image}
            alt={`${label} results for ${result?.run.definition.options.name || result?.run.definition.artist.name}`}
          />
        </>
      ) : (
        <p role="status">
          {failed
            ? "The result image could not be generated. Reload to try again."
            : status}
        </p>
      )}
    </main>
  );
}

export function freezeResult(
  run: Run,
  sources: Record<string, SourceOverride>,
) {
  return {
    ...run,
    definition: challengeSnapshot(run.definition, {
      ...run.definition.sharedSources,
      ...sources,
    }),
  };
}

export function championSong(run: Run) {
  const winner = outcomes(run)[run.definition.matches.at(-1)!.id];
  return run.definition.songs.find((song) => song.id === winner);
}

export function ResultSong({
  run,
  song,
  artistName,
  source,
  volume,
}: {
  run?: Run;
  song?: Song;
  artistName?: string;
  source?: SourceOverride;
  volume: number;
}) {
  const [active, setActive] = useState(false);
  if (!song) return null;
  return (
    <div className="result-song-player">
      <SongPlayer
        song={song}
        artistName={artistName ?? (run ? songArtist(run.definition, song) : "")}
        source={{ ...run?.definition.sharedSources?.[song.id], ...source }}
        volume={volume}
        active={active}
        onActivate={() => setActive(true)}
      />
    </div>
  );
}

export function ListenDialog({
  run,
  song,
  artistName,
  source,
  volume,
  onClose,
}: {
  run?: Run;
  song: Song;
  artistName?: string;
  source?: SourceOverride;
  volume: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="bracket-prompt result-listen-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="result-listen-content">
        <div className="share-heading">
          <h2 id={titleId}>{song.title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close player"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>
        <ResultSong
          key={song.id}
          run={run}
          song={
            run?.definition.songs.find((item) => item.id === song.id) ?? song
          }
          artistName={artistName}
          source={source}
          volume={volume}
        />
      </div>
    </dialog>
  );
}

export function ResultDialog({
  result,
  status,
  covered,
  theme,
  onClose,
  onMode,
  onShare,
  onListen,
}: {
  result?: { run: Run; mode: ResultView; shared?: boolean };
  status: string;
  covered: boolean;
  theme: Parameters<typeof exportBracket>[2];
  onClose: () => void;
  onMode: (mode: ResultView) => void;
  onShare?: (result: { run: Run; mode: ResultView }) => void;
  onListen: (run: Run, song: Song) => void;
}) {
  useDialogFocus(!covered, ".finished-result-dialog", onClose);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const run = result?.run;
  const champion = run && championSong(run);
  const mode =
    result && run && resultModes(run).includes(result.mode)
      ? result.mode
      : "full";
  return (
    <div className="dialog-backdrop">
      <section
        className="bracket-prompt finished-result-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="finished-result-heading"
      >
        <div className="share-heading">
          <h2 id="finished-result-heading">
            {run
              ? run.definition.options.name || run.definition.artist.name
              : "Bracket result"}
          </h2>
          <button
            className="icon-button"
            aria-label="Close result"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>
        {status && <p role="status">{status}</p>}
        {run && (
          <>
            <p className="result-champion">
              <Trophy size={17} /> Winner ·{" "}
              {champion && entrantTitle(run.definition, champion)}
            </p>
            <div className="inline finished-result-actions">
              {resultModes(run).length > 1 &&
                resultModes(run).map((view) => (
                  <button
                    className={view === mode ? "primary" : "secondary"}
                    key={view}
                    aria-pressed={view === mode}
                    onClick={() => onMode(view)}
                  >
                    {view === "top8"
                      ? "Final 8"
                      : view === "top"
                        ? "Final 16"
                        : "Full bracket"}
                  </button>
                ))}
              {onShare && (
                <button
                  className="secondary result-share"
                  onClick={() => onShare({ run, mode })}
                >
                  <Link2 size={15} /> Share result image
                </button>
              )}
              <button
                className="secondary"
                disabled={exporting}
                onClick={async () => {
                  setError("");
                  setExporting(true);
                  try {
                    download(
                      await exportBracket(
                        run,
                        mode === "full" ? "full" : "top",
                        theme,
                        mode === "top8" ? 8 : 16,
                      ),
                      mode === "top8"
                        ? "final-8.png"
                        : mode === "top"
                          ? "final-16.png"
                          : "full-bracket.png",
                    );
                  } catch {
                    setError("The image couldn't be exported. Try again.");
                  } finally {
                    setExporting(false);
                  }
                }}
              >
                <Download size={15} />{" "}
                {exporting ? "Exporting…" : "Download PNG"}
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            <BracketTree
              run={run}
              mode={mode}
              onListen={(song) => onListen(run, song)}
            />
          </>
        )}
      </section>
    </div>
  );
}

export function BracketTree({
  run,
  mode = "full",
  onListen,
}: {
  run: Run;
  mode?: ResultView;
  onListen?: (song: Song) => void;
}) {
  const definition = run.definition;
  const state = bracketState(run);
  const won = state.won;
  const current = currentMatch(run);
  const blind = definition.options.blind && Boolean(current);
  const matches = visibleMatches(
    run,
    mode === "full" ? undefined : mode === "top8" ? 8 : 16,
  );
  const rounds = [...new Set(matches.map((match) => match.round))];
  const titleByRound = new Map(
    [...new Set(definition.matches.map((match) => match.round))].map(
      (round) => [round, matchRoundTitle(definition, round)],
    ),
  );
  const songById = new Map(definition.songs.map((song) => [song.id, song]));
  const labels = new Map<string, string>();
  const counted = new Map<number, number>();
  for (const match of definition.matches) {
    const index = (counted.get(match.round) ?? 0) + 1;
    counted.set(match.round, index);
    labels.set(match.id, `${titleByRound.get(match.round)}, match ${index}`);
  }
  const [zoom, setZoom] = useState(1);
  const tree = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; loser: boolean }[]>([]);
  useLayoutEffect(() => {
    const el = tree.current;
    if (!el) return;
    const redraw = () => {
      const root = el.getBoundingClientRect();
      const result: { d: string; loser: boolean }[] = [];
      const nodes = new Map(
        [...el.querySelectorAll<HTMLElement>("[data-match]")].map((node) => [
          node.dataset.match,
          node,
        ]),
      );
      for (const node of el.querySelectorAll<HTMLElement>("[data-from]")) {
        const source = nodes.get(node.dataset.from);
        if (!source) continue;
        const a = source.getBoundingClientRect(),
          b = node.getBoundingClientRect();
        const x1 = (a.right - root.left) / zoom,
          y1 = (a.top + a.height / 2 - root.top) / zoom,
          x2 = (b.left - root.left) / zoom,
          y2 = (b.top + b.height / 2 - root.top) / zoom;
        result.push({
          d: `M ${x1} ${y1} H ${(x1 + x2) / 2} V ${y2} H ${x2}`,
          loser: node.dataset.loser === "true",
        });
      }
      setPaths(result);
    };
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(el);
    return () => observer.disconnect();
  }, [run, zoom, mode]);
  return (
    <>
      <label className="zoom-control">
        Zoom{" "}
        <input
          type="range"
          min="40"
          max="120"
          value={zoom * 100}
          onChange={(e) => setZoom(+e.target.value / 100)}
        />
        <span>{Math.round(zoom * 100)}%</span>
      </label>
      <div className="bracket-scroll">
        <div className="bracket-tree" ref={tree} style={{ zoom }}>
          <svg
            className="tree-connectors"
            width="100%"
            height="100%"
            aria-hidden="true"
          >
            {paths.map(({ d, loser }, i) => (
              <path
                key={i}
                d={d}
                fill="none"
                stroke="var(--line)"
                strokeWidth="1"
                strokeDasharray={loser ? "5 4" : undefined}
              />
            ))}
          </svg>
          {rounds.map((r) => (
            <div className="bracket-round" key={r}>
              <h3>{titleByRound.get(r)}</h3>
              <div className="round-matches">
                {matches
                  .filter((m) => m.round === r)
                  .map((m) => (
                    <div
                      className={`tree-match ${current?.id === m.id ? "tree-current" : ""} ${won[m.id] ? "tree-complete" : ""}`}
                      key={m.id}
                      data-match={m.id}
                    >
                      <small>
                        {m.slots.length === 1
                          ? "Bye"
                          : `${m.slots.length} ${entrantNoun(definition, m.slots.length)}`}
                        {m.branch === "reset" &&
                        !won[m.id] &&
                        current?.id !== m.id
                          ? " · If needed"
                          : ""}
                        {current?.id === m.id ? " · You are here" : ""}
                      </small>
                      {m.slots.map((slot, i) => {
                        const id = slotEntrant(slot, state);
                        const song = songById.get(id);
                        const title = song && entrantTitle(definition, song);
                        return (
                          <div
                            key={i}
                            data-from={
                              "matchId" in slot ? slot.matchId : undefined
                            }
                            data-loser={
                              "matchId" in slot && slot.advance === "loser"
                                ? "true"
                                : undefined
                            }
                            className={
                              won[m.id] === id && id ? "tree-winner" : ""
                            }
                          >
                            {song ? (
                              <>
                                {blind ? (
                                  <img
                                    className="cover-thumb"
                                    src="/record.svg"
                                    alt=""
                                  />
                                ) : (
                                  <Cover
                                    song={song}
                                    albums={definition.albums}
                                  />
                                )}
                                <span>
                                  {blind ? (
                                    `Entry ${i + 1}`
                                  ) : onListen ? (
                                    <button
                                      className="tree-listen"
                                      onClick={() => onListen(song)}
                                      aria-label={`Listen to ${song.title}`}
                                    >
                                      <Play size={12} /> {title}
                                    </button>
                                  ) : (
                                    title
                                  )}
                                  {!blind &&
                                    (definition.options.mode === "albums" ||
                                      definition.artists) && (
                                      <small className="tree-artist">
                                        {definition.options.mode === "albums"
                                          ? `Sample · ${song.title}`
                                          : songArtist(definition, song)}
                                      </small>
                                    )}
                                </span>
                                {won[m.id] === id && <Check size={13} />}
                              </>
                            ) : (
                              <span className="tbd">
                                {"matchId" in slot &&
                                  `${slot.advance === "loser" ? "Loser" : "Winner"} of ${labels.get(slot.matchId)}`}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
