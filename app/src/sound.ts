// The roar of the engines: filtered noise, louder when near, gone where there is no air.
export class Rumble {
  on = true;
  private ctx: AudioContext | null = null; private gain!: GainNode; private low!: BiquadFilterNode;
  /** Browsers allow sound only after a click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const c = new AudioContext(), b = c.createBuffer(1, c.sampleRate * 4, c.sampleRate), d = b.getChannelData(0);
      let x = 0; for (let i = 0; i < d.length; i++) { x = (x + (Math.random() * 2 - 1) * 0.06) * 0.985; d[i] = x * 3 * (Math.random() < 0.002 ? 1.8 : 1); }
      const s = c.createBufferSource(); s.buffer = b; s.loop = true;
      this.low = c.createBiquadFilter(); this.low.type = 'lowpass'; this.gain = c.createGain(); this.gain.gain.value = 0;
      s.connect(this.low).connect(this.gain).connect(c.destination); s.start(); this.ctx = c;
    } catch { /* no sound here */ }
  }
  /** Width of the rocket stands for how big the engines are. */
  set(width_m: number, away_m: number, air: number, inside: boolean) {
    if (!this.ctx) return;
    const loud = this.on ? Math.min(0.9, 0.25 + width_m * 0.07) * (width_m ? 1 : 0) * (inside ? 0.35 + 0.65 * air : air / (1 + away_m / (60 + width_m * 90))) : 0, t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(loud, t, 0.12); this.low.frequency.setTargetAtTime(inside ? 260 : 180 + 1400 / (1 + away_m / 400), t, 0.2);
  }
}
