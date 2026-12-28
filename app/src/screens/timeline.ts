// The line of a flight: its phases, how high and fast it went, and what happened on the way. All of it is read from what the core says.
import type { FlightEvent, Look } from '../contract.ts';
import { clock, far, h, num } from '../ui.ts';

export interface Reading { height_m: number; speed_m_s: number; climb_m_s: number; across_m_s: number; moon: boolean }
/** Height and speed from whichever rules, the Earth or the Moon. The core gives no climb speed over the Moon, so it follows from the look before. */
export function sense(l: Look, before?: Look): Reading | null {
  const t = l.bodies[0]!.telemetry, m = t?.moon; if (!t) return null;
  let height_m = t.height_m, speed_m_s = t.speed_m_s, climb_m_s = t.climb_m_s; const moon = !!m?.orbit_m;
  if (m && moon) { const was = before?.bodies[0]!.telemetry?.moon, dt = before ? l.time_s - before.time_s : 0; height_m = m.height_m; speed_m_s = m.speed_m_s; climb_m_s = was && dt > 0 ? (m.height_m - was.height_m) / dt : 0; }
  return { height_m, speed_m_s, climb_m_s, across_m_s: Math.sqrt(Math.max(0, speed_m_s ** 2 - climb_m_s ** 2)), moon };
}

export interface Phase { name: string; from: number }
export interface Sample { t: number; h: number; v: number; moon: boolean; x: number; z: number; lat: number; lon: number }
/** A phase shorter than this is only the gap between two others, s. */
const GAP = 1.5;
const turning: FlightEvent['type'][] = ['ignition', 'burnout', 'engine_stop', 'boost_end', 'separation', 'apogee', 'parachute', 'orbit', 'touchdown', 'moon_landing', 'hit_body'];

/** Follows one flight look by look. */
export class FlightLog {
  readonly samples: Sample[] = []; readonly phases: Phase[] = []; readonly marks: { t: number; name: string }[] = [];
  end = 0;
  private before: Look | undefined; private lifted: boolean; private chute = -1; private over = '';
  /** `stages` of the rocket, `canopies`: how many parachutes open one after the other, `space`: it does not start on the pad. */
  private stages: number; private canopies: number; private space: boolean;
  /** Height it starts at over the ground, null in orbit. */
  private start: number | null; private low = 0; private whole = 0;
  constructor(stages: number, canopies: number, space: boolean, start: number | null = 0) { this.stages = stages; this.canopies = canopies; this.space = this.lifted = space; this.start = start; }

  /** The core measures from the balance point. On the pad that should read zero, so the whole rocket is measured from where that point stood. */
  above(r: Reading, l: Look) { return Math.max(0, r.height_m - (r.moon || l.bodies[0]!.stages[1] !== this.whole ? 0 : this.low)); }

