/**
 * Table sounds, synthesised with Web Audio: nothing to download, and every hit is varied a
 * little (pitch, loudness, timing) so a stack of chips doesn't sound like one sample on repeat.
 */

export type SoundName =
  | "deal"
  | "flip"
  | "chips"
  | "check"
  | "fold"
  | "allin"
  | "collect"
  | "payout"
  | "win"
  | "turn"
  | "tick"
  | "tickUrgent";

export interface PlayOptions {
  /** Start this many ms from now (to land with an animation). */
  delayMs?: number;
  /** 0..1: how big a bet is (more chips, a bit louder). */
  intensity?: number;
  /** Play even while the page is in the background (turn alerts). */
  evenHidden?: boolean;
}

interface NoiseSpec {
  dur: number;
  type: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  gain: number;
  attack?: number;
}

interface ToneSpec {
  freq: number;
  freqEnd?: number;
  type?: OscillatorType;
  dur: number;
  gain: number;
  attack?: number;
}

/** Builds sounds into one audio graph (a live context, or an offline one for previews). */
class Synth {
  constructor(
    readonly ctx: BaseAudioContext,
    readonly out: AudioNode,
    private readonly noiseBuf: AudioBuffer,
  ) {}

  rand(a: number, b: number): number {
    return a + Math.random() * (b - a);
  }

  private env(t: number, attack: number, dur: number, peak: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.005));
    g.connect(this.out);
    return g;
  }

  noise(t: number, s: NoiseSpec): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = s.type;
    f.Q.value = s.q ?? 1;
    f.frequency.setValueAtTime(s.freq, t);
    if (s.freqEnd) f.frequency.exponentialRampToValueAtTime(s.freqEnd, t + s.dur);
    src.connect(f);
    f.connect(this.env(t, s.attack ?? 0.002, s.dur, s.gain));
    const offset = Math.random() * Math.max(0, this.noiseBuf.duration - s.dur - 0.1);
    src.start(t, offset);
    src.stop(t + s.dur + 0.05);
  }

  tone(t: number, s: ToneSpec): void {
    const o = this.ctx.createOscillator();
    o.type = s.type ?? "sine";
    o.frequency.setValueAtTime(s.freq, t);
    if (s.freqEnd) o.frequency.exponentialRampToValueAtTime(s.freqEnd, t + s.dur);
    o.connect(this.env(t, s.attack ?? 0.004, s.dur, s.gain));
    o.start(t);
    o.stop(t + s.dur + 0.05);
  }
}

/** One clay chip hitting another: a bright click with a short, slightly inharmonic ring. */
function clink(s: Synth, t: number, level: number): void {
  const base = s.rand(2500, 3500);
  s.noise(t, { dur: 0.03, type: "bandpass", freq: base * 1.3, q: 1.4, gain: 0.5 * level, attack: 0.001 });
  s.tone(t, { freq: base, dur: s.rand(0.05, 0.09), gain: 0.14 * level, attack: 0.001 });
  s.tone(t, { freq: base * 1.58, dur: 0.05, gain: 0.08 * level, attack: 0.001 });
  s.tone(t, { freq: base * 2.37, dur: 0.035, gain: 0.045 * level, attack: 0.001 });
}

function chipRun(s: Synth, t: number, count: number, gap: [number, number], level: number) {
  let at = t;
  for (let i = 0; i < count; i++) {
    clink(s, at, level * s.rand(0.7, 1));
    at += s.rand(gap[0], gap[1]);
  }
}

/** Bell-ish note: fundamental plus two quieter partials. */
function bell(s: Synth, t: number, freq: number, dur: number, gain: number) {
  s.tone(t, { freq, dur, gain, attack: 0.005 });
  s.tone(t, { freq: freq * 2, dur: dur * 0.55, gain: gain * 0.25, attack: 0.005 });
  s.tone(t, { freq: freq * 3.01, dur: dur * 0.3, gain: gain * 0.12, attack: 0.005 });
}

type Voice = (s: Synth, t: number, intensity: number) => void;

