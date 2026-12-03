class SoundEffects {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private beep(
    freq: number,
    duration: number,
    type: OscillatorType = "sine",
    gainVal = 0.08,
    delay = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playTurn(): void {
    this.beep(660, 0.11, "triangle", 0.09, 0);
    this.beep(880, 0.14, "triangle", 0.08, 0.09);
  }

  playChip(): void {
    this.beep(1200, 0.05, "sine", 0.06, 0);
    this.beep(1550, 0.04, "sine", 0.04, 0.03);
  }

  playCheck(): void {
    this.beep(260, 0.06, "triangle", 0.07, 0);
  }

  playFold(): void {
    this.beep(220, 0.08, "sine", 0.05, 0);
  }

  playWin(): void {
    this.beep(523.25, 0.12, "triangle", 0.08, 0);
    this.beep(659.25, 0.12, "triangle", 0.08, 0.1);
    this.beep(783.99, 0.22, "triangle", 0.09, 0.2);
  }
}

export const sfx = new SoundEffects();
