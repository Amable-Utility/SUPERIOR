// Flying one rocket many times with small differences: who does the work, and what the results say.
import type { LaunchRequest, Outcome, Quantity, Sketch, Spread } from './contract.ts';
import { Core } from './core.ts';

export interface Kind { id: Quantity; name: string; unit: string; size: number; /** Shown value is this many times the core's. */ times: number; on: boolean; hint: string }
/** Sizes are typical guesses of ours, not measurements. The player knows better what they fly. */
export const kinds: Kind[] = [
  { id: 'wind_speed', name: 'Wind speed', unit: '%', size: 20, times: 100, on: true, hint: 'Of the wind you planned with, at every height' },
  { id: 'wind_turn_deg', name: 'Wind direction', unit: '°', size: 10, times: 1, on: true, hint: 'The whole wind turns by this much' },
  { id: 'air_density', name: 'Density of the air', unit: '%', size: 2, times: 100, on: true, hint: 'Warm days have thinner air' },
  { id: 'rail_tilt_deg', name: 'Lean of the rail', unit: '°', size: 0.5, times: 1, on: true, hint: 'Up or down from what you set' },
  { id: 'rail_turn_deg', name: 'Direction of the rail', unit: '°', size: 2, times: 1, on: true, hint: 'Left or right of what you set' },
  { id: 'dry_weight', name: 'Weight without propellant', unit: '%', size: 1, times: 100, on: true, hint: 'Glue, paint and things weighed badly' },
  { id: 'balance_m', name: 'Balance point', unit: 'mm', size: 10, times: 1000, on: true, hint: 'Along the rocket' },
  { id: 'drag', name: 'Drag', unit: '%', size: 5, times: 100, on: true, hint: 'How rough and how well fitted the outside is' },
  { id: 'lift', name: 'Push of the air from the side', unit: '%', size: 5, times: 100, on: false, hint: 'What keeps it straight' },
  { id: 'thrust', name: 'Thrust (burn time to match)', unit: '%', size: 3, times: 100, on: true, hint: 'Burns faster or slower, with the same total push' },
  { id: 'impulse', name: 'Total push of the engine', unit: '%', size: 1.5, times: 100, on: true, hint: 'No two motors are quite alike' },
  { id: 'engine_lean_deg', name: 'Engine out of line', unit: '°', size: 0.1, times: 1, on: true, hint: 'To a random side' },
  { id: 'fin_turn_deg', name: 'Fins out of line', unit: '°', size: 0.1, times: 1, on: true, hint: 'All turned alike, which makes it spin' },
  { id: 'staging_late_s', name: 'Next stage late', unit: 's', size: 0.2, times: 1, on: true, hint: 'Never early' },
  { id: 'parachute_late_s', name: 'Parachute late', unit: 's', size: 0.5, times: 1, on: true, hint: 'Never early' },
  { id: 'parachute_drag', name: 'Drag of the parachute', unit: '%', size: 5, times: 100, on: true, hint: 'How well it opens' },
  { id: 'parachute_fails', name: 'Chance that no parachute opens', unit: '%', size: 2, times: 100, on: false, hint: 'Of all flights' },
];

/** Several flight cores side by side, so that hundreds of flights take seconds. */
export async function flyMany(q: LaunchRequest, own: Sketch[], densities: Record<string, number>, spreads: Spread[], seed: number, total: number, wanted: () => boolean, told: (done: Outcome[]) => void): Promise<Outcome[]> {
  const all: (Outcome | undefined)[] = Array.from({ length: total }); let next = 0, failed: Error | null = null;
  const crew: Core[] = [];
  const work = async (core: Core) => {
    for (const [m, x] of Object.entries(densities)) await core.setDensity(m, x);
    if (own.length) await core.ownParts(own);
    const size = core.stop ? 3 : 1;
    while (wanted() && !failed && next < total) {
      const from = next, count = Math.min(size, total - from); next += count;
      const got = await core.spread({ ...q, spreads, seed, total, from, count }); got.forEach((o, i) => { all[from + i] = o; });
      told(all.filter(o => !!o)); if (!core.stop) await new Promise(r => setTimeout(r));
    }
  };
  try {
    const first = await Core.start(); crew.push(first);
    const jobs = [work(first)];
    // One thread stays free for the page.
    if (first.stop) for (let i = 1; i < Math.min(8, (navigator.hardwareConcurrency || 4) - 1, Math.ceil(total / 3)); i++) jobs.push(Core.start().then(c => { crew.push(c); return work(c); }));
    await Promise.all(jobs.map(j => j.catch((e: Error) => { failed ??= e; })));
  } finally { crew.forEach(c => c.stop?.()); }
  if (failed) throw failed;
  return all.filter(o => !!o);
}

/** The value this share of a sorted list lies below. */
export function share(sorted: number[], p: number): number {
  const at = p * (sorted.length - 1), i = Math.floor(at); return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * (at - i);
}
export interface Stats { mean: number; deviation: number; low: number; middle: number; high: number }
export function stats(v: number[]): Stats {
  const s = [...v].sort((a, b) => a - b), mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { mean, deviation: v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1)) : 0, low: share(s, 0.05), middle: share(s, 0.5), high: share(s, 0.95) };
}