const VOICES: Record<SoundName, Voice> = {
  // A card sliding across the felt and landing.
  deal: (s, t) => {
    s.noise(t, { dur: 0.08, type: "bandpass", freq: 5200, freqEnd: 1600, q: 0.9, gain: 0.3, attack: 0.004 });
    s.noise(t + 0.055, { dur: 0.035, type: "lowpass", freq: 700, gain: 0.32 });
  },
  // A card turned over: snap, then it settles.
  flip: (s, t) => {
    s.noise(t, { dur: 0.025, type: "highpass", freq: 2500, gain: 0.32 });
    s.noise(t + 0.01, { dur: 0.07, type: "bandpass", freq: 1500, freqEnd: 700, q: 1, gain: 0.24 });
    s.noise(t + 0.06, { dur: 0.04, type: "lowpass", freq: 600, gain: 0.32 });
  },
  // A bet: more chips for a bigger bet.
  chips: (s, t, k) => chipRun(s, t, 2 + Math.round(k * 4), [0.035, 0.07], 0.8 + 0.2 * k),
  // Two knuckle taps on the table.
  check: (s, t) => {
    for (const [dt, lvl] of [
      [0, 1],
      [0.13, 0.8],
    ] as const) {
      s.tone(t + dt, { freq: 170, freqEnd: 70, dur: 0.1, gain: 0.55 * lvl, attack: 0.002 });
      s.noise(t + dt, { dur: 0.04, type: "lowpass", freq: 1100, gain: 0.35 * lvl, attack: 0.001 });
    }
  },
  // Cards pushed away.
  fold: (s, t) => {
    s.noise(t, { dur: 0.24, type: "bandpass", freq: 2600, freqEnd: 450, q: 1.2, gain: 0.24, attack: 0.04 });
    s.noise(t + 0.2, { dur: 0.05, type: "lowpass", freq: 500, gain: 0.22 });
  },
  // Low thump and the whole stack pushed in.
  allin: (s, t) => {
    s.tone(t, { freq: 95, freqEnd: 38, dur: 0.7, gain: 0.7, attack: 0.006 });
    s.noise(t, { dur: 0.3, type: "lowpass", freq: 260, gain: 0.35 });
    chipRun(s, t + 0.06, 7, [0.025, 0.05], 1);
  },
  // Bets swept into the pot.
  collect: (s, t) => {
    s.noise(t, { dur: 0.32, type: "bandpass", freq: 1800, freqEnd: 2600, q: 0.6, gain: 0.08, attack: 0.05 });
    chipRun(s, t + 0.08, 5, [0.04, 0.07], 0.55);
  },
  // The pot pushed to the winner.
  payout: (s, t) => {
    s.noise(t, { dur: 0.45, type: "bandpass", freq: 2200, q: 0.6, gain: 0.07, attack: 0.06 });
    chipRun(s, t + 0.05, 10, [0.025, 0.055], 0.75);
  },
  // You won: a short rising arpeggio.
  win: (s, t) => {
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      s.tone(t + i * 0.085, { freq: f, dur: 0.6, gain: 0.11, attack: 0.006, type: "triangle" });
      s.tone(t + i * 0.085, { freq: f * 2, dur: 0.35, gain: 0.03, attack: 0.006 });
    });
  },
  // Your turn: a two-note chime, clear but not harsh.
  turn: (s, t) => {
    bell(s, t, 880, 0.75, 0.2);
    bell(s, t + 0.14, 1318.5, 0.8, 0.18);
  },
  tick: (s, t) => {
    s.tone(t, { freq: 1500, dur: 0.045, gain: 0.18, attack: 0.001 });
    s.noise(t, { dur: 0.015, type: "bandpass", freq: 3000, q: 2, gain: 0.25 });
  },
  tickUrgent: (s, t) => {
    s.tone(t, { freq: 1900, dur: 0.06, gain: 0.26, attack: 0.001 });
    s.noise(t, { dur: 0.02, type: "bandpass", freq: 3500, q: 2, gain: 0.3 });
  },
};

const STORE_KEY = "holdem_sound_v1";

function makeNoise(ctx: BaseAudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** master gain → gentle compressor → output, so stacked sounds never clip. */
function makeChain(ctx: BaseAudioContext, level: number): { input: GainNode; synth: Synth } {
  const master = ctx.createGain();
  master.gain.value = level;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 4;
  comp.attack.value = 0.003;
  comp.release.value = 0.15;
  master.connect(comp);
  comp.connect(ctx.destination);
  return { input: master, synth: new Synth(ctx, master, makeNoise(ctx)) };
}

type SfxLog = Array<{ name: SoundName; at: number }>;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private synth: Synth | null = null;
  /** 0..1 */
  volume = 0.8;
  muted = false;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as {
        volume?: number;
        muted?: boolean;
      } | null;
      if (saved) {
        if (typeof saved.volume === "number") this.volume = Math.min(1, Math.max(0, saved.volume));
        this.muted = saved.muted === true;
      }
    } catch {
      /* private mode etc. */
    }
  }

  /** Perceived loudness grows roughly with the square of the gain. */
  private level(): number {
    return this.muted ? 0 : this.volume * this.volume;
  }

  private save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ volume: this.volume, muted: this.muted }));
    } catch {
      /* ignore */
    }
  }

  private setup(): Synth | null {
    if (this.synth) return this.synth;
    if (typeof window === "undefined") return null;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    this.ctx = new Ctx();
    const { input, synth } = makeChain(this.ctx, this.level());
    this.master = input;
    this.synth = synth;
    return synth;
  }

  /** Browsers (iOS especially) only start audio from a tap or key press: call from one. */
  unlock(): void {
    if (!this.setup() || !this.ctx) return;
    if (this.ctx.state !== "running") {
      this.ctx.resume().catch(() => undefined);
      // iOS also wants something played inside the gesture.
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      src.connect(this.ctx.destination);
      src.start();
    }
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.volume > 0) this.muted = false;
    this.apply();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.apply();
  }

  private apply() {
    this.save();
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.02);
    }
  }

  play(name: SoundName, opts: PlayOptions = {}): void {
    if (this.muted || this.volume === 0) return;
    if (typeof document !== "undefined" && document.hidden && !opts.evenHidden) return;
    const synth = this.setup();
    if (!synth || !this.ctx) return;
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => undefined);
    const delay = Math.max(0, opts.delayMs ?? 0);
    VOICES[name](synth, this.ctx.currentTime + 0.005 + delay / 1000, opts.intensity ?? 0.5);
    const log = (window as unknown as { __holdemSfxLog?: SfxLog }).__holdemSfxLog;
    log?.push({ name, at: performance.now() + delay });
  }
}

export const sfx = new SoundEngine();

/**
 * Renders one sound offline (no speakers involved), for previews and loudness checks.
 * Returns mono samples at 44.1 kHz.
 */
export async function renderSound(
  name: SoundName,
  intensity = 0.5,
  seconds = 1.2,
): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, Math.round(44100 * seconds), 44100);
  const { synth } = makeChain(ctx, 0.64); // the default volume (0.8²)
  VOICES[name](synth, 0.02, intensity);
  const out = await ctx.startRendering();
  return out.getChannelData(0);
}

if (typeof window !== "undefined") {
  const unlock = () => sfx.unlock();
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true });
  (window as unknown as { __holdemRenderSound?: typeof renderSound }).__holdemRenderSound =
    renderSound;
}
