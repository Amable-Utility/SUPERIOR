// Tables a player brings along: measured weather by height, and drag and lift by speed. Read from any text with
// columns: files from spreadsheets, other programs and weather balloons.
import type { AirTables, Effect, Weather } from './contract.ts';

export interface Table { heads: string[]; rows: (number | null)[][] }
const numeric = (s: string) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s);

/** Columns split by comma, semicolon, tab or spaces. Lines with # are remarks, except when they name the columns. */
export function readTable(text: string): Table {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim() && !/^[\s-]+$/.test(l));
  // Weather balloons: columns seven characters wide, some of them empty.
  const wide = lines.findIndex(l => /^\s*PRES\s+HGHT\s+TEMP/.test(l));
  if (wide >= 0) {
    const cut = (l: string) => Array.from({ length: Math.ceil(lines[wide]!.length / 7) }, (_, i) => l.slice(i * 7, i * 7 + 7).trim());
    const heads = cut(lines[wide]!), units = cut(lines[wide + 1] ?? ''), rows: Table['rows'] = [];
    for (const l of lines.slice(wide + 1)) { const c = cut(l); if (c.some(numeric) && c.every(x => !x || numeric(x))) rows.push(c.map(x => x ? Number(x) : null)); else if (rows.length) break; }
    return { heads: heads.map((x, i) => `${x} ${units[i] ?? ''}`.trim().toLowerCase()), rows };
  }
  const sample = lines.find(l => /\d/.test(l) && !/^\s*[#!%"a-z]/i.test(l)) ?? '', by = sample.includes('\t') ? '\t' : sample.includes(';') ? ';' : sample.includes(',') ? ',' : /\s+/, decimal = by === ';' || by === '\t';
  const split = (l: string) => l.trim().split(by).map(c => c.trim().replace(/^"|"$/g, '')), read = (c: string) => decimal ? c.replace(',', '.') : c;
  let heads: string[] = []; const rows: Table['rows'] = [];
  for (const l of lines) {
    const cells = split(l.replace(/^\s*[#!%]+/, '')), n = cells.map(read);
    if (!/^\s*[#!%]/.test(l) && numeric(n[0]!) && n.every(x => !x || numeric(x) || /^(nan|-+|n\/a)$/i.test(x))) rows.push(n.map(x => numeric(x) ? Number(x) : null));
    else if (!rows.length && cells.length > 1) heads = cells.map(c => c.toLowerCase());
  }
  return { heads: heads.length >= (rows[0]?.length ?? 0) ? heads : [], rows };
}

const column = (t: Table, names: RegExp, not?: RegExp) => t.heads.findIndex(x => names.test(x) && !not?.test(x));
/** Metres, m/s and degrees Celsius from what the name of the column says. */
export const scale = (head = '') => /knot|\bkts?\b|sknt/.test(head) ? 0.514444 : /km\/h|kph/.test(head) ? 1 / 3.6 : /mph/.test(head) ? 0.44704 : /\b(ft|feet)\b/.test(head) ? 0.3048 : /\bkm\b/.test(head) ? 1000 : 1;
const celsius = (head = '') => /\(k\)|\bk\b|kelvin/.test(head) ? (x: number) => x - 273.15 : /°f|\bf\b|fahrenheit/.test(head) ? (x: number) => (x - 32) / 1.8 : (x: number) => x;
/** One row for each value of the first column, rising. */
const rising = <T extends number[]>(rows: T[]) => { const seen = new Set<number>(); return rows.filter(r => !seen.has(r[0]!) && seen.add(r[0]!)).sort((a, b) => a[0]! - b[0]!); };

/** Weather by height. Without names: height, wind speed, where it comes from, temperature. `ground_m` is added to the heights. */
export function readWeather(text: string, ground_m = 0): Pick<Weather, 'winds' | 'temperatures'> {
  const t = readTable(text); if (!t.rows.length) throw new Error('There are no rows of numbers in this.');
  const named = t.heads.length > 0, at = named ? { h: column(t, /height|hght|altitude|^alt|^z\b|elev/), v: column(t, /speed|sknt|wspd|velocity/, /direction/), d: column(t, /direc|drct|wdir|^from|bearing/), c: column(t, /temp/, /dew|dwp/) } : { h: 0, v: 1, d: 2, c: 3 };
  if (at.h < 0) throw new Error('No column is called height or altitude.');
  if (named && at.c < 0 && (at.v < 0 || at.d < 0)) throw new Error('Name the columns height, speed, direction and temperature.');
  const [kh, kv, warm] = [scale(t.heads[at.h]), scale(t.heads[at.v]), celsius(t.heads[at.c])], cell = (r: (number | null)[], i: number) => i < 0 ? null : r[i] ?? null;
  const winds: Weather['winds'] = [], temperatures: Weather['temperatures'] = [];
  for (const r of t.rows) {
    const h = cell(r, at.h), v = cell(r, at.v), d = cell(r, at.d), c = cell(r, at.c); if (h === null) continue;
    if (v !== null && d !== null) winds.push([h * kh + ground_m, v * kv, d]);
    if (c !== null) temperatures.push([h * kh + ground_m, warm(c)]);
  }
  if (!winds.length && !temperatures.length) throw new Error('Each row needs a height, and then wind speed and direction, or a temperature.');
  return { winds: rising(winds), temperatures: rising(temperatures) };
}

/** Drag and lift by speed. Without names: Mach, drag, lift slope, place. */
export function readAir(text: string): AirTables {
  const t = readTable(text); if (!t.rows.length) throw new Error('There are no rows of numbers in this.');
  const named = t.heads.length > 0, on = /\bon\b|burning|powered/, first = (...tries: [RegExp, RegExp?][]) => tries.map(x => column(t, ...x)).find(i => i >= 0) ?? -1;
  // Some programs give one row for each angle to the wind. Straight flight is what counts, and the lift at the smallest angle gives its slope.
  const at = named ? { m: column(t, /mach/), a: column(t, /alpha|angle/, /cn|slope|per rad/), d: first([/cd.*\boff\b|drag.*\boff\b/], [/drag|\bcd\b|^cd/, on]), on: column(t, /(cd|drag).*(\bon\b|burning|powered)/), l: first([/slope|cn ?alpha|per rad/], [/lift|cn|normal/, /potential|viscous/]), p: column(t, /place|\bcp\b|^cp|pressure/) } : { m: 0, a: -1, d: 1, on: -1, l: 2, p: 3 };
  if (at.m < 0) throw new Error('No column is called Mach.');
  // Tables with this column come from a program that counts in inches and does not say so.
  const inches = /\bin\b|inch/.test(t.heads[at.p] ?? '') || t.heads.some(x => /cn potential/.test(x)), per = /deg|°/.test(t.heads[at.l] ?? '') ? 180 / Math.PI : 1, long = inches ? 0.0254 : /\bmm\b/.test(t.heads[at.p] ?? '') ? 0.001 : /\bcm\b/.test(t.heads[at.p] ?? '') ? 0.01 : 1;
  const lone = at.a >= 0 && !/slope|alpha|per rad/.test(t.heads[at.l] ?? ''), straight = at.a < 0 ? 0 : Math.min(...t.rows.map(r => Math.abs(r[at.a] ?? Infinity)));
  const least = Math.min(...t.rows.map(r => { const a = Math.abs(r[at.a] ?? 0); return a > 0.01 ? a : Infinity; }));
  const drag: [number, number][] = [], drag_on: [number, number][] = [], lift: [number, number, number][] = [];
  for (const r of t.rows) {
    const m = r[at.m] ?? null, d = r[at.d] ?? null, l = r[at.l] ?? null, p = r[at.p] ?? null; if (m === null) continue;
    const angle = r[at.a] ?? 0, here = at.a < 0 || Math.abs(Math.abs(angle) - straight) < 1e-6, burning = r[at.on] ?? null;
    if (here && d !== null) drag.push([m, d]); if (here && burning !== null) drag_on.push([m, burning]);
    if (l !== null && p !== null && (lone ? Math.abs(angle - least) < 1e-6 : here)) lift.push([m, lone ? l / (angle * Math.PI / 180) : l * per, p * long]);
  }
  if (!drag.length && !lift.length) throw new Error('Each row needs a Mach number and a drag coefficient, or a lift slope and its place.');
  return { ...(drag.length && { drag: rising(drag) }), ...(drag.length && drag_on.length && { drag_on: rising(drag_on) }), ...(lift.length && { lift: rising(lift) }) };
}

const tidy = (x: number) => String(Number(x.toPrecision(6)));
export const weatherText = (w: Weather) => {
  const at = [...new Set([...w.winds, ...w.temperatures].map(r => r[0]))].sort((a, b) => a - b);
  return ['Height above the sea (m),Wind speed (m/s),From direction (°),Temperature (°C)', ...at.map(h => { const a = w.winds.find(r => r[0] === h), b = w.temperatures.find(r => r[0] === h); return [h, a?.[1], a?.[2], b?.[1]].map(x => x === undefined ? '' : tidy(x)).join(','); })].join('\n');
};
export const airText = (a: AirTables) => {
  const at = [...new Set([...(a.drag ?? []), ...(a.drag_on ?? []), ...(a.lift ?? [])].map(r => r[0]))].sort((x, y) => x - y), on = a.drag_on;
  return [`Mach,Drag coefficient,${on ? 'Drag coefficient with engines on,' : ''}Lift slope (per radian),Place from the nose (m)`, ...at.map(m => { const d = a.drag?.find(r => r[0] === m), l = a.lift?.find(r => r[0] === m); return [m, d?.[1], ...(on ? [on.find(r => r[0] === m)?.[1]] : []), l?.[1], l?.[2]].map(x => x === undefined ? '' : tidy(x)).join(','); })].join('\n');
};
/** Mach numbers of the table we give away. */
export const MACHS = [0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.4, 1.7, 2, 2.5, 3, 4, 5, 7, 10];
/** Our own values, as such a table. */
export function ours(at: [number, Effect[]][]): AirTables {
  return { drag: at.map(([m, e]) => [m, e.reduce((a, x) => a + x.cd, 0)]), lift: at.map(([m, e]) => { const l = e.reduce((a, x) => a + x.lift, 0); return [m, l, e.reduce((a, x) => a + x.lift * (x.pressure_m ?? 0), 0) / l]; }) };
}
const pairs = (v: unknown, n: number) => Array.isArray(v) ? v.filter((r): r is number[] => Array.isArray(r) && r.length === n && r.every(Number.isFinite)).slice(0, 5000) : [];
/** From a saved design. The core judges the numbers. */
export function cleanWeather(w: Weather | null | undefined): Weather | null {
  if (!w || typeof w !== 'object') return null;
  const out: Weather = { winds: pairs(w.winds, 3) as Weather['winds'], temperatures: pairs(w.temperatures, 2) as Weather['temperatures'], ground_c: Number.isFinite(w.ground_c) ? w.ground_c : null, ground_hpa: Number.isFinite(w.ground_hpa) ? w.ground_hpa : null };
  return out.winds.length || out.temperatures.length || out.ground_c !== null || out.ground_hpa !== null ? out : null;
}
export function cleanAir(a: AirTables | undefined): AirTables | null {
  const drag = pairs(a?.drag, 2) as [number, number][], drag_on = pairs(a?.drag_on, 2) as [number, number][], lift = pairs(a?.lift, 3) as [number, number, number][];
  return drag.length || lift.length ? { ...(drag.length && { drag }), ...(drag.length && drag_on.length && { drag_on }), ...(lift.length && { lift }) } : null;
}
