// Where things stand on the drone's flying field, for the picture and for the flight core alike.
import type { Solid } from './contract.ts';

export interface Spot { x: number; z: number; turn: number; size: number }
/** The same "random" numbers every time. */
export function dice(seed: number) { return () => (seed = seed * 16807 % 2147483647) / 2147483647; }

/** Plants or rocks from `from` metres outwards, denser near the middle. */
export function scatter(name: string, count: number, from: number, reach: number, rnd: () => number): Spot[] {
  return Array.from({ length: count }, () => {
    const a = rnd() * Math.PI * 2, d = from + (name === 'tree' && from < 40 ? from : 0) + rnd() ** 1.6 * reach;
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, turn: rnd() * 6, size: 0.6 + rnd() * 0.9 };
  });
}
/** What grows or lies on each kind of ground, and how many of it. */
export const growth = (surface: string): [string, number][] => surface === 'coast' ? [['tree', 150], ['shrub', 700]] : surface === 'desert_soil' ? [['shrub', 380], ['rock', 160]] : surface === 'dry_lakebed' ? [['rock', 60]] : [];

export const FIELD = { from: 11, reach: 420, more: 1.3, hangar: { x: -46, z: -66, turn: 0.6 }, station: { x: 38, z: -52, turn: 0.4 }, sock: { x: 7, z: -8 }, cones: [10, 20, 40, 80, 160], conesApart: 2.5 };

/** Trees or rocks of the flying field. Bushes and grass are left to the picture: they are too soft to stop a drone. */
export function fieldSpots(surface: string): { name: string; spots: Spot[] }[] {
  return growth(surface).filter(([name]) => name !== 'shrub').map(([name, count], i) => ({ name, spots: scatter(name, Math.round(count * FIELD.more), FIELD.from, FIELD.reach, dice(7 + i * 1000)) }));
}

/** Everything hard on the field, as plain shapes the size of the models. */
export function fieldSolids(surface: string): Solid[] {
  const round = (x: number, z: number, low: number, high: number, low_radius: number, high_radius: number): Solid => ({ shape: 'round', x, z, low, high, low_radius, high_radius });
  const box = (at: { x: number; z: number; turn: number }, dx: number, half_x: number, half_z: number, high: number): Solid => ({ shape: 'box', x: at.x + Math.cos(at.turn) * dx, z: at.z - Math.sin(at.turn) * dx, low: 0, high, half_x, half_z, turn: at.turn });
  const plants = fieldSpots(surface).flatMap(({ name, spots }) => spots.flatMap(({ x, z, size: k }) => name === 'tree'
    ? [round(x, z, 0, 1.6 * k, 0.16 * k, 0.16 * k), round(x, z, 1.1 * k, 5.1 * k, 1.25 * k, 0.3 * k)] : [round(x, z, 0, 0.89 * k, 0.9 * k, 0.4 * k)]));
  return [...plants, box(FIELD.hangar, 0, 6, 9, 6.8), box(FIELD.station, 0, 1.5, 1.4, 3.85), box(FIELD.station, 2.5, 1, 1.2, 3.8),
    round(FIELD.sock.x, FIELD.sock.z, 0, 6, 0.07, 0.05), ...FIELD.cones.flatMap(d => [-1, 1].map(s => round(s * FIELD.conesApart, -d, 0, 0.5, 0.15, 0.02)))];
}
