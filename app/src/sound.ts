// All sound is worked out here, nothing is a recording.
import type { TimeOfDay } from './view/light.ts';

const SOUND_M_S = 340;
/** Rushing noise, deep like a waterfall far away. */
function rushing(c: AudioContext, seconds: number, crackle = 0): AudioBufferSourceNode {
  const b = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate), d = b.getChannelData(0), fade = Math.floor(c.sampleRate * 0.25);
  let x = 0; for (let i = 0; i < d.length; i++) { x = (x + (Math.random() * 2 - 1) * 0.06) * 0.985; d[i] = x * 3 * (Math.random() < crackle ? 1.8 : 1); }
  // The end runs over into the start, so that no click is heard.
  for (let i = 0; i < fade; i++) { const k = i / fade; d[d.length - fade + i] = d[d.length - fade + i]! * Math.sqrt(1 - k) + d[i]! * Math.sqrt(k); }
  const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopStart = 0.25; return s;
}

/** The roar of the engines: filtered noise, louder when near, gone where there is no air. It arrives late from far away, and echoes. */
export class Rumble {
  on = true;
  private ctx: AudioContext | null = null; private gain!: GainNode; private low!: BiquadFilterNode; private late!: DelayNode; private echo!: GainNode; private was = [0, 0];
  /** Browsers allow sound only after a click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const c = new AudioContext(), s = rushing(c, 4, 0.002);
      this.low = c.createBiquadFilter(); this.low.type = 'lowpass'; this.gain = c.createGain(); this.gain.gain.value = 0;
      this.late = c.createDelay(12); s.connect(this.low).connect(this.gain).connect(this.late).connect(c.destination);
      // It comes back from buildings, trees and hills, duller each time.
      this.echo = c.createGain(); this.echo.gain.value = 0; this.late.connect(this.echo);
      for (const [wait, back] of [[0.43, 0.42], [0.97, 0.38], [1.71, 0.3]] as const) {
        const d = c.createDelay(2), dull = c.createBiquadFilter(), again = c.createGain(); d.delayTime.value = wait; dull.type = 'lowpass'; dull.frequency.value = 420; again.gain.value = back;
        this.echo.connect(d).connect(dull).connect(again).connect(d); again.connect(c.destination);
      }
      s.start(); this.ctx = c;
    } catch { /* no sound here */ }
  }
  /** Width of the rocket stands for how big the engines are. `height_m` is the listener's: high up nothing sends an echo back. */
  set(width_m: number, away_m: number, air: number, inside: boolean, height_m = 0) {
    if (!this.ctx) return;
    const loud = this.on ? Math.min(0.9, 0.25 + width_m * 0.07) * (width_m ? 1 : 0) * (inside ? 0.35 + 0.65 * air : air / (1 + away_m / (60 + width_m * 90))) : 0, t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(loud, t, 0.12); this.low.frequency.setTargetAtTime(inside ? 260 : 180 + 1400 / (1 + away_m / 400), t, 0.2);
    this.echo.gain.setTargetAtTime(this.on && !inside ? 0.6 * Math.exp(-height_m / 900) : 0, t, 0.3);
    // The way takes time. As it grows, the note drops, as it does for real. A jump of the camera is no movement.
    const wait = inside ? 0 : Math.min(away_m / SOUND_M_S, 11.9), [last, then] = this.was as [number, number], rate = Math.abs(wait - last) / Math.max(t - then, 0.005); this.was = [wait, t];
    if (rate > 0.9) { this.late.delayTime.cancelScheduledValues(t); this.late.delayTime.setValueAtTime(wait, t); } else this.late.delayTime.setTargetAtTime(wait, t, 0.08);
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

export interface Around {
  surface: string; time: TimeOfDay;
  /** Wind on the ground, 0 to 1, the listener's height, speed through the air and way to the beach. */
  wind: number; height_m: number; speed_m_s: number; beach_m: number;
  /** Something loud is running near by. */
  noisy: boolean;
}
/** How loud each sound of the place is, 0 to 1. */
export function levels(a: Around) {
  const air = Math.exp(-Math.max(a.height_m, 0) / 8000), near = Math.exp(-Math.max(a.height_m, 0) / 120), awake = a.time !== 'evening', coast = a.surface === 'coast';
  return {
    // Wind grows with height, and with speed.
    wind: Math.min(0.55, (0.03 + 0.12 * a.wind) * (1 + Math.min(Math.max(a.height_m, 0), 600) / 300) + (a.speed_m_s / 90) ** 2 * 0.5) * air,
    sea: coast ? 0.4 / (1 + (Math.max(a.beach_m, 0) + Math.max(a.height_m, 0)) / 140) : 0,
    birds: awake && !a.noisy && a.surface !== 'dry_lakebed' && a.surface !== 'concrete' ? (coast ? 1 : 0.35) * near * (a.time === 'early' ? 1.4 : 1) : 0,
    crickets: !awake && !a.noisy && (coast || a.surface === 'desert_soil') ? 0.03 * near : 0,
  };
}

/** What the place itself sounds like: wind, sea, birds, crickets. */
export class Ambience {
  private loud = true;
  get on() { return this.loud; }
  /** Heard at once, also while nothing moves. */
  set on(x: boolean) { this.loud = x; this.tell(); }
  private ctx: AudioContext | null = null; private all!: GainNode; private wind!: GainNode; private tone!: BiquadFilterNode; private sea!: GainNode; private night!: GainNode;
  private now: Around | null = null; private quiet = 0; private told = 0; private here = false;
  /** Call this in answer to a click. */
  start() {
    this.here = true; if (this.ctx) { void this.ctx.resume(); this.tell(); return; }
    try {
      const c = new AudioContext(), part = (into: AudioNode, level = 0) => { const g = c.createGain(); g.gain.value = level; g.connect(into); return g; };
      this.all = part(c.destination); this.wind = part(this.all); this.sea = part(this.all); this.night = part(this.all);
      const noise = rushing(c, 7), hiss = c.createBiquadFilter(), wash = c.createBiquadFilter(), swell = part(this.sea, 0.55);
      this.tone = c.createBiquadFilter(); this.tone.type = 'bandpass'; this.tone.Q.value = 0.6; this.tone.frequency.value = 300; noise.connect(this.tone).connect(this.wind);
      hiss.type = 'highpass'; hiss.frequency.value = 250; wash.type = 'lowpass'; wash.frequency.value = 1500; noise.connect(hiss).connect(wash).connect(swell);
      // Two slow waves that never quite fit each other: no two breakers are alike.
      for (const [hz, much] of [[0.093, 0.32], [0.061, 0.2]] as const) { const o = c.createOscillator(), g = part(swell.gain as unknown as AudioNode, much); o.frequency.value = hz; o.connect(g); o.start(); }
      const chirp = c.createOscillator(), beat = c.createOscillator(), cut = part(this.night, 0), depth = c.createGain(); chirp.frequency.value = 4300; beat.type = 'square'; beat.frequency.value = 17; depth.gain.value = 0.5; beat.connect(depth).connect(cut.gain); chirp.connect(cut); chirp.start(); beat.start();
      noise.start(); this.ctx = c; window.setInterval(() => this.bird(), 700);
      document.addEventListener('visibilitychange', () => { if (document.hidden) void c.suspend(); else if (this.here) void c.resume(); });
      this.tell();
    } catch { /* no sound here */ }
  }
  set(a: Around) { const t = performance.now(); if (a.noisy) this.quiet = t + 9000; this.now = a; if (t - this.told > 100) this.tell(); }
  stop() { this.here = false; this.tell(); const c = this.ctx; if (c) window.setTimeout(() => { if (!this.here) void c.suspend(); }, 900); }
  private tell() {
    const c = this.ctx, a = this.now; if (!c || !a) return; this.told = performance.now();
    const l = levels({ ...a, noisy: performance.now() < this.quiet }), t = c.currentTime, to = (p: AudioParam, x: number, s = 0.4) => p.setTargetAtTime(x, t, s);
    to(this.all.gain, this.on && this.here ? 0.45 : 0, 0.2); to(this.wind.gain, l.wind); to(this.tone.frequency, 220 + 500 * l.wind + a.speed_m_s * 4); to(this.sea.gain, l.sea); to(this.night.gain, l.crickets, 1.5);
  }
  /** Now and then one bird calls: gulls and small birds on the coast, a lone whistle in the desert. */
  private bird() {
    const c = this.ctx, a = this.now; if (!c || !a || !this.on || !this.here || c.state !== 'running') return;
    const loud = levels({ ...a, noisy: performance.now() < this.quiet }).birds; if (Math.random() > 0.3 * loud) return;
    const pan = c.createStereoPanner(), far = 0.35 + Math.random() * 0.65, out = c.createGain(); pan.pan.value = Math.random() * 1.8 - 0.9; out.gain.value = 0.055 * far * Math.min(1, loud); out.connect(pan).connect(this.all);
    const note = (at: number, long: number, from: number, to: number, kind: OscillatorType) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + 0.05 + at; o.type = kind; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + long * 0.25); g.gain.linearRampToValueAtTime(0, t + long); o.connect(g).connect(out); o.start(t); o.stop(t + long + 0.02); return o;
    };
    const kind = a.surface === 'coast' ? Math.random() : 1, base = 2600 + Math.random() * 1700; let last: OscillatorNode;
    if (kind < 0.3) { const n = 2 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) last = note(i * 0.42, 0.34, 1500 - i * 40, 880, 'triangle'); }
    else if (kind < 0.75) { const n = 4 + Math.floor(Math.random() * 7); for (let i = 0; i < n; i++) last = note(i * 0.11, 0.07, base, base * (i % 2 ? 1.25 : 0.8), 'sine'); }
    else { last = note(0, 0.28, base * 0.8, base, 'sine'); last = note(0.36, 0.5, base * 0.95, base * 0.6, 'sine'); }
    last!.onended = () => pan.disconnect();
  }
}

/** One for the whole game. */
export const ambience = new Ambience();
/** The beach of the coast is about this far east of every pad there, m. */
export const BEACH_M = 1250;
