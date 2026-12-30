import { useEffect, useState, useRef } from "react";
import { X, Check } from "lucide-react";
import { parseVideo } from "../Player";
import type { Song, SourceOverride } from "../types";
export function SourceEditor({
  song,
  source,
  onClose,
  onSave,
}: {
  song: Song;
  source: SourceOverride;
  onClose: () => void;
  onSave: (
    value: SourceOverride,
    quality: number,
    popularity: number,
  ) => Promise<void>;
}) {
  const [primary, setPrimary] = useState(
      source.primary || song.youtubeId || "",
    ),
    [backup, setBackup] = useState(source.backup || song.backupYoutubeId || ""),
    [start, setStart] = useState(source.start || 0),
    [quality, setQuality] = useState(song.quality),
    [popularity, setPopularity] = useState(song.popularity),
    [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("input")?.focus();
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const els = ref.current?.querySelectorAll<HTMLElement>("button,input");
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  return (
    <div className="dialog-backdrop">
      <div
        className="source-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${song.title}`}
        ref={ref}
      >
        <div className="dialog-header">
          <h2>{song.title}</h2>
          <button
            className="icon-button"
            onClick={onClose}
            aria-label="Close song details"
          >
            <X size={22} />
          </button>
        </div>
        <p>
          Video edits are saved in this browser. Paste a full YouTube link for
          either video.
        </p>
        <label className="field">
          YouTube link or video ID
          <input
            inputMode="url"
            value={primary}
            onChange={(e) => setPrimary(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…"
          />
        </label>
        <label className="field">
          Backup YouTube link or video ID <small>optional</small>
          <input
            inputMode="url"
            value={backup}
            onChange={(e) => setBackup(e.target.value)}
            placeholder="Only used if the primary fails"
          />
        </label>
        <label className="field">
          Preview starts at (seconds)
          <input
            type="number"
            min="0"
            max="36000"
            value={start}
            onChange={(e) => setStart(Math.max(0, +e.target.value))}
          />
        </label>
        <div className="fields-pair">
          <label className="field">
            Quality / 10
            <input
              type="number"
              min="0"
              max="10"
              step="0.01"
              value={Number((quality / 10).toFixed(2))}
              onChange={(e) =>
                setQuality(
                  Math.min(
                    100,
                    Math.max(0, Math.round(+e.target.value * 100) / 10),
                  ),
                )
              }
            />
          </label>
          <label className="field">
            Popularity / 100
            <input
              type="number"
              min="0"
              max="100"
              value={popularity}
              onChange={(e) =>
                setPopularity(Math.min(100, Math.max(0, +e.target.value)))
              }
            />
          </label>
        </div>
        <p className="field-note">
          Score source: {song.scoreSource}. Score edits affect new brackets
          only.
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <button
          className="primary wide"
          onClick={() => {
            const p = parseVideo(primary),
              b = parseVideo(backup);
            if ((primary.trim() && !p) || (backup.trim() && !b)) {
              setError(
                "Paste a valid YouTube video link or 11-character video ID.",
              );
              return;
            }
            void onSave({ primary: p, backup: b, start }, quality, popularity);
          }}
        >
          Save song details <Check size={16} />
        </button>
      </div>
    </div>
  );
}
