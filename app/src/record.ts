// What was measured during a flight, moment by moment, for graphs and tables.
import type { FlightEvent, Look, Telemetry } from './contract.ts';
import { headline, place } from './flight.ts';
import { readTable, scale } from './tables.ts';

export interface Column { id: string; name: string; unit: string; of(t: Telemetry, l: Look): number }
export const columns: Column[] = [
  { id: 'time', name: 'Time', unit: 's', of: (_, l) => l.time_s },
  { id: 'height', name: 'Height', unit: 'm', of: t => t.height_m },
  { id: 'distance', name: 'Distance', unit: 'm', of: (_, l) => place(l)[0] },
  { id: 'speed', name: 'Speed', unit: 'm/s', of: t => t.speed_m_s },
  { id: 'climb', name: 'Climb speed', unit: 'm/s', of: t => t.climb_m_s },
  { id: 'felt', name: 'Felt acceleration', unit: 'g', of: t => t.felt_g },
  { id: 'mach', name: 'Mach number', unit: '', of: t => t.mach },
  { id: 'pressure', name: 'Push of the air', unit: 'kPa', of: t => t.dynamic_pressure_pa / 1000 },
  { id: 'skin', name: 'Hottest skin', unit: '°C', of: t => t.skin_k === null ? NaN : t.skin_k - 273.15 },
  { id: 'thrust', name: 'Engine push', unit: 'kN', of: t => t.thrust_n / 1000 },
  { id: 'drag', name: 'Air drag', unit: 'kN', of: t => t.drag_n / 1000 },
  { id: 'mass', name: 'Weight', unit: 'kg', of: (_, l) => l.bodies[0]!.mass_kg },
  { id: 'propellant', name: 'Propellant in this stage', unit: 'kg', of: (_, l) => l.bodies[0]!.propellant_kg },
  { id: 'angle', name: 'Angle to the air', unit: '°', of: t => t.angle_of_attack_deg },
  { id: 'margin', name: 'Stability', unit: 'widths', of: t => t.static_margin_cal },
  { id: 'balance', name: 'Balance point from the nose', unit: 'm', of: t => t.balance_m },
  { id: 'centre', name: 'Centre of air forces from the nose', unit: 'm', of: t => t.pressure_m },
  { id: 'spin', name: 'Spin', unit: 'turns/s', of: t => t.spin_hz },
  { id: 'altitude', name: 'Height above the sea', unit: 'm', of: t => t.altitude_m },
  { id: 'sideways', name: 'Speed across the ground', unit: 'm/s', of: t => Math.sqrt(Math.max(0, t.speed_m_s ** 2 - t.climb_m_s ** 2)) },
  { id: 'east', name: 'East of the pad', unit: 'm', of: (_, l) => l.bodies[0]!.position_scene_m.x },
  { id: 'north', name: 'North of the pad', unit: 'm', of: (_, l) => -l.bodies[0]!.position_scene_m.z },
  { id: 'lean', name: 'Lean from upright', unit: '°', of: (_, l) => { const q = l.bodies[0]!.attitude_scene; return Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z)))) * 180 / Math.PI; } },
  { id: 'push', name: 'Push against weight', unit: '×', of: (t, l) => t.thrust_n / (l.bodies[0]!.mass_kg * 9.80665) },
  { id: 'throttle', name: 'Throttle', unit: '%', of: (_, l) => l.bodies[0]!.engine_on ? l.bodies[0]!.throttle * 100 : 0 },
  { id: 'swivel', name: 'Engine turned by', unit: '°', of: (_, l) => { const [x, z] = l.bodies[0]!.swivel; return l.bodies[0]!.engine_on ? Math.asin(Math.min(1, Math.hypot(x, z))) * 180 / Math.PI : 0; } },
  { id: 'drag_area', name: 'Drag area', unit: 'm²', of: t => t.dynamic_pressure_pa > 1 ? t.drag_n / t.dynamic_pressure_pa : NaN },
  { id: 'orbit_low', name: 'Lowest point of the orbit', unit: 'km', of: t => t.orbit_m[0] / 1000 },
  { id: 'orbit_high', name: 'Highest point of the orbit', unit: 'km', of: t => t.orbit_m[1] / 1000 },
  { id: 'latitude', name: 'Latitude', unit: '°', of: t => t.latitude_deg },
  { id: 'longitude', name: 'Longitude', unit: '°', of: t => t.longitude_deg },
];
export const columnAt = new Map(columns.map((c, i) => [c.id, i]));