  add(l: Look) {
    const r = sense(l, this.before), b = l.bodies[0]!, t = b.telemetry; this.end = l.time_s; let at = l.time_s;
    if (!this.before && t && this.start !== null) { this.whole = b.stages[1]; this.low = t.height_m - (l.events.some(e => e.type === 'liftoff') ? this.start : 0); }
    for (const e of l.events) {
      if (e.body) continue;
      if (e.type === 'liftoff') this.lifted = true;
      if (e.type === 'parachute') this.chute = Math.max(this.chute, e.index);
      if (e.type === 'touchdown') this.over = e.water ? 'In the water' : e.speed_m_s > 12 || b.landing?.joints.some(j => j.broke) ? 'Crashed' : 'Landed'; if (e.type === 'moon_landing') this.over = 'On the Moon'; if (e.type === 'hit_body') this.over = 'The end';
      const name = this.short(e); if (name && !this.marks.some(m => m.name === name && e.time_s - m.t < 1)) this.marks.push({ t: e.time_s, name });
      if (turning.includes(e.type)) at = e.time_s;
    }
    if (r && t) {
      const p = b.position_scene_m, last = this.samples.at(-1);
      // Finer at the start, where all happens fast.
      if (!last || l.time_s - last.t >= Math.max(0.1, l.time_s / 900) || l.events.length) this.samples.push({ t: l.time_s, h: this.above(r, l), v: r.speed_m_s, moon: r.moon, x: p.x, z: p.z, lat: t.latitude_deg, lon: t.longitude_deg });
      if (this.lifted || b.engine_on) this.enter(this.name(l, r), at);
    }
    if (this.over) this.enter(this.over, at);
    this.before = l;
  }
  private enter(name: string, at: number) {
    const all = this.phases, last = all.at(-1); if (last?.name === name) return;
    // What came just before the end was not a phase of its own.
    if (this.over && all.length > 1 && at - last!.from < GAP) all.pop();
    if (!last || at - last.from >= GAP || this.over) { all.push({ name, from: Math.max(at, last?.from ?? 0) }); return; }
    if (all.at(-2)?.name === name) all.pop(); else last.name = name;
  }
  private name(l: Look, r: Reading): string {
    const b = l.bodies[0]!, t = b.telemetry!, orbit = r.moon ? t.moon!.orbit_m! : t.orbit_m, was = this.phases.at(-1)?.name;
    if (this.over) return this.over;
    if (b.engine_on) {
      // Down on the engine: it sinks, and without the engine it would hit the ground. A climb to orbit may sink too, but fast across.
      const down = this.lifted && (r.moon ? orbit[0] < 0 : Math.abs(r.climb_m_s) > r.speed_m_s * 0.5);
      if (down && r.climb_m_s < (was === 'Landing burn' ? 2 : -1)) return 'Landing burn';
      return this.space || l.in_orbit && was !== undefined && !was.startsWith('Stage') ? 'Burn' : this.stages > 1 ? `Stage ${this.stages - b.stages[1] + 1}` : 'Engine burn';
    }
    if (this.chute >= 0) return this.canopies < 2 ? 'Parachute' : this.chute ? 'Main parachutes' : 'First parachute';
    if (l.in_orbit || this.space) { this.space = true; if (orbit[0] > (r.moon ? 0 : 100_000) && orbit[1] > 0) return r.moon ? 'Round the Moon' : 'In orbit'; }
    return r.climb_m_s >= 0 ? 'Coasting up' : 'Falling';
  }
  private short(e: FlightEvent): string | null {
    switch (e.type) {
      case 'liftoff': return 'Lift-off'; case 'sides_away': return 'Boosters drop'; case 'separation': return 'Stage drops'; case 'escape_tower_away': return 'Tower drops';
      case 'orbit': return 'Orbit'; case 'boost_end': return 'Burn done'; case 'entry': return 'Into the air'; case 'apogee': return 'Highest point';
      case 'parachute': return e.index ? 'Main open' : 'Parachute'; case 'legs_out': return 'Legs out'; case 'touchdown': return e.water ? 'Splashdown' : 'Touchdown'; case 'moon_landing': return 'Touchdown'; case 'hit_body': return 'Hit'; case 'broke': return 'Breaks';
      default: return null;
    }
  }
  at(t: number): Phase | null { return this.phases.findLast(p => p.from <= t + 1e-6) ?? null; }
}

/** Where each phase stands on the line. Long ones get less than their share and short ones more, or the first minutes of a long flight could not be seen. */
export function share(phases: Phase[], end: number, wide = 1e3): { time: number[]; at: number[] } {
  const time = [...(phases.length && phases[0]!.from <= 0 ? [] : [0]), ...phases.map(p => p.from), end], long = time.slice(1).map((t, i) => Math.sqrt(Math.max(0, t - time[i]!))), sum = long.reduce((a, x) => a + x, 0) || 1, least = Math.min(Math.max(0.06, 52 / wide), 0.6 / long.length), at = [0];
  for (const x of long) at.push(at.at(-1)! + least + (1 - least * long.length) * x / sum);
  return { time, at };
}
/** Linear between the marks of one list and those of the other. */
const across = (from: number[], to: number[], v: number) => { let i = 0; while (i < from.length - 2 && v > from[i + 1]!) i++; const d = from[i + 1]! - from[i]!; return to[i]! + (to[i + 1]! - to[i]!) * Math.min(1, Math.max(0, d > 0 ? (v - from[i]!) / d : v >= from[i + 1]! ? 1 : 0)); };

