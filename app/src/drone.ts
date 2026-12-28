// The drone's shape and how the player has loaded it.
import { renamed } from './renamed.ts';
import kestrel from '@assets/drone/kestrel.json';
import type { FlyMode, LaunchRequest, Loading, Wind } from './contract.ts';
import { sites } from './kit.ts';

type P3 = [number, number, number];
export const machine = kestrel as unknown as {
  name: string;
  rotors: { at: P3[]; names: string[]; spin: number[]; radius_m: number };
  feet: P3[];
  batteries: { id: string; name: string; size_m: P3 }[];
  battery_floor_m: number;
  cargo: { size_m: P3; top_m: number; heaviest_kg: number };
  reach_m: { battery: [number, number]; cargo: [number, number] };
};

export interface DroneSetup { loading: Loading; wind: Wind; site: string; mode: FlyMode }
const names: Record<string, string> = { florida_north: 'Florida coast', dry_lake: 'Dry lake bed', high_desert: 'Desert' };
export const places = sites.filter(s => s.id in names).map(s => ({ ...s, name: names[s.id]! }));
const fresh = (): DroneSetup => ({ loading: { battery: 'long', battery_at: [0, 0.013], cargo_kg: 0, cargo_at: [0, 0] }, wind: 'light', site: 'florida_north', mode: 'steady' });

const KEY = 'superior.drone.v1';
const within = (v: unknown, [x, z]: [number, number], other: [number, number]): [number, number] => {
  const [a, b] = Array.isArray(v) ? v as unknown[] : [], fit = (n: unknown, most: number, or: number) => typeof n === 'number' && Number.isFinite(n) ? Math.min(most, Math.max(-most, n)) : or;
  return [fit(a, x, other[0]), fit(b, z, other[1])];
};
/** Whatever is wrong or missing in a saved setup becomes the usual value. */
export function readSetup(text: string | null): DroneSetup {
  const out = fresh();
  try {
    const s = JSON.parse(renamed(text ?? 'null')) as Partial<DroneSetup> | null, l = s?.loading; if (!s) return out;
    if (machine.batteries.some(b => b.id === l?.battery)) out.loading.battery = l!.battery;
    if (typeof l?.cargo_kg === 'number' && l.cargo_kg >= 0) out.loading.cargo_kg = Math.min(l.cargo_kg, machine.cargo.heaviest_kg);
    out.loading.battery_at = within(l?.battery_at, machine.reach_m.battery, out.loading.battery_at);
    out.loading.cargo_at = within(l?.cargo_at, machine.reach_m.cargo, out.loading.cargo_at);
    if (['calm', 'light', 'jet_stream'].includes(s.wind!)) out.wind = s.wind!;
    if (places.some(p => p.id === s.site)) out.site = s.site!;
    if (['steady', 'tilt', 'manual'].includes(s.mode!)) out.mode = s.mode!;
  } catch { /* not ours */ }
  return out;
}
export function savedSetup(): DroneSetup { try { return readSetup(localStorage.getItem(KEY)); } catch { return fresh(); } }
export function saveSetup(s: DroneSetup) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not allowed here */ } }

export function siteFor(s: DroneSetup): LaunchRequest['site'] {
  const p = places.find(x => x.id === s.site)!;
  return { latitude_deg: p.latitude_deg, longitude_deg: p.longitude_deg, altitude_m: p.altitude_m, wind: s.wind, surface: p.surface };
}
/** Where the battery has to sit to bring the balance point to the middle, or as near as it can get. */
export function balanced(l: Loading, mass_kg: number, battery_kg: number, off: [number, number, number]): [number, number] {
  return within([l.battery_at[0] - off[0] * mass_kg / battery_kg, l.battery_at[1] - off[2] * mass_kg / battery_kg], machine.reach_m.battery, [0, 0]);
}