export class Flight {
  readonly rows: number[][] = [];
  readonly marks: { time_s: number; name: string }[] = [];
  readonly name: string;
  /** Seconds to add to its times, for a flight measured elsewhere. */
  shift = 0;
  constructor(name: string) { this.name = name; }
  /** At most 25 rows a second. */
  add(l: Look) {
    const t = l.bodies[0]!.telemetry, last = this.rows.at(-1);
    if (t && (!last || l.time_s - last[0]! > 0.0399)) this.rows.push(columns.map(c => c.of(t, l)));
    for (const e of l.events as FlightEvent[]) { const name = !e.body && ['burnout', 'separation', 'side_burnout', 'sides_away', 'apogee', 'parachute', 'touchdown', 'engine_stop', 'orbit', 'boost_end', 'entry', 'flutter'].includes(e.type) && headline(e); if (name) this.marks.push({ time_s: e.time_s, name }); }
  }
  csv(): string {
    const digits = (x: number) => !Number.isFinite(x) ? '' : String(Number(x.toPrecision(8)));
    return [columns.map(c => c.unit ? `${c.name} (${c.unit})` : c.name).join(','), ...this.rows.map(r => r.map(digits).join(','))].join('\r\n') + '\r\n';
  }
}

/** Flights from files, kept for this visit. */
export const opened: Flight[] = [];

/** What the names of columns in other people's files mean. The first that fits counts. */
const meanings: [string, RegExp, RegExp?][] = [['time', /^time|^t\b|elapsed|seconds/, /apogee|optimum/], ['height', /altitude|height|\bagl\b|\basl\b/, /apogee/], ['climb', /(vertical|climb).*(velocity|speed)|climb/], ['sideways', /(lateral|horizontal).*(velocity|speed)/], ['speed', /velocity|speed/, /wind|vertical|lateral|horizontal|sound|angular|roll/],
  ['distance', /distance|range/], ['mach', /mach/], ['thrust', /thrust/, /ratio|weight/], ['drag', /drag/, /coeff|area/], ['mass', /mass|^weight/, /propellant|motor/], ['propellant', /propellant|motor mass/], ['angle', /angle of attack|^aoa/], ['margin', /stability margin|calib/], ['latitude', /^latitude|^lat\b/], ['longitude', /^longitude|^lon\b/], ['felt', /accel/], ['pressure', /^air pressure on it/]];
/** A flight measured by a real rocket, or flown in another program. Heights count from the first row. */
export function readFlight(name: string, text: string): { flight: Flight; found: string[] } {
  const t = readTable(text), f = new Flight(name), use = new Map<string, { at: number; k: number }>(), heads = t.heads.map(x => x.trim());
  if (t.rows.length < 3) throw new Error('This file has no table of numbers.');
  if (!heads.length) heads.push('time', 'height', 'speed');
  heads.forEach((head, at) => {
    const own = columns.find(c => (c.unit ? `${c.name} (${c.unit})` : c.name).toLowerCase() === head), id = own?.id ?? meanings.find(([, yes, no]) => yes.test(head) && !no?.test(head))?.[0]; if (!id || use.has(id)) return;
    // Only an accelerometer's g is what the crew feels. A change of speed in m/s² is something else.
    if (!own && id === 'felt' && !/\bg\b|\bg's\b/.test(head)) return;
    const k = own ? 1 : ['height', 'distance', 'speed', 'climb', 'sideways'].includes(id) ? scale(head) : ['thrust', 'drag'].includes(id) ? /\bkn\b/.test(head) ? 1 : /\blbf?\b/.test(head) ? 0.00444822 : 0.001 : ['mass', 'propellant'].includes(id) ? /\(g\)|\bgrams?\b/.test(head) ? 0.001 : /\blbm?\b/.test(head) ? 0.45359237 : /\boz\b/.test(head) ? 0.0283495 : 1 : id === 'time' && /\bms\b/.test(head) ? 0.001 : 1;
    use.set(id, { at, k });
  });
  if (!use.has('time') || use.size < 2) throw new Error('The file needs a column called time, and one more such as altitude or speed.');
  const up = use.get('height'), base = up ? (t.rows.find(r => r[up.at] !== null)?.[up.at] ?? 0) * up.k : 0; let last = -Infinity;
  for (const r of t.rows.slice(0, 200_000)) {
    const row = columns.map(c => { const u = use.get(c.id), x = u ? r[u.at] : null; return x === null || x === undefined ? NaN : x * u!.k - (c.id === 'height' ? base : 0); });
    if (row[0]! > last) { last = row[0]!; f.rows.push(row); }
  }
  return { flight: f, found: columns.filter(c => use.has(c.id)).map(c => c.name.toLowerCase()) };
}

/** No more points than can be seen, but every peak. Rows are in order of time. */
export function thin(points: [number, number][], most: number): [number, number][] {
  const size = Math.ceil(points.length / most * 2); if (size < 3) return points;
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i += size) {
    let low = i, high = i; const end = Math.min(points.length, i + size);
    for (let k = i; k < end; k++) { if (points[k]![1] < points[low]![1]) low = k; if (points[k]![1] > points[high]![1]) high = k; }
    for (const k of [...new Set([i, Math.min(low, high), Math.max(low, high)])]) out.push(points[k]!);
  }
  out.push(points.at(-1)!);
  return out;
}

/** Round numbers from low to high, about this many. */
export function ticks(low: number, high: number, about: number): number[] {
  const raw = Math.max(high - low, 1e-9) / about, ten = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * ten >= raw)! * ten, out: number[] = [];
  for (let k = Math.ceil(low / step - 1e-9); k * step <= high + step * 1e-9; k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}
