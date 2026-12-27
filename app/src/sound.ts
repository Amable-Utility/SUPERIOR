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

/** Four fans: each hums at the rate its two blades pass, so the note follows the sticks. */
export class Whirr {
  on = true;
  private ctx: AudioContext | null = null; private gain!: GainNode; private low!: BiquadFilterNode; private notes: OscillatorNode[] = [];
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const c = new AudioContext(); this.gain = c.createGain(); this.gain.gain.value = 0;
      this.low = c.createBiquadFilter(); this.low.type = 'lowpass'; this.low.frequency.value = 900; this.low.connect(this.gain).connect(c.destination);
      for (let i = 0; i < 8; i++) { const o = c.createOscillator(), g = c.createGain(); o.type = i < 4 ? 'sawtooth' : 'triangle'; o.frequency.value = 0; g.gain.value = i < 4 ? 0.16 : 0.03; o.connect(g).connect(this.low); o.start(); this.notes.push(o); }
      this.ctx = c;
    } catch { /* no sound here */ }
  }
  set(rpm: number[], away_m: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, mean = rpm.reduce((a, b) => a + b, 0) / 4;
    // The upper four are the motors, which sing much higher than the blades.
    this.notes.forEach((o, i) => o.frequency.setTargetAtTime(rpm[i % 4]! / 60 * (i < 4 ? 2 : 14), t, 0.03));
    this.gain.gain.setTargetAtTime(this.on ? Math.min(0.5, (mean / 3400) ** 2 * 0.3) / (1 + away_m / 6) : 0, t, 0.05);
    this.low.frequency.setTargetAtTime(400 + mean * 0.35, t, 0.05);
  }
}
