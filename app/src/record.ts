// What was measured during a flight, moment by moment, for graphs and tables.
import type { FlightEvent, Look, Telemetry } from './contract.ts';
import { headline, place } from './flight.ts';

export interface Column { id: string; name: string; unit: string; of(t: Telemetry, l: Look): number }
export const columns: Column[] = [
  { id: 'time', name: 'Time', unit: 's', of: (_, l) => l.time_s },
  { id: 'height', name: 'Height', unit: 'm', of: t => t.height_m },
  { id: 'distance', name: 'Distance', unit: 'm', of: (_, l) => place(l)[0] },
  { id: 'speed', name: 'Speed', unit: 'm/s', of: t => t.speed_m_s },
  { id: 'climb', name: 'Climb speed', unit: 'm/s', of: t => t.climb_m_s },
  { id: 'felt', name: 'Felt acceleration', unit: 'g', of: t => t.felt_g },
  { id: 'mach', name: 'Mach number', unit: '', of: t => t.mach },
  { id: 'pressure', name: 'Air pressure on it', unit: 'kPa', of: t => t.dynamic_pressure_pa / 1000 },
  { id: 'thrust', name: 'Engine push', unit: 'kN', of: t => t.thrust_n / 1000 },
  { id: 'drag', name: 'Air drag', unit: 'kN', of: t => t.drag_n / 1000 },
  { id: 'mass', name: 'Weight', unit: 'kg', of: (_, l) => l.bodies[0]!.mass_kg },
  { id: 'propellant', name: 'Propellant in this stage', unit: 'kg', of: (_, l) => l.bodies[0]!.propellant_kg },
  { id: 'angle', name: 'Angle to the air', unit: '°', of: t => t.angle_of_attack_deg },
  { id: 'margin', name: 'Stability', unit: 'widths', of: t => t.static_margin_cal },
  { id: 'balance', name: 'Balance point from the nose', unit: 'm', of: t => t.balance_m },
  { id: 'centre', name: 'Centre of air forces from the nose', unit: 'm', of: t => t.pressure_m },
  { id: 'spin', name: 'Spin', unit: 'turns/s', of: t => t.spin_hz },
  { id: 'latitude', name: 'Latitude', unit: '°', of: t => t.latitude_deg },
  { id: 'longitude', name: 'Longitude', unit: '°', of: t => t.longitude_deg },
];
export const columnAt = new Map(columns.map((c, i) => [c.id, i]));

export class Flight {
  readonly rows: number[][] = [];
  readonly marks: { time_s: number; name: string }[] = [];
  readonly name: string;
  constructor(name: string) { this.name = name; }
  /** At most 25 rows a second. */
  add(l: Look) {
    const t = l.bodies[0]!.telemetry, last = this.rows.at(-1);
    if (t && (!last || l.time_s - last[0]! > 0.0399)) this.rows.push(columns.map(c => c.of(t, l)));
    for (const e of l.events as FlightEvent[]) { const name = !e.body && ['burnout', 'separation', 'apogee', 'parachute', 'touchdown', 'engine_stop', 'orbit'].includes(e.type) && headline(e); if (name) this.marks.push({ time_s: e.time_s, name }); }
  }
  csv(): string {
    const digits = (x: number) => String(Number(x.toPrecision(8)));
    return [columns.map(c => c.unit ? `${c.name} (${c.unit})` : c.name).join(','), ...this.rows.map(r => r.map(digits).join(','))].join('\r\n') + '\r\n';
  }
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
