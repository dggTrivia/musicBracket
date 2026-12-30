import { ArrowRight, Play, GitBranch } from "lucide-react";
import type { Definition } from "../types";
import { decisionCount, entrantTitle } from "../engine";

export function ChallengeLanding({
  definition,
  busy,
  full,
  onPlay,
  onBack,
}: {
  definition: Definition;
  busy: boolean;
  full: boolean;
  onPlay: () => void;
  onBack: () => void;
}) {
  const artists = definition.artists?.length
    ? definition.artists
    : [definition.artist];
  const opening = definition.matches
    .filter((m) => m.round === 0 && m.slots.length > 1)
    .slice(0, 2);
  const albumById = new Map(definition.albums.map((a) => [a.id, a]));
  const songById = new Map(definition.songs.map((s) => [s.id, s]));
  const albumsMode = definition.options.mode === "albums";
  const secondChance = definition.options.mode === "secondChance";
  const blind = definition.options.blind;
  const picks = decisionCount(definition);
  const fallback = (event: React.SyntheticEvent<HTMLImageElement>) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = "/record.svg";
  };
  return (
    <section className="challenge-landing">
      <div className="challenge-artwork">
        <div className="challenge-portraits">
          {artists.slice(0, 4).map((artist) => (
            <figure key={artist.id}>
              <img
                src={"/artists/" + artist.id + ".webp?v=2"}
                alt=""
                onError={fallback}
              />
              <figcaption>{artist.name}</figcaption>
            </figure>
          ))}
        </div>
        {!blind && (
          <div
            className="challenge-sleeves"
            aria-label="Albums in this bracket"
          >
            {definition.albums.slice(0, 6).map((album) => (
              <img
                key={album.id}
                src={album.cover || "/record.svg"}
                alt={album.title}
                title={album.title}
                onError={fallback}
              />
            ))}
          </div>
        )}
      </div>
      <div className="challenge-intro">
        <p className="challenge-kind">
          <GitBranch size={16} />{" "}
          {blind ? "Blind listening" : "A bracket to play"}
        </p>
        <h1>
          {definition.options.name.trim() ||
            `${definition.artist.name} ${albumsMode ? "album" : secondChance ? "second-chance" : "song"} bracket`}
        </h1>
        <p className="challenge-artists">
          {artists.map((a) => a.name).join(" · ")}
        </p>
        {full && (
          <p role="status">
            Five active runs are saved. Finish or delete one to start this
            replay.
          </p>
        )}
        <div className="challenge-start">
          <button className="primary" disabled={busy || full} onClick={onPlay}>
            <Play size={20} aria-hidden="true" />
            <span>
              {busy ? "Preparing your bracket…" : "Play this bracket"}
            </span>
            <ArrowRight size={22} aria-hidden="true" />
          </button>
          <div className="challenge-start-details">
            <small>Your picks save on this device.</small>
            <button className="text-button" onClick={onBack}>
              Choose another bracket
            </button>
          </div>
        </div>
        <dl className="challenge-facts">
          {!albumsMode && (
            <div>
              <dt>Songs</dt>
              <dd>{definition.songs.length}</dd>
            </div>
          )}
          <div>
            <dt>Albums</dt>
            <dd>{definition.albums.length}</dd>
          </div>
          <div>
            <dt>Picks to win</dt>
            <dd>{secondChance ? `${picks - 1}–${picks}` : picks}</dd>
          </div>
        </dl>
      </div>
      {opening.length > 0 && (
        <div className="challenge-opening">
          <h2>A taste of the opening round</h2>
          <div className="challenge-matchups">
            {opening.map((match) => (
              <div className="challenge-match" key={match.id}>
                {match.slots.map((slot, i) => {
                  const song =
                    "songId" in slot ? songById.get(slot.songId) : undefined;
                  if (!song) return null;
                  return (
                    <div className="challenge-track" key={song.id}>
                      <img
                        src={
                          (!blind && albumById.get(song.albumId)?.cover) ||
                          "/record.svg"
                        }
                        alt=""
                        loading="lazy"
                        onError={fallback}
                      />
                      <span>
                        <strong>
                          {blind
                            ? `Entry ${i + 1}`
                            : entrantTitle(definition, song)}
                        </strong>
                        {!blind && (
                          <small>
                            {artists
                              .filter((a) => song.artistIds.includes(a.id))
                              .map((a) => a.name)
                              .join(" & ")}
                          </small>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
