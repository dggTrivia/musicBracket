import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Link,
  Radio,
  Trophy,
} from "lucide-react";
import {
  playbackTimeout,
  openPartyRoom,
  partyCodePattern,
  PartyRequestError,
  partyRequest,
  partyUrl,
  partyVoterToken,
  readPartyHost,
} from "../party";
import type {
  PartyHostSession,
  PartyMatchup,
  PartyPlayback,
  PartySong,
  PartyState,
} from "../party";
import { SongPlayer } from "../Player";
import { storage } from "../storage";
import type { Pick, Run, Settings, Song, SourceOverride } from "../types";
import "./Party.css";

export function PartyHostButton({
  run,
  sources,
  catalogSongs,
  className = "secondary",
}: {
  run: Run;
  sources: Record<string, SourceOverride>;
  catalogSongs?: Song[];
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="party-host-action">
      <button
        className={className}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await openPartyRoom(run, sources, catalogSongs);
          } catch (cause) {
            setError(
              cause instanceof Error
                ? cause.message
                : "Couldn't start the party. Try again.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <Radio size={16} />
        {busy ? "Opening room…" : "Host a party"}
      </button>
      {error && (
        <p className="party-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function JoinParty({ invalidCode }: { invalidCode?: string }) {
  const [code, setCode] = useState(invalidCode ?? "");
  const [error, setError] = useState(
    invalidCode === undefined
      ? ""
      : "Enter the six-character room code from your host.",
  );
  return (
    <section className="party-join" aria-labelledby="party-join-title">
      <h1 id="party-join-title">Join a party</h1>
      <p>Enter the code from your host to listen and vote in their bracket.</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const normalized = code.trim().toUpperCase();
          if (!partyCodePattern.test(normalized)) {
            setError("Enter the six-character room code from your host.");
            return;
          }
          location.hash = `party=${normalized}`;
        }}
      >
        <label htmlFor="party-code">Room code</label>
        <div className="party-join-controls">
          <input
            id="party-code"
            value={code}
            onChange={(event) => {
              setCode(event.target.value.toUpperCase());
              setError("");
            }}
            maxLength={6}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "party-code-error" : undefined}
          />
          <button className="primary" type="submit">
            Join room <ArrowRight size={16} />
          </button>
        </div>
        {error && (
          <p className="party-error" id="party-code-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

async function savePartyProgress(runId: string, picks: Pick[]) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { runs, history } = await storage.library();
    const previous = runs.find((entry) => entry.id === runId);
    if (!previous) {
      if (history.some((entry) => entry.id === runId)) return;
      throw Error("The original run is no longer saved in this browser.");
    }
    const sharedLength = Math.min(previous.picks.length, picks.length);
    if (
      previous.picks
        .slice(0, sharedLength)
        .some(
          (pick, index) =>
            pick.matchId !== picks[index].matchId ||
            pick.songId !== picks[index].songId,
        )
    ) {
      throw Error(
        "The saved run has different picks. The party can still continue.",
      );
    }
    if (previous.picks.length >= picks.length) return;
    const next: Run = {
      ...previous,
      picks: [...previous.picks, ...picks.slice(previous.picks.length)],
      updatedAt: picks.at(-1)!.at,
    };
    try {
      await storage.saveRun(next, { previous });
      return;
    } catch (cause) {
      if (attempt === 1) throw cause;
    }
  }
}

function useLiveParty(
  code: string,
  host: PartyHostSession | undefined,
  voter: string,
  following: boolean,
) {
  const [state, setState] = useState<PartyState>();
  const [error, setError] = useState("");
  const [ended, setEnded] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pending, setPending] = useState(false);
  const stateRef = useRef<PartyState>(undefined);
  const synchronized = useRef(-1);
  const syncQueue = useRef(Promise.resolve());
  const pollSoon = useRef<() => void>(() => {});
  const actionPending = useRef(false);
  const mounted = useRef(false);
  const request = useCallback(
    (signal?: AbortSignal, body?: object) =>
      partyRequest<PartyState>(`/${code}?since=${synchronized.current}`, {
        host: host?.token,
        voter,
        signal,
        body,
      }),
    [code, host, voter],
  );

  const apply = useCallback(
    (incoming: PartyState) => {
      if (stateRef.current && incoming.version < stateRef.current.version)
        return;
      // Translate the server timestamp into this browser's clock.
      if (incoming.playback)
        incoming.playback.updatedAt += Date.now() - incoming.serverTime;
      const changed = stateRef.current?.version !== incoming.version;
      stateRef.current = incoming;
      if (changed && mounted.current) setState(incoming);
      const picks = incoming.hostPicks;
      if (!host || !picks || incoming.revision === synchronized.current) return;
      syncQueue.current = syncQueue.current.then(async () => {
        if (incoming.revision <= synchronized.current) return;
        try {
          await savePartyProgress(host.runId, picks);
          synchronized.current = incoming.revision;
          if (mounted.current) setSaveError("");
        } catch (cause) {
          if (mounted.current)
            setSaveError(
              cause instanceof Error
                ? cause.message
                : "Couldn't update the saved run on this device.",
            );
        }
      });
    },
    [host],
  );

  useEffect(() => {
    mounted.current = true;
    let idle = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling: AbortController | undefined;
    let terminal = false;
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (!stopped && !terminal && (following || !document.hidden))
        timer = setTimeout(poll, delay);
    };

    async function poll() {
      if (stopped || terminal || (document.hidden && !following) || polling)
        return;
      if (actionPending.current) {
        schedule(1_000);
        return;
      }
      const controller = new AbortController();
      polling = controller;
      try {
        const incoming = await request(controller.signal);
        if (stopped || controller.signal.aborted) return;
        idle = incoming.version === stateRef.current?.version ? idle + 1 : 0;
        apply(incoming);
        setError("");
        setEnded(false);
        if (!incoming.match && (!host || !incoming.hostPicks)) return;
      } catch (cause) {
        if (stopped || controller.signal.aborted) return;
        terminal =
          cause instanceof PartyRequestError &&
          [400, 404].includes(cause.status);
        setEnded(terminal);
        setError(
          cause instanceof Error &&
            cause.name !== "TimeoutError" &&
            cause.name !== "TypeError"
            ? cause.message
            : "The connection was interrupted. Reconnecting…",
        );
        if (terminal) return;
        idle++;
      } finally {
        polling = undefined;
      }
      schedule(
        following
          ? 1250
          : idle >= 10
            ? 12_000
            : idle >= 4
              ? 7_000
              : host
                ? 3_000
                : 4_000,
      );
    }

    function onVisible() {
      if (document.hidden && !following) clearTimeout(timer);
      else if (
        !stateRef.current ||
        stateRef.current.match ||
        (host && synchronized.current < stateRef.current.revision)
      )
        schedule(0);
    }

    pollSoon.current = () => {
      terminal = false;
      idle = 0;
      schedule(0);
    };
    document.addEventListener("visibilitychange", onVisible);
    schedule(0);
    return () => {
      mounted.current = false;
      stopped = true;
      clearTimeout(timer);
      polling?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [apply, host, request, following]);

  const act = async (action: "vote" | "advance", songId: string) => {
    const current = stateRef.current;
    if (!current?.match || actionPending.current) return;
    actionPending.current = true;
    setPending(true);
    setError("");
    try {
      const updated = await request(undefined, {
        action,
        songId,
        revision: current.revision,
      });
      apply(updated);
      await syncQueue.current;
    } catch (cause) {
      if (mounted.current) {
        if (cause instanceof PartyRequestError && cause.status === 404)
          setEnded(true);
        setError(
          cause instanceof Error &&
            cause.name !== "TimeoutError" &&
            cause.name !== "TypeError"
            ? cause.message
            : "Your request couldn't reach the room. Try again.",
        );
      }
    } finally {
      actionPending.current = false;
      if (mounted.current) {
        setPending(false);
        pollSoon.current();
      }
    }
  };

  return {
    state,
    error,
    ended,
    saveError,
    pending,
    act,
    retry: () => pollSoon.current(),
  };
}

function PartySongCard({
  entry,
  active,
  selected,
  voteCount,
  pending,
  host,
  hasVoted,
  volume,
  onListen,
  onAction,
  follow,
  broadcast,
}: {
  entry: PartySong;
  active: boolean;
  selected: boolean;
  voteCount: number;
  pending: boolean;
  host: boolean;
  hasVoted: boolean;
  volume: number;
  follow?: PartyPlayback | null;
  broadcast?: (playing: boolean, seconds: number) => void;
  onListen: () => void;
  onAction: () => void;
}) {
  const { song, artist, album, cover, start, label } = entry;
  return (
    <section className={`song-panel${active ? " is-playing" : ""}`}>
      <div className="song-title-row">
        {cover && (
          <img
            className="cover-thumb"
            src={cover}
            alt=""
            onError={(event) => {
              if (!event.currentTarget.src.endsWith("/record.svg"))
                event.currentTarget.src = "/record.svg";
            }}
          />
        )}
        <div>
          <h2>{label}</h2>
          {artist && <div className="song-artist">{artist}</div>}
          {album === label && song.title !== label && (
            <span className="album-tag">{song.title}</span>
          )}
          {album && album !== label && (
            <span className="album-tag">{album}</span>
          )}
        </div>
      </div>
      <div className="player-wrap">
        <SongPlayer
          song={song}
          artistName={artist}
          source={{ start }}
          active={active}
          volume={volume}
          onActivate={onListen}
          follow={follow}
          broadcast={broadcast}
        />
      </div>
      <div className="party-ballot">
        <span className="party-vote-count">
          {voteCount} {voteCount === 1 ? "vote" : "votes"}
        </span>
        <button
          className="choose-button party-choice"
          disabled={pending || hasVoted}
          data-selected={selected || undefined}
          aria-label={
            selected
              ? `Voted for ${label}`
              : host
                ? `Advance ${label}`
                : `Vote for ${label}`
          }
          onClick={onAction}
        >
          {selected && <Check size={16} />}
          {host ? "Advance" : selected ? "Voted" : "Vote"}
          {host && <ArrowRight size={16} />}
        </button>
      </div>
    </section>
  );
}

function RoomMatchup({
  match,
  state,
  hostToken,
  following,
  volume,
  pending,
  act,
}: {
  match: PartyMatchup;
  hostToken?: string;
  following: boolean;
  state: PartyState;
  volume: number;
  pending: boolean;
  act: (songId: string) => void;
}) {
  const [active, setActive] = useState("");
  const [syncError, setSyncError] = useState(false);
  const queued = useRef<Omit<PartyPlayback, "updatedAt"> | undefined>(
    undefined,
  );
  const sending = useRef(false);
  const disposed = useRef(false);
  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      queued.current = undefined;
    };
  }, []);
  // Serialize updates and coalesce rapid scrubs so an old seek cannot arrive last.
  async function publish(songId: string, playing: boolean, seconds: number) {
    queued.current = { songId, playing, seconds };
    if (sending.current) return;
    sending.current = true;
    while (queued.current && !disposed.current) {
      const cue: Omit<PartyPlayback, "updatedAt"> = queued.current;
      queued.current = undefined;
      try {
        await partyRequest("/" + state.code, {
          host: hostToken,
          body: { action: "playback", revision: state.revision, ...cue },
        });
        setSyncError(false);
      } catch (e) {
        if (
          disposed.current ||
          (e instanceof PartyRequestError && e.status === 409)
        )
          break;
        setSyncError(true);
        if (e instanceof PartyRequestError && e.status < 500) break;
        await new Promise((resolve) => setTimeout(resolve, 3000));
        queued.current ??= cue;
      }
    }
    sending.current = false;
  }
  useEffect(() => {
    if (following) setActive("");
  }, [following]);
  const current = following ? state.playback?.songId : active;
  return (
    <>
      {syncError && (
        <p role="alert" className="party-error">
          Playback sync interrupted. You can still vote.
        </p>
      )}
      <div className={`matchup-grid players-${match.songs.length}`}>
        {match.songs.map((entry) => (
          <PartySongCard
            key={entry.song.id}
            entry={entry}
            active={current === entry.song.id}
            follow={
              following
                ? current === entry.song.id
                  ? state.playback
                  : null
                : undefined
            }
            broadcast={
              hostToken
                ? (playing, seconds) =>
                    void publish(entry.song.id, playing, seconds)
                : undefined
            }
            selected={state.vote === entry.song.id}
            voteCount={state.votes[entry.song.id] ?? 0}
            pending={pending}
            host={state.host}
            hasVoted={Boolean(state.vote)}
            volume={volume}
            onListen={() => {
              if (!following) setActive(entry.song.id);
            }}
            onAction={() => act(entry.song.id)}
          />
        ))}
      </div>
      {match.songs.length === 2 && (
        <p className="mobile-matchup-hint">
          Swipe across to see the other song.
        </p>
      )}
    </>
  );
}