export function timeline(seek: (t: number) => void) {
  const row = h('div', { class: 'phases' }), canvas = h('canvas', { class: 'profile', 'aria-hidden': 'true' }), stamp = h('b', {}), needle = h('i', { class: 'needle' }, stamp), topH = h('b', {}), topV = h('b', {});
  const slide = h('input', { type: 'range', id: 'replay', min: 0, max: 1, step: 0.1, value: 0, disabled: true, 'aria-label': 'Replay: time in the flight', oninput: () => seek(Number(slide.value)) });
  const track = h('div', { class: 'lane' }, row, canvas, needle, slide), keys = h('div', { class: 'keys' }, h('p', { class: 'high' }, 'Height', topH), h('p', { class: 'fast' }, 'Speed', topV));
  const el = h('div', { class: 'timeline', role: 'group', 'aria-label': 'Timeline of the flight' }, keys, track);
  let log: FlightLog | null = null, plan: FlightLog | null = null, map = { time: [0, 1], at: [0, 1] }, end = 1, wide = 0, open = false, held = false, key = '', bars: HTMLElement[] = [], filled: number[] = [], shown = 0, said = '', put = -1;

  // The line is not even in time, so the pointer is read here and the slider only serves the keyboard.
  const point = (e: PointerEvent) => { const b = track.getBoundingClientRect(), t = across(map.at, map.time, Math.min(1, Math.max(0, (e.clientX - b.left) / b.width))); slide.value = String(t); seek(t); };
  track.addEventListener('pointerdown', e => { if (!open) return; e.preventDefault(); held = true; track.setPointerCapture(e.pointerId); slide.focus({ preventScroll: true }); point(e); });
  track.addEventListener('pointermove', e => { if (held) point(e); });
  slide.addEventListener('keydown', e => { const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!way) return; e.preventDefault(); const t = Math.min(end, Math.max(0, shown + way * Math.max(0.1, end / 200))); slide.value = String(t); seek(t); });
  for (const n of ['pointerup', 'pointercancel'] as const) track.addEventListener(n, () => { held = false; });
  new ResizeObserver(() => { wide = track.clientWidth; put = -1; draw(); place(); }).observe(track);

  /** Phases that were flown, and after them those expected. */
  function lay(now: number) {
    const all = plan && !open ? plan : log; if (!all) return;
    end = Math.max(open ? log!.end : plan ? plan.end : 0, now, 1); const known = all.phases.filter(p => p.from <= end); map = share(known, end, wide || 1e3);
    const list = known[0]?.from === 0 ? known : [{ name: '', from: 0 }, ...known], k = list.map(p => p.name + p.from.toFixed(1)).join('|');
    if (k !== key) {
      key = k; filled = []; bars = list.map(() => h('u'));
      row.replaceChildren(...list.map((p, i) => h('div', { title: p.name ? `${p.name}, from ${clock(p.from, false)}` : 'On the pad' }, h('span', {}, p.name), h('i', {}, bars[i]!))));
    }
    list.forEach((_, i) => { const d = row.children[i] as HTMLElement, w = `${((map.at[i + 1]! - map.at[i]!) * 100).toFixed(2)}%`; if (d.style.width !== w) d.style.width = w; });
    if (slide.max !== String(end)) slide.max = String(end);
  }
  function place() {
    bars.forEach((u, i) => { const a = map.time[i]!, b = map.time[i + 1]!, k = shown >= b ? 1 : shown <= a ? 0 : Math.round((shown - a) / (b - a) * 500) / 500; if (filled[i] !== k) { filled[i] = k; u.style.transform = `scaleX(${k})`; (row.children[i] as HTMLElement).classList.toggle('on', k > 0 && k < 1 || k === 1 && i === bars.length - 1); } });
    const x = Math.round(across(map.time, map.at, Math.max(0, shown)) * wide * 2) / 2; if (x !== put) { put = x; needle.style.transform = `translateX(${x}px)`; stamp.style.transform = `translateX(${Math.min(0, wide - x - 44)}px)`; }
    const t = clock(Math.max(0, shown), false); if (t !== said) { said = t; stamp.textContent = t; }
  }
  const most = (moon: boolean, k: 'h' | 'v') => { let m = 1; for (const l of [log, open ? null : plan]) if (l) for (const s of l.samples) if (s.moon === moon && s[k] > m) m = s[k]; return m; };
  function draw() {
    const W = wide, H = canvas.clientHeight, k = devicePixelRatio; if (!W || !H || !log) return;
    if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(W * k); canvas.height = Math.round(H * k); }
    const c = canvas.getContext('2d')!, st = getComputedStyle(el), v = (n: string) => st.getPropertyValue(n), top = 18, low = H - 17, X = (t: number) => across(map.time, map.at, t) * W;
    c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, W, H); c.font = '11.5px ' + st.fontFamily; c.lineJoin = 'round';
    const near = [false, true].map(m => ({ h: most(m, 'h'), v: most(m, 'v') })), Y = (x: number) => low - x * (low - top);
    const line = (l: FlightLog, what: 'h' | 'v') => { c.beginPath(); let was: Sample | null = null, px = -9; l.samples.forEach((s, i) => { const x = X(s.t), y = Y(s[what] / near[+s.moon]![what]); if (!was || was.moon !== s.moon) c.moveTo(x, y); else if (x - px < 0.7 && i < l.samples.length - 1) return; else c.lineTo(x, y); px = x; was = s; }); };
    // Upright lines and names of what happened, as far as there is room.
    c.lineWidth = 1; c.strokeStyle = v('--rule'); c.beginPath(); c.moveTo(0, low + 0.5); c.lineTo(W, low + 0.5); c.stroke();
    const marks = plan && !open ? plan.marks : log.marks; let free = 0;
    for (const m of marks) {
      const x = X(m.t), w = c.measureText(m.name).width, left = x + w + 6 > W, a = left ? x - w - 5 : x + 5; c.strokeStyle = v('--rule'); c.beginPath(); c.moveTo(Math.round(x) + 0.5, 3); c.lineTo(Math.round(x) + 0.5, low); c.stroke();
      if (a > free) { c.fillStyle = v('--soft'); c.fillText(m.name, a, 11); free = a + w + 8; }
    }
    // What is expected, dashed; what was flown, up to now, full.
    const both: ['h' | 'v', string][] = [['v', v('--fast')], ['h', v('--high')]];
    for (const [what, colour] of both) {
      c.strokeStyle = colour; c.lineWidth = 1.5;
      const rest = open ? log : plan; if (rest) { c.globalAlpha = 0.6; c.setLineDash(open ? [] : [3, 4]); if (open) c.globalAlpha = 0.35; line(rest, what); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; }
      c.save(); c.beginPath(); c.rect(0, 0, X(shown) + 0.5, H); c.clip(); line(log, what); c.stroke(); c.restore();
    }
    const height = (t: number, l: FlightLog) => { const i = l.samples.findIndex(s => s.t >= t), s = l.samples[i < 0 ? l.samples.length - 1 : i]; return s ? s.h / near[+s.moon]!.h : 0; };
    for (const m of marks) { const l = plan && !open ? plan : log; c.beginPath(); c.arc(X(m.t), Y(height(m.t, l)), 2.6, 0, 7); c.fillStyle = m.t <= shown ? v('--high') : v('--solid'); c.fill(); c.lineWidth = 1.2; c.strokeStyle = v('--high'); c.stroke(); }
    // When each phase begins, and the end.
    c.fillStyle = v('--soft'); const last = clock(end, false), hid = Math.min(X(shown), W - 44), wl = c.measureText(last).width; free = 0;
    map.time.slice(0, -1).forEach((t, i) => { const x = map.at[i]! * W, text = clock(t, false), w = c.measureText(text).width; if (x >= free && (x > hid + 46 || x + w < hid) && x + w < W - (open || plan ? wl + 8 : 0)) { c.fillText(text, x, H - 3); free = x + w + 8; } });
    if ((open || plan) && X(shown) < W - 80 && clock(map.time.at(-2)!, false) !== last) c.fillText(last, W - wl, H - 3);
    const m = !!log.samples.at(-1)?.moon, some = open || !!plan || log.phases.length > 0, a = some ? far(near[+m]!.h) : '–', b = some ? `${num(near[+m]!.v)} m/s` : '–'; if (topH.textContent !== a) topH.textContent = a; if (topV.textContent !== b) topV.textContent = b;
  }
  return {
    el,
    /** `expected`: the same flight, flown ahead of time. `replay`: it is over and can be moved through. */
    set(l: FlightLog, expected: FlightLog | null, now: number, replay: boolean) { log = l; plan = expected; open = replay; shown = now; slide.disabled = !replay; el.classList.toggle('open', replay); wide = track.clientWidth; lay(now); draw(); place(); },
    /** Every frame. */
    now(t: number) { shown = t; place(); if (open && !held) { const v = String(Math.round(t * 10) / 10); if (slide.value !== v) slide.value = v; } },
    /** The things that change slowly, a few times a second. */
    draw() { lay(shown); draw(); },
    /** The next thing that happened, or the one before. */
    step(way: 1 | -1): number { const all = [0, ...(log?.marks.map(m => m.t) ?? []), log?.end ?? 0]; return way > 0 ? all.find(t => t > shown + 0.3) ?? end : all.findLast(t => t < shown - 1.2) ?? 0; },
  };
}
