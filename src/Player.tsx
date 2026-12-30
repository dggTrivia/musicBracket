import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import { ExternalLink, Link2, Play, RotateCcw } from "lucide-react";
import type { PlaybackPosition, Song, SourceOverride } from "./types";
import { playbackTimeout, playbackTime, type PartyPlayback } from "./party";
export type SongPlayback = { getPosition: () => PlaybackPosition | undefined };
type PlayerAPI = {
  playVideo: () => void;
  pauseVideo: () => void;
  setVolume: (n: number) => void;
  seekTo: (n: number, allow: boolean) => void;
  getPlayerState: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
};
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, config: unknown) => PlayerAPI };
    onYouTubeIframeAPIReady?: () => void;
  }
}
let api: Promise<void> | undefined;
function loadApi() {
  if (!api)
    api = new Promise((resolve, reject) => {
      if (window.YT?.Player) return resolve();
      window.onYouTubeIframeAPIReady = () => resolve();
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => {
        api = undefined;
        reject(Error("YouTube could not load. Check your connection."));
      };
      document.head.append(script);
    });
  return api;
}
export function parseVideo(input: string) {
  const value = input.trim();
  const videoId = /^[\w-]{11}$/;
  if (videoId.test(value)) return value;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      ![
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "youtu.be",
        "music.youtube.com",
        "youtube-nocookie.com",
        "www.youtube-nocookie.com",
      ].includes(url.hostname)
    )
      return "";
    const id =
      url.hostname === "youtu.be"
        ? url.pathname.slice(1).split("/")[0]
        : url.searchParams.get("v") ||
          url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)\/?$/)?.[1] ||
          "";
    return videoId.test(id) ? id : "";
  } catch {
    return "";
  }
}
export function SongPlayer({
  song,
  artistName,
  blindLabel,
  source,
  resumePosition,
  ref,
  active,
  volume,
  onActivate,
  onEdit,
  follow,
  broadcast,
}: {
  song: Pick<Song, "id" | "title" | "youtubeId" | "backupYoutubeId">;
  artistName: string;
  blindLabel?: string;
  source: SourceOverride;
  resumePosition?: PlaybackPosition;
  ref?: Ref<SongPlayback>;
  active: boolean;
  volume: number;
  onActivate: () => void;
  onEdit?: () => void;
  follow?: PartyPlayback | null;
  broadcast?: (playing: boolean, seconds: number) => void;
}) {
  const [trim, setTrim] = useState(100);
  useEffect(() => {
    try {
      const saved = Number(
        localStorage.getItem("musicbracket.volume." + song.id) ?? 100,
      );
      setTrim(Math.max(0, Math.min(150, saved)));
    } catch {
      setTrim(100);
    }
  }, [song.id]);
  const outputVolume = Math.min(100, Math.round((volume * trim) / 100));
  const mount = useRef<HTMLDivElement>(null),
    player = useRef<PlayerAPI | null>(null);
  const hasPlayed = useRef(false);
  const [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [backup, setBackup] = useState(false),
    [blocked, setBlocked] = useState(false);
  const id = backup
    ? source.backup || song.backupYoutubeId
    : source.primary || song.youtubeId;
  const primary = source.primary || song.youtubeId;
  const start =
    resumePosition &&
    resumePosition.videoId === id &&
    resumePosition.seconds > 0
      ? resumePosition.seconds
      : (source.start ?? 0);
  const unavailable = !id || Boolean(error);
  const watchId = unavailable ? primary || id : id;
  const watchParams = watchId ? new URLSearchParams({ v: watchId }) : null;
  if (watchParams && start > 0) {
    watchParams.set("t", String(Math.floor(start)));
  }
  const activeRef = useRef(active);
  activeRef.current = active;
  const callbacks = useRef({ onActivate, follow, broadcast });
  callbacks.current = { onActivate, follow, broadcast };
  useEffect(() => {
    const frame = mount.current?.querySelector("iframe");
    if (frame) frame.title = (blindLabel ?? song.title) + " – YouTube player";
  }, [blindLabel, song.title]);
  useImperativeHandle(
    ref,
    () => ({
      getPosition() {
        const current = player.current;
        if (!id || !current || !hasPlayed.current) return;
        const seconds = current.getCurrentTime();
        const duration = current.getDuration();
        if (!Number.isFinite(seconds) || seconds < 0) return;
        return {
          videoId: id,
          seconds: duration && seconds >= duration - 1 ? 0 : seconds,
        };
      },
    }),
    [id],
  );
  useEffect(() => setBackup(false), [source.primary, song.youtubeId]);
  useEffect(() => {
    let disposed = false;
    setReady(false);
    setError("");
    setBlocked(false);
    hasPlayed.current = false;
    if (!id) return;
    const element = document.createElement("iframe");
    const params = new URLSearchParams({
      enablejsapi: "1",
      origin: location.origin,
      playsinline: "1",
      rel: "0",
      autoplay: "0",
      start: String(Math.floor(start)),
    });
    element.src = `https://www.youtube.com/embed/${encodeURIComponent(id)}?${params}`;
    element.title = `${blindLabel ?? song.title} – YouTube player`;
    element.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    element.allowFullscreen = true;
    element.referrerPolicy = "strict-origin-when-cross-origin";
    mount.current?.replaceChildren(element);
    loadApi()
      .then(() => {
        if (disposed || !window.YT) return;
        player.current = new window.YT.Player(element, {
          events: {
            onReady: () => {
              if (disposed) return;
              setReady(true);
              player.current?.setVolume(outputVolume);
              if (activeRef.current && callbacks.current.follow === undefined)
                player.current?.playVideo();
            },
            onError: (event: { data: number }) => {
              if (disposed) return;
              if (!backup && (source.backup || song.backupYoutubeId)) {
                setBackup(true);
                return;
              }
              setError(
                event.data === 153
                  ? "YouTube could not verify this browser for embedded playback."
                  : event.data === 101 || event.data === 150
                    ? "YouTube blocked this upload from playing here."
                    : "This video is unavailable here.",
              );
            },
            onAutoplayBlocked: () => setBlocked(true),
            onStateChange: (event: { data: number }) => {
              if (event.data === 1 && !disposed) {
                hasPlayed.current = true;
                setBlocked(false);
                if (callbacks.current.follow === undefined)
                  callbacks.current.onActivate();
                else if (!callbacks.current.follow?.playing)
                  player.current?.pauseVideo();
              }
            },
          },
        });
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    return () => {
      disposed = true;
      player.current?.destroy();
      player.current = null;
    };
  }, [id, start]);
  useEffect(() => {
    if (!ready || follow !== undefined) return;
    if (active) player.current?.playVideo();
    else if (hasPlayed.current) player.current?.pauseVideo();
  }, [active, ready, follow !== undefined]);
  // Sample the current iframe so native YouTube scrubs are captured even while paused.
  const publishing = Boolean(broadcast);
  useEffect(() => {
    if (!publishing || !ready || !active) return;
    let last: PartyPlayback | undefined;
    const sample = () => {
      const api = player.current;
      if (!api) return;
      const state = api.getPlayerState();
      if (![0, 1, 2].includes(state)) return;
      const playing = state === 1;
      const seconds = api.getCurrentTime();
      if (!Number.isFinite(seconds)) return;
      const now = Date.now();
      if (
        last &&
        last.playing === playing &&
        Math.abs(playbackTime(last, now) - seconds) < 0.55 &&
        (!playing || now - last.updatedAt < 20000)
      )
        return;
      last = { songId: song.id, playing, seconds, updatedAt: now };
      callbacks.current.broadcast?.(playing, seconds);
    };
    sample();
    const timer = window.setInterval(sample, 250);
    return () => clearInterval(timer);
  }, [publishing, ready, active, song.id, id]);

  useEffect(() => {
    if (!ready || follow === undefined) return;
    const sync = () => {
      const api = player.current;
      if (!api) return;
      const state = api.getPlayerState();
      if (!follow) {
        if (state === 1 || state === 3) api.pauseVideo();
        return;
      }
      const now = Date.now();
      const playing =
        follow.playing && now - follow.updatedAt < playbackTimeout;
      const target = playbackTime(
        follow,
        Math.min(now, follow.updatedAt + playbackTimeout),
      );
      if (
        state !== 3 &&
        Math.abs(api.getCurrentTime() - target) > (playing ? 1.25 : 0.4)
      )
        api.seekTo(target, true);
      if (playing && !blocked && state !== 1 && state !== 3 && state !== 0)
        api.playVideo();
      if (!playing && state !== 0 && state !== 2) api.pauseVideo();
    };
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => clearInterval(timer);
  }, [ready, follow, blocked, id]);
  useEffect(() => {
    player.current?.setVolume(outputVolume);
  }, [outputVolume, ready]);
  return (
    <>
      <div
        className="video"
        ref={mount}
        style={unavailable ? { display: "none" } : undefined}
      />
      {unavailable && (
        <div className="video video-empty">
          {primary && (
            <img
              className="video-fallback-art"
              alt=""
              src={`https://i.ytimg.com/vi/${primary}/hqdefault.jpg`}
              referrerPolicy="no-referrer"
              onError={(event) => {
                event.currentTarget.hidden = true;
              }}
            />
          )}
          <Play size={36} />
          <strong>{error || "No video linked yet"}</strong>
          {!watchParams && onEdit && (
            <button className="small-button" onClick={onEdit}>
              <Link2 size={13} /> Add link
            </button>
          )}
        </div>
      )}
      {blocked && !unavailable && (follow === undefined || follow?.playing) && (
        <button
          className="play-prompt"
          onClick={() => {
            onActivate();
            player.current?.playVideo();
            setBlocked(false);
          }}
        >
          <Play size={13} /> Click to enable sound
        </button>
      )}
      <label
        className="song-volume"
        title="Adjust this upload relative to the main volume. YouTube loudness varies between uploads."
      >
        Song volume
        <input
          aria-label={`Volume adjustment for ${blindLabel ?? song.title}`}
          type="range"
          min="0"
          max="150"
          step="5"
          value={trim}
          onChange={(event) => {
            const value = Number(event.target.value);
            setTrim(value);
            try {
              localStorage.setItem(
                "musicbracket.volume." + song.id,
                String(value),
              );
            } catch {
              /* Playback remains available when storage is full. */
            }
          }}
        />
        <output>{trim}%</output>
      </label>
      <div className="source-tools">
        <button
          disabled={!ready || unavailable || follow !== undefined}
          onClick={() => {
            onActivate();
            player.current?.seekTo(0, true);
          }}
          title="Play from the beginning"
        >
          <RotateCcw size={13} /> Restart
        </button>
        <a
          href={
            watchParams
              ? `https://www.youtube.com/watch?${watchParams}`
              : `https://www.youtube.com/results?${new URLSearchParams({ search_query: `${artistName} ${song.title} official audio` })}`
          }
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${watchParams ? "Open" : "Search"} on YouTube: ${blindLabel ?? song.title} (new tab)`}
        >
          <ExternalLink size={13} />{" "}
          {watchParams ? "Open on YouTube" : "Search YouTube"}
        </a>
      </div>
    </>
  );
}
