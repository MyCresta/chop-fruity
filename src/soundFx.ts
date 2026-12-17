export class DojoSoundFx {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastWhooshMs = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private noise(
    dur: number,
    filterType: BiquadFilterType,
    fStart: number,
    fEnd: number,
    gainPeak: number,
    delay = 0
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * dur * 0.35));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    const t0 = ctx.currentTime + delay;
    filter.frequency.setValueAtTime(fStart, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, fEnd), t0 + dur);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t0);
  }

  private tone(
    freq: number,
    delay: number,
    dur: number,
    type: OscillatorType,
    gainPeak: number,
    endFreq?: number
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** Airy karate-chop / katana whoosh */
  public playWhoosh(speed = 1): void {
    const now = performance.now();
    if (now - this.lastWhooshMs < 150) return;
    this.lastWhooshMs = now;
    const boost = Math.min(1.4, 0.8 + speed * 0.25);
    this.noise(0.14, 'bandpass', 650 * boost, 2200 * boost, 0.14);
  }

  /** Crisp juicy fruit slice! */
  public playSlice(isCenterCut = false): void {
    this.noise(0.16, 'bandpass', 2800, 750, 0.24);
    this.tone(isCenterCut ? 980 : 720, 0, 0.09, 'triangle', 0.14, isCenterCut ? 1680 : 1180);
    if (isCenterCut) {
      this.tone(1318.5, 0.04, 0.18, 'sine', 0.14);
    }
  }

  /** Japanese pentatonic combo blitz chime! */
  public playCombo(count: number): void {
    const scale = [523.25, 587.33, 659.25, 783.99, 1046.5, 1174.66];
    const baseIdx = Math.min(scale.length - 3, Math.max(0, count - 3));
    this.tone(scale[baseIdx], 0, 0.15, 'triangle', 0.17);
    this.tone(scale[baseIdx + 1], 0.07, 0.16, 'triangle', 0.17);
    this.tone(scale[baseIdx + 2], 0.14, 0.28, 'triangle', 0.2);
  }

  /** Missed a fruit in Classic mode */
  public playMiss(): void {
    this.tone(240, 0, 0.18, 'sawtooth', 0.12, 130);
  }

  /** Sliced a bomb! */
  public playBombBoom(): void {
    this.noise(0.55, 'lowpass', 950, 90, 0.42);
    this.tone(130, 0, 0.45, 'sawtooth', 0.25, 32);
  }

  /** Start / Gong chime */
  public playGong(): void {
    this.tone(196, 0, 0.85, 'triangle', 0.22, 188);
    this.tone(392, 0, 0.65, 'sine', 0.14, 386);
    this.tone(587.33, 0.02, 0.5, 'sine', 0.09);
  }
}