export interface Area { east: number; north: number; /** Half axes for one standard deviation, the long one first, and the way it points from east towards north, in radians. */ long: number; wide: number; turn: number; /** Half and nine in ten land within so far of the middle. */ half: number; most: number }
/** The middle of the landings and the ellipse around it, from how they scatter (principal axes: Pearson, 1901). */
export function area(at: [number, number][]): Area {
  const n = at.length, east = at.reduce((a, p) => a + p[0], 0) / n, north = at.reduce((a, p) => a + p[1], 0) / n; let xx = 0, yy = 0, xy = 0;
  for (const [x, y] of at) { xx += (x - east) ** 2; yy += (y - north) ** 2; xy += (x - east) * (y - north); }
  const k = Math.max(1, n - 1), mean = (xx + yy) / 2 / k, off = Math.hypot((xx - yy) / 2 / k, xy / k), d = at.map(p => Math.hypot(p[0] - east, p[1] - north)).sort((a, b) => a - b);
  return { east, north, long: Math.sqrt(mean + off), wide: Math.sqrt(Math.max(0, mean - off)), turn: 0.5 * Math.atan2(2 * xy, xx - yy), half: share(d, 0.5), most: share(d, 0.9) };
}
/** An ellipse this many standard deviations out holds such a share of a bell-shaped scatter in two directions. */
export const reach = (p: number) => Math.sqrt(-2 * Math.log(1 - p));

/** How sure a share seen in some flights is: 95 % limits (Wilson, 1927). */
export function sure(hits: number, n: number): [number, number] {
  const z = 1.96, p = hits / n, m = (p + z * z / 2 / n) / (1 + z * z / n), w = z / (1 + z * z / n) * Math.sqrt(p * (1 - p) / n + z * z / 4 / n / n); return [Math.max(0, m - w), Math.min(1, m + w)];
}

const ranks = (v: number[]) => { const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]), out: number[] = []; for (let i = 0; i < order.length;) { let j = i; while (j < order.length && order[j]![0] === order[i]![0]) j++; for (let k = i; k < j; k++) out[order[k]![1]] = (i + j - 1) / 2; i = j; } return out; };
/** How closely two lists rise together, -1 to 1, whatever the shape of the curve between them (Spearman, 1904). */
export function together(a: number[], b: number[]): number {
  const x = ranks(a), y = ranks(b), m = (a.length - 1) / 2; let xy = 0, xx = 0, yy = 0; for (let i = 0; i < x.length; i++) { xy += (x[i]! - m) * (y[i]! - m); xx += (x[i]! - m) ** 2; yy += (y[i]! - m) ** 2; }
  return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
}

export const landed = (o: Outcome) => o.places.find(p => p.body === 0);
export const results: { id: string; name: string; unit: string; of(o: Outcome): number | null }[] = [
  { id: 'far', name: 'Landing distance from the pad', unit: 'm', of: o => { const p = landed(o); return p ? Math.hypot(p.east_m, p.north_m) : null; } },
  { id: 'height', name: 'Highest point', unit: 'm', of: o => o.apogee_m },
  { id: 'speed', name: 'Top speed', unit: 'm/s', of: o => o.max_speed_m_s },
  { id: 'mach', name: 'Top Mach number', unit: '', of: o => o.max_mach },
  { id: 'pressure', name: 'Hardest push of the air', unit: 'kPa', of: o => o.max_pressure_pa / 1000 },
  { id: 'felt', name: 'Most felt', unit: 'g', of: o => o.max_felt_g },
  { id: 'rail', name: 'Speed off the rail', unit: 'm/s', of: o => o.rail_exit_m_s },
  { id: 'touch', name: 'Landing speed', unit: 'm/s', of: o => landed(o)?.speed_m_s ?? null },
  { id: 'time', name: 'Whole flight', unit: 's', of: o => o.time_s },
];
/** The drawn value as one number. */
export const drawn = (o: Outcome, q: Quantity): number => q === 'engine_lean_deg' ? Math.hypot(...o.trial.engine_lean_deg) : q === 'parachute_fails' ? Number(o.trial.parachute_fails) : o.trial[q];

/** Which differences decide a result, the strongest first. Below `noise` it may be chance. */
export function deciders(all: Outcome[], spreads: Spread[], of: (o: Outcome) => number | null): { list: { what: Quantity; much: number }[]; noise: number } {
  const good = all.filter(o => of(o) !== null), y = good.map(o => of(o)!);
  return { noise: 1.96 / Math.sqrt(Math.max(1, good.length - 1)), list: spreads.map(s => ({ what: s.what, much: together(good.map(o => drawn(o, s.what)), y) })).sort((a, b) => Math.abs(b.much) - Math.abs(a.much)) };
}

export function manyCsv(all: Outcome[]): string {
  const cell = (x: number) => String(Number(x.toPrecision(8))), head = ['Flight', ...kinds.map(k => `${k.name}${k.unit === '%' ? ' (share)' : ` (${k.id.endsWith('_m') ? 'm' : k.unit})`}`), ...results.map(r => r.unit ? `${r.name} (${r.unit})` : r.name), 'Landed east (m)', 'Landed north (m)', 'Dropped stages east;north (m)'];
  return [head.join(','), ...all.map((o, i) => { const p = landed(o); return [String(i + 1), ...kinds.map(k => cell(drawn(o, k.id))), ...results.map(r => { const x = r.of(o); return x === null ? '' : cell(x); }), p ? cell(p.east_m) : '', p ? cell(p.north_m) : '', o.places.filter(x => x.body).map(x => `${cell(x.east_m)};${cell(x.north_m)}`).join(' ')].join(','); })].join('\r\n') + '\r\n';
}
