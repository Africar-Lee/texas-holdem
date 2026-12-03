import { useEffect, useRef, useState } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";
import { sfx } from "../utils/sound";

export interface SoundSettings {
  volume: number;
  muted: boolean;
  setVolume(v: number): void;
  toggleMute(): void;
}

/** Volume and mute, kept in the sound engine (and remembered across visits). */
export function useSoundSettings(): SoundSettings {
  const [volume, setVolumeState] = useState(sfx.volume);
  const [muted, setMutedState] = useState(sfx.muted);
  const lastPreview = useRef(0);
  return {
    volume,
    muted,
    setVolume: (v) => {
      sfx.setVolume(v);
      setVolumeState(sfx.volume);
      setMutedState(sfx.muted);
      // Let the player hear the new level, without a machine-gun while dragging.
      const now = performance.now();
      if (now - lastPreview.current > 180) {
        lastPreview.current = now;
        sfx.play("chips", { intensity: 0.3 });
      }
    },
    toggleMute: () => {
      sfx.setMuted(!sfx.muted);
      setMutedState(sfx.muted);
      if (!sfx.muted) sfx.play("chips", { intensity: 0.3 });
    },
  };
}

export function VolumeIcon({ s, className }: { s: SoundSettings; className?: string }) {
  if (s.muted || s.volume === 0) return <VolumeX className={`${className} text-rose-400`} />;
  if (s.volume < 0.5) return <Volume1 className={`${className} text-emerald-400`} />;
  return <Volume2 className={`${className} text-emerald-400`} />;
}

/** Mute toggle + volume slider (used in the header popover and the phone menu). */
export function VolumeSlider({ s }: { s: SoundSettings }) {
  const pct = Math.round((s.muted ? 0 : s.volume) * 100);
  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={s.toggleMute}
        aria-label={s.muted ? "开启音效" : "静音"}
        title={s.muted ? "开启音效" : "静音"}
        className="rounded-lg p-1.5 hover:bg-slate-800"
      >
        <VolumeIcon s={s} className="h-4 w-4" />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={pct}
        onChange={(e) => s.setVolume(Number(e.target.value) / 100)}
        aria-label="音量"
        className="h-2 min-w-0 flex-1 cursor-pointer accent-emerald-400"
      />
      <span className="w-9 text-right font-mono text-xs tabular-nums text-slate-400">{pct}%</span>
    </div>
  );
}

/** Header speaker button: opens a small volume popover. */
export function SoundButton({ s }: { s: SoundSettings }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="音效与音量"
        aria-expanded={open}
        title="音效与音量"
        className={`rounded-xl p-2 text-slate-300 hover:bg-slate-700 ${open ? "bg-slate-700" : "bg-slate-800"}`}
      >
        <VolumeIcon s={s} className="h-4 w-4" />
      </button>
      {open && (
        <div className="fx-fade-up absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl">
          <div className="mb-2 text-xs font-semibold text-slate-300">音效音量</div>
          <VolumeSlider s={s} />
        </div>
      )}
    </div>
  );
}
