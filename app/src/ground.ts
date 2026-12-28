// The raised pad that a rocket starts from. The flight core and the picture both take its shape from here.
import type { Layout, Site } from './contract.ts';

/** How large the pad is: for a wide rocket, a middling one, or a small one. */
export type Size = 'big' | 'mid' | 'small';
/** Half its top east and south, how far the sides spread, and its height, m. */
export const MOUNDS: Record<Size, { x: number; z: number; spread: number; high: number }> = { big: { x: 70, z: 66, spread: 13, high: 8 }, mid: { x: 30, z: 30, spread: 7, high: 4 }, small: { x: 11, z: 11, spread: 4, high: 3 } };
export const padSize = (l: Pick<Layout, 'diameter_m'>): Size => l.diameter_m > 5 ? 'big' : l.diameter_m > 1 ? 'mid' : 'small';

/** What the core has to know about the ground of a real place: the pad's top is the level that heights are measured from. */
export function padOf(site: Site, l: Pick<Layout, 'diameter_m'>): { altitude_m: number; terrain?: string; mound?: [number, number, number, number] } {
  if (!site.terrain) return { altitude_m: site.altitude_m };
  const m = MOUNDS[padSize(l)]; return { altitude_m: site.altitude_m + m.high, terrain: site.terrain, mound: [m.x, m.z, m.spread, m.high] };
}