function LiveParty({ code, volume }: { code: string; volume: number }) {
  const [host] = useState(() => readPartyHost(code));
  const [following, setFollowing] = useState(false);
  const [staleCue, setStaleCue] = useState(false);
  const [voter] = useState(partyVoterToken);
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  const { state, error, ended, saveError, pending, act, retry } = useLiveParty(
    code,
    host,
    voter,
    following,
  );
  useEffect(() => {
    setStaleCue(false);
    if (!following || !state?.playback?.playing) return;
    const timer = window.setTimeout(
      () => setStaleCue(true),
      Math.max(0, state.playback.updatedAt + playbackTimeout - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [state?.playback, following]);

  return (
    <>
      <section className="party-room-banner" aria-label="Room information">
        <div className="party-room-code">
          <span>Room code</span>
          <strong>{code}</strong>
        </div>
        <div className="party-room-tools">
          {state?.host && (
            <span className="party-role">
              <Radio size={15} /> Hosting
            </span>
          )}
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(partyUrl(code));
                setCopy("copied");
              } catch {
                setCopy("manual");
              }
            }}
          >
            {copy === "copied" ? <Check size={15} /> : <Copy size={15} />}
            {copy === "copied" ? "Link copied" : "Copy invite link"}
          </button>
        </div>
      </section>
      {copy === "manual" && (
        <label className="party-copy-fallback">
          Invite link
          <input
            value={partyUrl(code)}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
      {!state && !error && (
        <p className="party-loading" role="status">
          Joining room…
        </p>
      )}
      {error && (
        <div className="party-message">
          <p className="party-error" role="alert">
            {error}
          </p>
          {!state && (
            <div className="party-recovery">
              <button className="secondary" onClick={retry}>
                Retry
              </button>
              <a className="secondary" href="#party">
                Enter a different code
              </a>
            </div>
          )}
        </div>
      )}
      {saveError && (
        <p className="party-error party-message" role="status">
          {saveError}
        </p>
      )}
      {state?.match && (
        <>
          <header className="party-match-head">
            <div>
              <p className="party-bracket-name">{state.name}</p>
              <h1>{state.match.stage}</h1>
            </div>
            <div className="party-match-status" role="status">
              <strong>
                Match {state.match.number}
                {state.match.total ? ` of ${state.match.total}` : ""}
              </strong>
              <p>
                {state.host
                  ? "Guests can follow your playback. You decide who advances."
                  : state.vote
                    ? "Vote recorded. Waiting for the host."
                    : "Vote once per matchup."}
              </p>
            </div>
          </header>
          <div className="party-sync">
            <Radio size={17} aria-hidden="true" />
            {state.host ? (
              <strong>Sharing playback</strong>
            ) : (
              <label>
                <input
                  type="checkbox"
                  role="switch"
                  checked={following}
                  onChange={(e) => setFollowing(e.target.checked)}
                />{" "}
                Follow host playback
              </label>
            )}
            <span aria-live="polite">
              {state.host
                ? "Song changes, pauses and seeks are shared with followers."
                : !following
                  ? "Listen at your own pace."
                  : !state.playback
                    ? "Waiting for the host to play a song."
                    : staleCue
                      ? "Waiting for the host to reconnect."
                      : (state.playback.playing ? "Playing" : "Paused") +
                        " - " +
                        state.match.songs.find(
                          (entry) => entry.song.id === state.playback?.songId,
                        )?.label}
            </span>
          </div>
          <RoomMatchup
            following={following}
            hostToken={state.host ? host?.token : undefined}
            key={state.match.id}
            match={state.match}
            state={state}
            volume={volume}
            pending={pending || ended}
            act={(songId) => void act(state.host ? "advance" : "vote", songId)}
          />
        </>
      )}
      {state?.winner && (
        <section className="party-winner" aria-labelledby="party-winner-title">
          <Trophy size={32} />
          <p>{state.name} · Winner</p>
          <h1 id="party-winner-title">{state.winner.label}</h1>
          {state.winner.artist && <p>{state.winner.artist}</p>}
          <a className="secondary" href="#">
            <ArrowLeft size={16} /> Back to MusicBracket
          </a>
        </section>
      )}
    </>
  );
}

export function PartyRoom({
  dark,
  appearance,
  volume = 80,
}: {
  dark?: boolean;
  appearance?: Settings["appearance"];
  volume?: number;
}) {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const code = hash.startsWith("#party=")
    ? hash.slice(7).toUpperCase()
    : undefined;
  return (
    <div
      className="party-page"
      data-theme={dark ? "dark" : undefined}
      data-appearance={appearance}
    >
      <header className="party-top">
        <a className="wordmark" href="#" aria-label="MusicBracket home">
          MusicBracket<span>.</span>
        </a>
        <a className="text-button" href={code ? "#party" : "#"}>
          {code ? <Link size={16} /> : <ArrowLeft size={16} />}
          {code ? "Join another room" : "Back to MusicBracket"}
        </a>
      </header>
      <main className="party-content">
        {code && partyCodePattern.test(code) ? (
          <LiveParty key={code} code={code} volume={volume} />
        ) : (
          <JoinParty key={code ?? "join"} invalidCode={code} />
        )}
      </main>
    </div>
  );
}
