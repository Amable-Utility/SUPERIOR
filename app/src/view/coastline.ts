// The shape of the invented cliff coast, for the land, the sea's foam and where things come to rest. x east, z south, m,
// heights from the level ground at the pad. The flight core knows only level ground here, so it is level near the pad.
import { smooth } from './math.ts';

/** How far the sea lies below the ground at the pad, m. */
export const SEA = 35;
/** Waves of the cliff's edge: how far, over what length, where they start. */
const WAVES: [number, number, number][] = [[38, 143, 0.7], [17, 51, 2.1], [8, 19, 0]];
/** Bays and headlands: how far out to sea, around which z, how wide. */
const BUMPS: [number, number, number][] = [[-105, 390, 85], [340, 720, 115], [-90, 1060, 120], [700, 1950, 330], [-160, -340, 200], [450, -1500, 400], [1200, 4500, 700], [-400, 3000, 600], [1900, 9000, 1400]];
/** Rock stacks and islands: x, z, radius, height above the sea. */
export const STACKS: [number, number, number, number][] = [[308, -30, 17, 34], [352, 45, 7, 11], [285, 205, 9, 14], [372, 300, 27, 52], [225, 425, 6, 8], [560, 540, 15, 30], [830, 900, 34, 72], [640, -420, 30, 50], [1150, 1350, 22, 40], [1500, 2700, 90, 150], [3400, 1500, 160, 110], [2600, 6200, 260, 210]];

/** Where the cliffs stand: the sea is east of this. */
export const coastAt = (z: number) => 208 + WAVES.reduce((a, [k, l, at]) => a + k * Math.sin(z / l + at), 0) + BUMPS.reduce((a, [k, at, w]) => a + k * Math.exp(-(((z - at) / w) ** 2)), 0);
const f = (x: number) => x.toFixed(2);
/** The same edge and stacks for the graphics card: the distance out to sea from the nearest land or rock. */
export const coastGlsl = /* glsl */`
float inland_(vec2 p) {
  float c = 208.0 ${WAVES.map(([k, l, at]) => `+ ${f(k)} * sin(p.y / ${f(l)} + ${f(at)})`).join(' ')} ${BUMPS.map(([k, at, w]) => `+ ${f(k)} * exp(-pow((p.y - ${f(at)}) / ${f(w)}, 2.0))`).join(' ')};
  return p.x - c;
}
float offshore_(vec2 p) {
  float s = inland_(p);
  ${STACKS.map(([x, z, r]) => `s = min(s, length(p - vec2(${f(x)}, ${f(z)})) - ${f(r)});`).join('\n  ')}
  return s;
}
`;

/** Where the woods stand and where the meadows lie open: above about 0.2 is wood. Used for the trees and painted on the ground beyond them. */
export const woodland = (x: number, z: number) => Math.sin(x / 120 + 1.7 * Math.sin(z / 93)) + Math.sin(z / 104 + 1.3 * Math.sin(x / 137) + 2) + 0.7 * Math.sin((x + z) / 47 + Math.sin((x - z) / 71));
export const woodGlsl = /* glsl */`
float woodland_(vec2 p) { return sin(p.x / 120.0 + 1.7 * sin(p.y / 93.0)) + sin(p.y / 104.0 + 1.3 * sin(p.x / 137.0) + 2.0) + .7 * sin((p.x + p.y) / 47.0 + sin((p.x - p.y) / 71.0)); }
`;

/** Smooth ups and downs between 0 and 1, the same every time. */
function corner(x: number, z: number) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
export function wave(x: number, z: number) {
  const i = Math.floor(x), k = Math.floor(z), u = x - i, w = z - k, a = u * u * (3 - 2 * u), b = w * w * (3 - 2 * w);
  return (corner(i, k) * (1 - a) + corner(i + 1, k) * a) * (1 - b) + (corner(i, k + 1) * (1 - a) + corner(i + 1, k + 1) * a) * b;
}
/** Knolls: x, z, height, radius. The dishes stand on the first, the solar panels on the second. */
export const KNOLLS: [number, number, number, number][] = [[430, 730, 55, 130], [-330, 880, 75, 260], [760, 1950, 130, 300], [-640, 400, 46, 120]];

/** Height of the land above the pad's ground, for places inland of the cliffs' edge. */
export function hill(x: number, z: number) {
  const r = Math.hypot(x, z), ring = smooth(560, 1250, r), inland = 0.3 + 0.7 * smooth(30, 800, coastAt(z) - x);
  let h = 0;
  if (ring > 0) {
    const big = wave(x / 950 + 3.1, z / 950 + 1.7) * 0.7 + wave(x / 390, z / 390) * 0.3, ridge = 1 - Math.abs(wave(x / 260 + 9, z / 260 + 4) * 2 - 1);
    h = ring * inland * ((48 + 330 * smooth(700, 4400, r)) * smooth(0.25, 0.8, big) + 34 * ridge * ridge);
  }
  // Level ground stays level: the knolls end before they reach it.
  for (const [kx, kz, kh, kr] of KNOLLS) h += kh * Math.exp(-(((x - kx) ** 2 + (z - kz) ** 2) / kr / kr) * 1.6) * smooth(500, 640, r);
  return h * (1 - smooth(12_500, 14_800, r));
}
