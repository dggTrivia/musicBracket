import { useId, useState } from "react";
import { LayoutGrid, List, Info } from "lucide-react";
export type PickerView = "grid" | "list";
export function PickerViewControl({
  name,
  view,
  onChange,
}: {
  name: "Artist" | "Album";
  view: PickerView;
  onChange: (view: PickerView) => void;
}) {
  return (
    <div className="picker-view" role="group" aria-label={`${name} view`}>
      <button
        type="button"
        aria-label={`${name} grid view`}
        title="Grid view"
        aria-pressed={view === "grid"}
        onClick={() => onChange("grid")}
      >
        <LayoutGrid size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`${name} list view`}
        title="List view"
        aria-pressed={view === "list"}
        onClick={() => onChange("list")}
      >
        <List size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
export function SongWeightControl({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const quality = 100 - value;
  return (
    <div className="field range-label song-weight">
      <SettingLabel id="setup-weight" label="Quality vs. popularity">
        This mix ranks songs for smaller brackets and seeds the matchups. If you
        enter every song, it only changes the seeding. Quality uses Rate Your
        Music scores where available.
      </SettingLabel>
      <output
        htmlFor="setup-weight"
        className="song-weight-summary"
        aria-live="off"
      >
        <span>{quality}% quality</span>
        <span>{value}% popularity</span>
      </output>
      <div className="song-weight-track">
        <span
          className="song-weight-tooltip"
          aria-hidden="true"
          style={{ left: `clamp(80px, ${value}%, calc(100% - 80px))` }}
        >
          {quality}% quality · {value}% popularity
        </span>
        <input
          id="setup-weight"
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          aria-valuetext={`${quality}% quality, ${value}% popularity`}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <div className="song-weight-ticks" aria-hidden="true">
          {[0, 25, 50, 75, 100].map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
        </div>
      </div>
      <div className="range-ends">
        <span>All quality</span>
        <span>All popularity</span>
      </div>
    </div>
  );
}

export function SettingLabel({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: string;
}) {
  const tooltipId = useId();
  const [showHelp, setShowHelp] = useState(false);
  return (
    <span className="setting-label">
      <label htmlFor={id}>{label}</label>
      <span
        className="setting-help"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") setShowHelp(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setShowHelp(false);
        }}
      >
        <button
          type="button"
          aria-label={`About ${label}`}
          aria-describedby={tooltipId}
          onFocus={() => setShowHelp(true)}
          onBlur={() => setShowHelp(false)}
          onClick={() => setShowHelp(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setShowHelp(false);
          }}
        >
          <Info size={15} aria-hidden="true" />
        </button>
        <span role="tooltip" id={tooltipId} hidden={!showHelp}>
          {children}
        </span>
      </span>
    </span>
  );
}
