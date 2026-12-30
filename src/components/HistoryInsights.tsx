import { useId, useMemo, useState } from "react";
import { GitCompareArrows, Search } from "lucide-react";
import type { ComparisonRun } from "../comparison";
import {
  historyInsights,
  type HeadToHead,
  type HistoryUpset,
} from "../historyInsights";
import type { HistoryEntry } from "../types";
import { RunComparison } from "./Comparison";

const matchupPageSize = 8;
const upsetPageSize = 5;

function BiggestUpsets({ upsets }: { upsets: HistoryUpset[] }) {
  const [limit, setLimit] = useState(upsetPageSize);
  return (
    <details className="history-insights-list">
      <summary>Biggest upsets</summary>
      <p className="history-insights-context">
        One upset per bracket, ranked by the score gap using that bracket’s
        popularity weighting.
      </p>
      <ol className="history-upsets">
        {upsets
          .slice(0, limit)
          .map(({ runId, bracket, round, at, winner, favorite, gap }) => (
            <li key={runId}>
              <div>
                <strong>{winner.title}</strong> beat {favorite.title}
                <small>
                  {bracket} · {round} ·{" "}
                  <time dateTime={at}>
                    {new Date(at).toLocaleDateString(undefined, {
                      dateStyle: "medium",
                    })}
                  </time>
                </small>
              </div>
              <span className="history-upset-gap">
                {gap < 0.01
                  ? "<0.01"
                  : gap.toLocaleString(undefined, {
                      maximumFractionDigits: 2,
                    })}{" "}
                points
              </span>
            </li>
          ))}
      </ol>
      {upsets.length > limit && (
        <button
          className="text-button history-upsets-more"
          type="button"
          onClick={() => setLimit(limit + upsetPageSize)}
        >
          Show more upsets
        </button>
      )}
    </details>
  );
}

function MatchupHistory({ pairs }: { pairs: HeadToHead[] }) {
  const filterId = useId();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(matchupPageSize);
  const search = query.toLocaleLowerCase().trim();
  const matches = pairs.filter(({ tracks }) =>
    tracks.some(({ title, artist }) =>
      `${title} ${artist}`.toLocaleLowerCase().includes(search),
    ),
  );

  return (
    <details className="history-insights-list">
      <summary>Head-to-head picks</summary>
      <div className="history-matchups">
        <label htmlFor={filterId} className="history-matchup-search">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Search matchups by title or artist</span>
          <input
            id={filterId}
            type="search"
            placeholder="Search by title or artist"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(matchupPageSize);
            }}
          />
        </label>
        {matches.length ? (
          <table className="history-matchup-records">
            <caption className="sr-only">Wins in two-entrant matchups</caption>
            <tbody>
              {matches.slice(0, limit).map(({ tracks: [first, second] }) => (
                <tr key={JSON.stringify([first.id, second.id])}>
                  <td>
                    <strong>{first.title}</strong>
                    <small>{first.artist}</small>
                  </td>
                  <td className="history-matchup-score">
                    <span aria-hidden="true">
                      {first.wins}–{second.wins}
                    </span>
                    <span className="sr-only">
                      {first.title} won {first.wins}, {second.title} won{" "}
                      {second.wins}
                    </span>
                  </td>
                  <td>
                    <strong>{second.title}</strong>
                    <small>{second.artist}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p role="status">No matchups found.</p>
        )}
        {matches.length > limit && (
          <button
            className="text-button"
            type="button"
            onClick={() => setLimit(limit + matchupPageSize)}
          >
            Show more matchups
          </button>
        )}
      </div>
    </details>
  );
}

export function HistoryInsights({ history }: { history: HistoryEntry[] }) {
  const titleId = useId();
  const stats = useMemo(() => historyInsights(history), [history]);
  const friendRuns = history.flatMap((entry) => {
    const run: ComparisonRun | undefined = entry.result;
    return run?.friend ? [{ entry, run }] : [];
  });
  if (!stats.brackets) return null;

  const champion = stats.champions[0];
  const topArtist = stats.artists[0];
  return (
    <section className="history-insights" aria-labelledby={titleId}>
      <h2 id={titleId}>Your bracket stats</h2>
      <dl className="history-insights-stats">
        <div>
          <dt>Completed brackets</dt>
          <dd>{stats.brackets.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Picks recorded</dt>
          <dd>{stats.picks.toLocaleString()}</dd>
        </div>
        {topArtist && (
          <div>
            <dt>Most played artist</dt>
            <dd>{topArtist[0]}</dd>
            <dd className="history-insights-context">
              {topArtist[1]} {topArtist[1] === 1 ? "bracket" : "brackets"}
            </dd>
          </div>
        )}
        {champion && (
          <div>
            <dt>Most bracket wins</dt>
            <dd>{champion.title}</dd>
            <dd className="history-insights-context">
              {champion.artist} · {champion.wins}{" "}
              {champion.wins === 1 ? "win" : "wins"}
            </dd>
          </div>
        )}
      </dl>
      {(stats.favoriteAlbums.length > 0 ||
        stats.artistChampions.length > 0) && (
        <details className="history-insights-list">
          <summary>Album and artist leaders</summary>
          <div className="history-leaders">
            {stats.favoriteAlbums.length > 0 && (
              <div>
                <h3>Favorite albums</h3>
                <ol>
                  {stats.favoriteAlbums
                    .slice(0, 5)
                    .map(({ id, title, artist, wins }) => (
                      <li key={id}>
                        <span>
                          <strong>{title}</strong>
                          <small>{artist}</small>
                        </span>
                        <span>
                          {wins} {wins === 1 ? "pick won" : "picks won"}
                        </span>
                      </li>
                    ))}
                </ol>
              </div>
            )}
            {stats.artistChampions.length > 0 && (
              <div>
                <h3>Champion artists</h3>
                <ol>
                  {stats.artistChampions
                    .slice(0, 5)
                    .map(({ id, name, wins }) => (
                      <li key={id}>
                        <strong>{name}</strong>
                        <span>
                          {wins} {wins === 1 ? "title" : "titles"}
                        </span>
                      </li>
                    ))}
                </ol>
              </div>
            )}
          </div>
        </details>
      )}
      {stats.upsets.length > 0 && <BiggestUpsets upsets={stats.upsets} />}
      {stats.headToHead.length > 0 && (
        <MatchupHistory pairs={stats.headToHead} />
      )}
      {friendRuns.length > 0 && (
        <details className="history-insights-list">
          <summary>Friend comparisons · {friendRuns.length}</summary>
          {friendRuns.map(({ entry, run }) => (
            <details className="history-friend-entry" key={entry.id}>
              <summary>
                <GitCompareArrows size={16} aria-hidden="true" />
                <span>{entry.name}</span>
                <time dateTime={entry.completedAt}>
                  {new Date(entry.completedAt).toLocaleDateString(undefined, {
                    dateStyle: "medium",
                  })}
                </time>
              </summary>
              <RunComparison run={run} />
            </details>
          ))}
        </details>
      )}
    </section>
  );
}
