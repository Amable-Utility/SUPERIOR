// A flight in the background while designing, and trying many small changes to make a rocket better.
import type { Design, LaunchRequest, Sketch, Telemetry } from './contract.ts';
import type { Core } from './core.ts';
import { request } from './flight.ts';
import type { App } from './main.ts';

export interface Climb {
  lifted: boolean; orbit: boolean;
  /** When it swung round against the air on the way up. Null if it never did. */
  turned_s: number | null;
  height_m: number; speed_m_s: number; felt_g: number; mach: number; time_s: number;
  rail_m_s: number;
  /** The least stable moment on the way up, where the air still pushes. Null when it steers itself. */
  least: { widths: number; mach: number; time_s: number } | null;
}
/** Air pressure in pascals below which being unstable hardly matters: about that of a gale at the ground. */
const matters = 500;

/** Swung further round than this, it is not coming back. */
const round = 30;
let rested = 0;
/** Lets the screen draw in between. */
async function rest() { if (performance.now() - rested > 12) { await new Promise(r => setTimeout(r)); rested = performance.now(); } }

/** Fly to the highest point, or with `short` only until it turns over. Null when no longer wanted. */
export async function climb(core: Core, q: LaunchRequest, steers: boolean, wanted: () => boolean = () => true, short = false): Promise<Climb | null> {
  if (!wanted()) return null;
  let l = await core.launch('draft', q); if (!wanted()) return null;
  await core.command('draft', { type: 'ignite' });
  let lifted = false, orbit = false, turned: number | null = null, over = false, least: Climb['least'] = null;
  const look = (t: Telemetry | null) => { if (steers || turned !== null || !lifted || !t || t.dynamic_pressure_pa < matters || t.speed_m_s < 50 || t.climb_m_s < 0) return; if (t.angle_of_attack_deg > round) turned = l.time_s; else if ((!least || t.static_margin_cal < least.widths)) least = { widths: t.static_margin_cal, mach: t.mach, time_s: l.time_s }; };
  for (let i = 0; i < 900 && !over; i++) {
    await rest(); if (!wanted()) return null;
    l = await core.run('draft', l.time_s < 60 ? 0.25 : l.time_s < 600 ? 1 : 5);
    for (const e of l.events) {
      if (e.type === 'liftoff') lifted = true;
      if (e.type === 'orbit') orbit = over = true;
      if (e.type === 'no_liftoff' || e.type === 'apogee' && e.body === 0) over = true;
    }
    const nose = l.bodies[0]!; look(nose.telemetry); over ||= short && turned !== null || l.finished || nose.down;
  }
  const s = l.summary;
  return { lifted, orbit, turned_s: turned, height_m: s.apogee_m, speed_m_s: s.max_speed_m_s, felt_g: s.max_felt_acceleration_m_s2 / 9.80665, mach: s.max_mach, time_s: l.time_s, rail_m_s: s.rail_exit_speed_m_s, least };
}

/** Something about a design that may be changed. */
export interface Knob {
  id: string; name: string; unit: string; low: number; high: number;
  read(d: Design): number; write(d: Design, x: number): void;
}
export function knobs(d: Design, steers: boolean): Knob[] {
  const out: Knob[] = [], used = new Set(d.build.stages.flatMap(s => [...s.stack, ...(s.surface ?? []).map(f => f.part)]));
  const add = (id: string, name: string, unit: string, now: number, span: number, floor: number, ceiling: number, read: Knob['read'], write: Knob['write']) => { if (now > 0) out.push({ id, name, unit, low: Math.max(floor, now / span), high: Math.min(ceiling, now * span), read, write }); };
  const mine = (d: Design, id: string) => d.own.find(s => s.id === id)!;
  for (const s of d.own) {
    if (!used.has(s.id)) continue;
    const of = (key: string, name: string, unit: string, floor: number, ceiling: number, read: (s: Sketch) => number, write: (s: Sketch, x: number) => void, span = 2) => add(`${s.id}.${key}`, `${s.name}, ${name}`, unit, read(s), span, floor, ceiling, x => read(mine(x, s.id)), (x, v) => write(mine(x, s.id), v));
    if (s.fins) {
      const f = s.fins;
      if (s.fin_outline_m?.length) of('size', 'size', 'm out', 0.02, 5, x => Math.max(...x.fin_outline_m!.map(p => p[1])), (x, v) => { const k = v / Math.max(...x.fin_outline_m!.map(p => p[1])); x.fin_outline_m = x.fin_outline_m!.map(([a, b]) => [a * k, b * k]); x.fins!.root_chord_m *= k; });
      else if (!f.tube) {
        of('span', 'reach', 'm', 0.02, 5, x => x.fins!.span_m, (x, v) => { x.fins!.span_m = v; });
        of('root', 'foot length', 'm', 0.02, 10, x => x.fins!.root_chord_m, (x, v) => { x.fins!.root_chord_m = v; });
        if (!s.fin_round) { of('tip', 'tip length', 'm', 0.005, 10, x => x.fins!.tip_chord_m, (x, v) => { x.fins!.tip_chord_m = v; }); of('sweep', 'sweep', 'm', 0, 10, x => x.fins!.sweep_length_m, (x, v) => { x.fins!.sweep_length_m = v; }); }
      }
      of('thick', 'thickness', 'mm', 0.3, 50, x => x.wall_m * 1000, (x, v) => { x.wall_m = v / 1000; });
    } else {
      if (s.kind !== 'engine' && s.outline_m.length) of('long', 'length', 'm', 0.05, 40, x => x.outline_m.at(-1)![0], (x, v) => { const k = v / x.outline_m.at(-1)![0]; x.outline_m = x.outline_m.map(([a, r]) => [a * k, r]); });
      of('wall', 'wall', 'mm', 0.5, 30, x => x.wall_m * 1000, (x, v) => { x.wall_m = v / 1000; });
    }
  }
  d.build.stages.forEach((_, i) => out.push({ id: `fill.${i}`, name: d.build.stages.length > 1 ? `Stage ${d.build.stages.length - i}, tanks filled` : 'Tanks filled', unit: '%', low: 20, high: 100, read: x => (x.build.stages[i]!.fill ?? 1) * 100, write: (x, v) => { x.build.stages[i]!.fill = v / 100; } }));
  if (!steers) out.push({ id: 'rail', name: 'Lean of the launch rail', unit: '°', low: 60, high: 90, read: x => x.rail_elevation_deg, write: (x, v) => { x.rail_elevation_deg = v; } });
  return out;
}

