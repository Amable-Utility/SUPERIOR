// Where trees, bushes and rocks stand around the pads.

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
