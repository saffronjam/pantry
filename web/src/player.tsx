import { useEffect, useRef, useState } from "react";
import {
  Expand,
  Collapse,
  Play,
  Pause,
  Volume3,
  VolumeX,
} from "pixelarticons/react";
import type { Entry } from "./files";
import { Loading } from "./loading";

export function RecordArt() {
  return (
    <span className="record-art">
      <span className="vinyl" />
      <span className="sleeve">
        <span />
      </span>
    </span>
  );
}

function clock(value: number) {
  const n = Math.floor(value);
  const two = (v: number) => String(v).padStart(2, "0");
  const min = Math.floor(n / 60) % 60;
  return (
    (n >= 3600 ? Math.floor(n / 3600) + ":" + two(min) : String(min)) +
    ":" +
    two(n % 60)
  );
}
function rangeStyle(value: number) {
  return {
    background:
      "linear-gradient(to right, var(--brand) " +
      value +
      "%, var(--stroke) " +
      value +
      "%)",
  };
}
export function Player({
  item,
  onError,
}: {
  item: Entry;
  onError: () => void;
}) {
  const video = item.kind === "video";
  const player = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLMediaElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [rate, setRate] = useState(1);
  const [idle, setIdle] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout>>(undefined);
  function reveal() {
    setIdle(false);
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setIdle(true), 2600);
  }
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", sync);
    return () => {
      clearTimeout(timeout.current);
      document.removeEventListener("fullscreenchange", sync);
    };
  }, []);
  const toggle = () => {
    const el = media.current!;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };
  function seek(t: number) {
    const value = Math.min(duration, Math.max(0, t));
    media.current!.currentTime = value;
    setPosition(value);
  }
  function mute() {
    const el = media.current!;
    if (el.volume === 0) {
      el.volume = 1;
      el.muted = false;
    } else el.muted = !el.muted;
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (document.fullscreenEnabled)
      void player.current?.requestFullscreen().catch(() => {});
    else
      (
        media.current as HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        }
      ).webkitEnterFullscreen?.();
  }
  const events = {
    ref: (el: HTMLMediaElement | null) => {
      media.current = el;
    },
    preload: "metadata",
    src: item.src,
    onError,
    onPlay: () => {
      setPlaying(true);
      reveal();
    },
    onPause: () => {
      setPlaying(false);
      setWaiting(false);
    },
    onWaiting: () => setWaiting(true),
    onPlaying: () => setWaiting(false),
    onCanPlay: () => setWaiting(false),
    onDurationChange: () => {
      const t = media.current!.duration;
      setDuration(Number.isFinite(t) ? t : 0);
    },
    onTimeUpdate: () => setPosition(media.current!.currentTime),
    onVolumeChange: () => {
      setMuted(media.current!.muted);
      setVolume(media.current!.volume);
    },
  };
  return (
    <div
      ref={player}
      className={
        "player " +
        (video ? "video-player" : "sound-player") +
        (idle && video && playing ? " idle" : "")
      }
      role="group"
      aria-label="Media player"
      tabIndex={0}
      onMouseMove={reveal}
      onFocus={reveal}
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey
        )
          return;
        if (e.key === " " && e.target instanceof HTMLButtonElement) return;
        switch (e.key.toLowerCase()) {
          case " ":
          case "k":
            toggle();
            break;
          case "m":
            mute();
            break;
          case "arrowleft":
            seek(position - 5);
            break;
          case "arrowright":
            seek(position + 5);
            break;
          case "f":
            if (video) fullscreen();
            break;
          default:
            return;
        }
        reveal();
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {video ? (
        <video
          playsInline
          {...events}
          onClick={() => {
            reveal();
            toggle();
          }}
          onDoubleClick={fullscreen}
        />
      ) : (
        <div className="now-playing">
          <RecordArt />
          <p title={item.name} className="truncate font-semibold">
            {item.name}
          </p>
          <audio {...events} />
        </div>
      )}
      {waiting && (
        <div className="buffer">
          <Loading>Buffering…</Loading>
        </div>
      )}
      <div className="transport" onPointerDown={reveal}>
        <input
          aria-label="Seek"
          className="seek"
          type="range"
          min={0}
          max={duration}
          step="0.05"
          disabled={!duration}
          value={position}
          aria-valuetext={clock(position) + " of " + clock(duration)}
          style={rangeStyle(duration ? (100 * position) / duration : 0)}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
        />
        <div className="deck">
          <button
            className="primary play-button"
            aria-label={playing ? "Pause" : "Play"}
            onClick={toggle}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <span className="timecode">
            {clock(position)} <span className="muted">/ {clock(duration)}</span>
          </span>
          <div className="grow" />
          <select
            aria-label="Playback speed"
            value={rate}
            onChange={(e) => {
              const speed = Number(e.target.value);
              media.current!.playbackRate = speed;
              setRate(speed);
            }}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          <button
            className="tool"
            aria-label={muted || !volume ? "Unmute" : "Mute"}
            onClick={mute}
          >
            {muted || !volume ? <VolumeX /> : <Volume3 />}
          </button>
          <input
            aria-label="Volume"
            type="range"
            min={0}
            max={1}
            step=".01"
            value={muted ? 0 : volume}
            style={rangeStyle(muted ? 0 : volume * 100)}
            onChange={(e) => {
              media.current!.muted = false;
              media.current!.volume = e.currentTarget.valueAsNumber;
            }}
          />
          {video && (
            <button
              className="tool"
              aria-label={full ? "Exit fullscreen" : "Fullscreen"}
              onClick={fullscreen}
            >
              {full ? <Collapse /> : <Expand />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