export type Aim = 'high' | 'fast' | 'reach' | 'light';
export interface Wish { aim: Aim; height_m: number; widths: number; most_g: number | null }
export interface Tried { design: Design; climb: Climb; weight_kg: number; score: number; good: boolean }

/** Higher is better. Broken wishes always lose to kept ones, and less broken beats more broken. */
export function score(c: Climb, kg: number, w: Wish): { score: number; good: boolean } {
  let bad = 0;
  if (!c.lifted) return { score: -1e6, good: false };
  // The later it turns over, the closer it is to not doing so at all.
  if (c.turned_s !== null) return { score: -10 - 1000 / (1 + c.turned_s), good: false };
  if (c.least) bad += Math.max(0, w.widths - c.least.widths);
  if (w.most_g !== null) bad += Math.max(0, c.felt_g / w.most_g - 1);
  if (w.aim === 'light') bad += Math.max(0, 1 - c.height_m / w.height_m);
  if (bad > 1e-9) return { score: -bad, good: false };
  // Always above zero, and compared as shares, so that one step rule suits all.
  return { score: w.aim === 'high' ? c.height_m : w.aim === 'fast' ? c.speed_m_s : w.aim === 'light' ? 1e9 / kg : 1 / (1e-4 + Math.abs(c.height_m / w.height_m - 1)), good: true };
}

/**
 * Tries changes one after the other and keeps what helps, with steps that grow and shrink (a pattern search, Hooke and Jeeves 1961).
 * `judge` gives null for a design that cannot be built.
 */
export async function search(start: number[], judge: (x: number[]) => Promise<number | null>, most: number, wanted: () => boolean): Promise<{ x: number[]; score: number; tries: number } | null> {
  let tries = 0; const seen = new Map<string, number | null>();
  const at = async (x: number[]) => { const key = x.map(v => v.toFixed(5)).join(); if (seen.has(key)) return seen.get(key)!; tries++; const s = await judge(x); seen.set(key, s); return s; };
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  const first = await at(start); if (first === null) return null;
  let x = [...start], best = first; const step = start.map(() => 0.12), way = start.map(() => 1);
  while (tries < most && wanted() && Math.max(...step) > 0.004) {
    const from = [...x];
    for (let i = 0; i < x.length && tries < most && wanted(); i++) {
      if (step[i]! < 0.004) continue;
      let hit = false;
      for (const w of [way[i]!, -way[i]!]) {
        const y = [...x]; y[i] = clip(y[i]! + w * step[i]!); if (y[i] === x[i]) continue;
        const s = await at(y); if (s !== null && s > best) { best = s; x = y; way[i] = w; hit = true; break; }
      }
      step[i] = hit ? Math.min(0.25, step[i]! * 1.4) : step[i]! * 0.5;
    }
    // Once more the same way, all together.
    if (x.some((v, i) => v !== from[i])) { const y = x.map((v, i) => clip(2 * v - from[i]!)), s = await at(y); if (s !== null && s > best) { best = s; x = y; } }
  }
  return { x, score: best, tries };
}

/** Search for a better design. `told` hears of every try. The design itself is not changed. */
export async function improve(app: App, chosen: Knob[], wish: Wish, most: number, wanted: () => boolean, told: (tries: number, best: Tried) => void): Promise<{ before: Tried; best: Tried } | null> {
  const { core, store } = app, start = structuredClone(store.design), steers = store.facts.steers; let before: Tried | null = null, best: Tried | null = null, n = 0;
  const own = start.own.length;
  const judge = async (x: number[]) => {
    const d = structuredClone(start); chosen.forEach((k, i) => k.write(d, Number((k.low + x[i]! * (k.high - k.low)).toPrecision(3))));
    n++;
    try {
      if (own) await core.ownParts(d.own);
      const r = await core.report(d.build), kg = r.volume?.total_kg ?? r.firing_order[0]!.ignition_mass_kg, q = { ...request(app), build: d.build, elevation_deg: steers ? 90 : d.rail_elevation_deg };
      const c = await climb(core, q, steers, wanted, true); if (!c) return null;
      const s = score(c, kg, wish), t: Tried = { design: d, climb: c, weight_kg: kg, ...s }; before ??= t;
      if (!best || t.score > best.score) best = t;
      told(n, best); return t.score;
    } catch { return null; }
  };
  const share = chosen.map(k => Math.min(1, Math.max(0, (k.read(start) - k.low) / (k.high - k.low))));
  try { await search(share, judge, most, wanted); } finally { if (own) await core.ownParts(store.design.own); }
  return before && best ? { before, best } : null;
}
