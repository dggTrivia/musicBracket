import { ComparisonInvite } from "./Comparison";
import { useState, useEffect, useRef, useId } from "react";
import { Trophy, Trash2, Download, Maximize2, Play, Link2 } from "lucide-react";
import type { HistoryEntry } from "../types";
import type { ResultView } from "../share";
import { storage, download } from "../storage";
import { imageModes, imageShareLabel } from "../imageViews";
import { HistoryImageDialog } from "./HistoryImageDialog";
type ImageMode = ResultView;
export function HistoryCard({
  entry: savedEntry,
  onOpen,
  onShare,
  onSharePlayable,
  onDelete,
}: {
  entry: HistoryEntry;
  onOpen?: (mode: ResultView) => void;
  onShare: (mode: ImageMode, image?: Blob) => void;
  onSharePlayable?: () => void;
  onDelete: () => void;
}) {
  const [entry, setEntry] = useState(savedEntry);
  const card = useRef<HTMLElement>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    if (!savedEntry.summary) {
      setEntry(savedEntry);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((item) => item.isIntersecting)) return;
        observer.disconnect();
        storage
          .historyEntry(savedEntry.id)
          .then(setEntry)
          .catch((error) => setLoadError(error.message));
      },
      { rootMargin: "160px" },
    );
    if (card.current) observer.observe(card.current);
    return () => observer.disconnect();
  }, [savedEntry]);
  const [url, setUrl] = useState("");
  const [previewMode, setPreviewMode] = useState<ResultView | null>(null);
  const titleId = useId();
  const final16 = entry.entrantCount > 16 ? entry.top : undefined;
  const previewImage =
    previewMode === "top8"
      ? entry.top8
      : previewMode === "top"
        ? final16
        : entry.full;
  const defaultName = `${entry.artist} · ${entry.entrantCount} songs`;
  const customName = entry.result
    ? entry.result.definition.options.name.trim()
    : entry.name === defaultName
      ? ""
      : entry.name.trim();
  const unit =
    entry.result?.definition.options.mode === "albums" ? "album" : "song";
  const title = customName || `${entry.artist} ${unit} bracket`;
  useEffect(() => {
    const src = URL.createObjectURL(entry.full);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [entry.full]);
  return (
    <article ref={card} className="history-card" aria-labelledby={titleId}>
      {loadError && <p role="alert">{loadError}</p>}
      <button
        type="button"
        className="history-image"
        aria-label={`View full bracket image for ${title}`}
        aria-haspopup="dialog"
        disabled={!url || entry.summary}
        onClick={() => setPreviewMode("full")}
      >
        <img src={url || undefined} alt="" />
        <span className="history-image-icon">
          <Maximize2 size={15} aria-hidden="true" />
        </span>
      </button>
      <div className="history-details">
        <div className="history-description">
          <div>
            <h2 id={titleId}>{title}</h2>
            {entry.winner && (
              <p className="history-winner">
                <Trophy size={14} /> {entry.winner}
              </p>
            )}
            <p>
              {customName && customName !== entry.artist
                ? `${entry.artist} · `
                : ""}
              {entry.entrantCount} {unit}s ·{" "}
              {new Date(entry.completedAt).toLocaleDateString(undefined, {
                dateStyle: "medium",
              })}
            </p>
          </div>
          <button
            className="icon-button"
            aria-label={`Delete result for ${title}`}
            onClick={onDelete}
          >
            <Trash2 size={16} />
          </button>
        </div>
        <fieldset
          className="history-actions"
          disabled={entry.summary}
          aria-labelledby={titleId}
        >
          <button
            className="history-action"
            onClick={() =>
              download(entry.full, `${entry.artist}-full-bracket.png`)
            }
          >
            <Download size={14} /> Download PNG
          </button>
          {final16 && (
            <button
              className="history-action"
              aria-haspopup="dialog"
              onClick={() => setPreviewMode("top")}
            >
              <Maximize2 size={14} /> View Final 16
            </button>
          )}
          {onSharePlayable && (
            <button className="history-action" onClick={onSharePlayable}>
              <Play size={15} /> Share playable bracket
            </button>
          )}
          {entry.top8 && entry.entrantCount > 8 && (
            <button
              className="text-button"
              onClick={() => setPreviewMode("top8")}
            >
              <Maximize2 size={14} /> View Final 8
            </button>
          )}
          {onOpen && (
            <button className="history-action" onClick={() => onOpen("full")}>
              Open result
            </button>
          )}
          {imageModes(entry.entrantCount)
            .filter(
              (mode) =>
                mode === "full" ||
                (mode === "top"
                  ? entry.top || entry.result
                  : entry.top8 || entry.result),
            )
            .map((mode) => (
              <button
                key={mode}
                className="history-action"
                onClick={() =>
                  onShare(
                    mode,
                    mode === "top8"
                      ? entry.top8
                      : mode === "top"
                        ? entry.top
                        : entry.full,
                  )
                }
              >
                <Link2 size={14} /> Share {imageShareLabel(mode)}
              </button>
            ))}
        </fieldset>
        {entry.result && <ComparisonInvite run={entry.result} />}
      </div>
      {previewMode && previewImage && (
        <HistoryImageDialog
          title={`${title} · ${previewMode === "top8" ? "Final 8" : previewMode === "top" ? "Final 16" : "Full bracket"}`}
          image={previewImage}
          filename={`${entry.artist}-${previewMode === "top8" ? "final-8" : previewMode === "top" ? "final-16" : "full-bracket"}.png`}
          onClose={() => setPreviewMode(null)}
        />
      )}
    </article>
  );
}
