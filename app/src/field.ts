// Where things stand on the drone's flying field, for the picture and for the flight core alike.
import type { Solid } from './contract.ts';

export type Tree = 'pine' | 'oak' | 'palm';
/** Trees of size 1, m. Trunk: from, to, radius. Crown: from, to, radius below, radius above. */
export const TREES: Record<Tree, { trunk: [number, number, number]; crown: [number, number, number, number] }> = {
  pine: { trunk: [0, 1.6, 0.16], crown: [1.1, 5.1, 1.25, 0.3] }, oak: { trunk: [0, 1.7, 0.2], crown: [1.4, 4.1, 1.8, 1.2] }, palm: { trunk: [0, 3.9, 0.14], crown: [3.3, 4.7, 1.4, 0.5] },
};
export interface Spot { x: number; z: number; turn: number; size: number; kind?: Tree; /** Height of the ground there, where it is not level. */ y?: number }
/** The same "random" numbers every time. */
export function dice(seed: number) { return () => (seed = seed * 16807 % 2147483647) / 2147483647; }
/** Every place grows from one number of its own. */
const seedOf = (id: string) => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7) + 1;

/** Plants or rocks from `from` metres outwards, denser near the middle and thinning out to nothing. */
function scatter(name: string, count: number, from: number, reach: number, rnd: () => number): Spot[] {
  return Array.from({ length: count }, () => {
    const a = rnd() * Math.PI * 2, d = from + (name === 'tree' && from < 40 ? from : 0) + (1 - Math.sqrt(1 - rnd())) ** 1.15 * reach, turn = rnd() * 6, size = 0.6 + rnd() * 0.9, k = rnd();
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, turn, size, ...(name === 'tree' && { kind: k < 0.5 ? 'pine' : k < 0.75 ? 'palm' : 'oak' }) };
  });
}
/** What grows or lies on each kind of ground, and how many of it. */
const growth = (surface: string): [string, number][] => surface === 'coast' ? [['tree', 150], ['shrub', 560]] : surface === 'desert_soil' ? [['shrub', 380], ['rock', 160]] : surface === 'dry_lakebed' ? [['rock', 60]] : [];
export type Ground = { id: string; surface: string; terrain?: string };
export const spotsAt = (site: Ground, from: number, reach: number, more: number): { name: string; spots: Spot[] }[] =>
  // At the real places no firs grow, and nothing lies on the dry lake.
  growth(site.terrain && site.surface === 'dry_lakebed' ? '' : site.surface).map(([name, count], i) => ({ name, spots: scatter(name, Math.round(count * more), from, reach, dice(seedOf(site.id) * 7 + i * 1000)).map(p => site.terrain && p.kind === 'pine' ? { ...p, kind: 'oak' as const } : p) }));

export const FIELD = { from: 11, reach: 420, more: 1.3, hangar: { x: -46, z: -66, turn: 0.6 }, station: { x: 38, z: -52, turn: 0.4 }, sock: { x: 7, z: -8 }, cones: [10, 20, 40, 80, 160], conesApart: 2.5 };

/** Everything hard on the field, as plain shapes the size of the models. Bushes and grass are too soft to stop a drone. */
export function fieldSolids(site: Ground): Solid[] {
  const round = (x: number, z: number, low: number, high: number, low_radius: number, high_radius: number): Solid => ({ shape: 'round', x, z, low, high, low_radius, high_radius });
  const box = (at: { x: number; z: number; turn: number }, dx: number, half_x: number, half_z: number, high: number): Solid => ({ shape: 'box', x: at.x + Math.cos(at.turn) * dx, z: at.z - Math.sin(at.turn) * dx, low: 0, high, half_x, half_z, turn: at.turn });
  const plants = spotsAt(site, FIELD.from, FIELD.reach, FIELD.more).filter(x => x.name !== 'shrub').flatMap(({ spots }) => spots.flatMap(({ x, z, size: k, kind }) => {
    if (!kind) return [round(x, z, 0, 0.89 * k, 0.9 * k, 0.4 * k)];
    const { trunk: [a, b, r], crown: [low, high, wide, narrow] } = TREES[kind]; return [round(x, z, a * k, b * k, r * k, r * k), round(x, z, low * k, high * k, wide * k, narrow * k)];
  }));
  return [...plants, box(FIELD.hangar, 0, 6, 9, 6.8), box(FIELD.station, 0, 1.5, 1.4, 3.85), box(FIELD.station, 2.5, 1, 1.2, 3.8),
    round(FIELD.sock.x, FIELD.sock.z, 0, 6, 0.07, 0.05), ...FIELD.cones.flatMap(d => [-1, 1].map(s => round(s * FIELD.conesApart, -d, 0, 0.5, 0.15, 0.02)))];
}
