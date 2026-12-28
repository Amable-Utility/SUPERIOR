// The launch place laid out at a real site: what is marked on the land (roads, cleared ground, soot, mown turf,
// ponds) and what stands on it (masts, water tower, tank yards, sheds, fence). Designed here, after how real launch
// places look from above; none is copied. All in metres from the pad, x east and z south.
import * as THREE from 'three';
import { dice } from '../spots.ts';
import { MOUNDS, type Size } from '../ground.ts';
import { Heap, painted } from './scenery.ts';
import type { Terra } from './terra.ts';
import { GROUND } from './outline.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { still } from './shade.ts';

type Point = [number, number];
/** Roads of crushed stone, tracks and bare earth, soot, and mown turf or water. */
export type Kind = 'road' | 'dirt' | 'soot' | 'mown' | 'water';
export type Mark = { kind: Kind; /** 0 to 1. */ strength?: number } & ({ line: Point[]; wide: number } | { area: Point[] });
type Colour = [number, number, number];
const WHITE: Colour = [0.62, 0.61, 0.58], GREY: Colour = [0.24, 0.26, 0.27], STEEL: Colour = [0.13, 0.14, 0.15], DARK: Colour = [0.03, 0.033, 0.038], RED: Colour = [0.4, 0.04, 0.02], EARTH: Colour = [0.13, 0.09, 0.045], TURF: Colour = [0.045, 0.07, 0.022], CONCRETE: Colour = [0.3, 0.28, 0.25], CREAM: Colour = [0.46, 0.42, 0.33], CANVAS: Colour = [0.2, 0.22, 0.14];

const oval = (x: number, z: number, a: number, b: number, n = 20): Point[] => Array.from({ length: n }, (_, i) => [x + a * Math.cos(i / n * 6.283), z + b * Math.sin(i / n * 6.283)]);
/** A pond's edge: never a true oval. */
const pool = (x: number, z: number, a: number, b: number): Point[] => oval(x, z, a, b, 28).map(([px, pz], i) => { const k = 1 + 0.16 * Math.sin(i * 0.9 + x) + 0.1 * Math.sin(i * 2.3 + z); return [x + (px - x) * k, z + (pz - z) * k]; });
const box4 = (x: number, z: number, a: number, b: number): Point[] => [[x - a, z - b], [x + a, z - b], [x + a, z + b], [x - a, z + b]];

/** A line that stops where the land gets steep or wet. */
function until(terra: Terra, pts: Point[]): Point[] {
  const out: Point[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]!, [bx, bz] = pts[i]!, n = Math.ceil(Math.hypot(bx - ax, bz - az) / 40);
    for (let k = 1; k <= n; k++) {
      // Not quite straight: a track made by driving.
      const t = k / n, wander = Math.sin((i * 7 + t * 5) * 1.3) * 14 * Math.sin(t * Math.PI), len = Math.hypot(bx - ax, bz - az), x = ax + (bx - ax) * t - (bz - az) / len * wander, z = az + (bz - az) * t + (bx - ax) / len * wander;
      if (Math.abs(terra.at(x + 20, z) - terra.at(x - 20, z)) + Math.abs(terra.at(x, z + 20) - terra.at(x, z - 20)) > 8 || terra.look(x, z).shore > -35) return out;
      out.push([x, z]);
    }
  }
  return out;
}

/** How far inland of the shore a line keeps, along the west coast. */
const inland = (terra: Terra, z: number, back: number) => { let x = -250; while (x > -2000 && terra.look(x, z).shore < -15) x -= 10; return x + back; };

/** The way the rails run from the pad in the red valley: the flattest way out, towards the highest wall behind. */
export function railway(terra: Terra): { x: number; z: number; long: number } {
  let best = { x: 1, z: 0, long: 1500 }, most = -Infinity;
  for (let i = 0; i < 36; i++) {
    const x = Math.cos(i / 36 * 6.283), z = Math.sin(i / 36 * 6.283);
    let rough = 0;
    for (let d = 300; d <= 1600; d += 100) rough = Math.max(rough, Math.abs(terra.at(x * d, z * d) - terra.at(x * 300, z * 300)));
    const wall = Math.min(160, terra.at(x * 2300, z * 2300)) + Math.min(160, terra.at(x * 3200, z * 3200)), score = wall * 0.5 - rough * 8;
    if (score > most) { most = score; best = { x, z, long: 1500 }; }
  }
  return best;
}

/** The dry lake: a graded square, tyre tracks fanning out from it, one long straight track. Spare and for a while. */
function playa(terra: Terra): Mark[] {
  const rnd = dice(41), dirt = (wide: number, line: Point[], strength = 1): Mark => ({ kind: 'dirt', line, wide, strength });
  const fan = Array.from({ length: 34 }, (): Mark => {
    let a = rnd() * 6.283, x = Math.cos(a) * (60 + rnd() * 80), z = Math.sin(a) * (40 + rnd() * 60);
    const line: Point[] = [[x, z]], bend = (rnd() - 0.5) * 0.35, long = 4 + Math.floor(rnd() * 14);
    for (let i = 0; i < long; i++) { a += bend * (0.4 + rnd()); x += Math.cos(a) * 130; z += Math.sin(a) * 130; line.push([x, z]); }
    return dirt(1.6 + rnd() * 2, line, 0.25 + rnd() * 0.45);
  });
  return [
    { kind: 'road', area: box4(-20, 0, 150, 100), strength: 0.8 },
    { kind: 'soot', area: oval(0, 0, 48, 44), strength: 0.45 }, { kind: 'soot', area: [[-10, -40], [10, -40], [34, -130], [-34, -130]], strength: 0.4 },
    ...fan,
    dirt(10, [[95, -2600], [92, -900], [96, 0], [93, 900], [98, 2900]], 0.85),
    { kind: 'road', line: [[-170, 10], [-420, 24], [-900, -60], [-1700, -40], [-2900, -220]], wide: 8, strength: 0.7 },
    dirt(3, [[-170, 10], [-220, 5]]), dirt(4, until(terra, [[130, 60], [700, 340], [1500, 420], [2400, 900]]), 0.6),
  ];
}

/** The red valley: spoil and soot at the trench, rails on a bank to a hall, and many faint tracks. */
function valley(terra: Terra, m: (typeof MOUNDS)['big'], k: number): Mark[] {
  const rnd = dice(43), dirt = (wide: number, line: Point[], strength = 1): Mark => ({ kind: 'dirt', line, wide, strength }), way = railway(terra);
  const along = (d: number, side = 0): Point => [way.x * d - way.z * side, way.z * d + way.x * side];
  const tracks = Array.from({ length: 60 }, (): Mark => {
    // Crossing at shallow angles, mostly along the valley, fading with distance.
    const a = Math.atan2(way.z, way.x) + (rnd() - 0.5) * 0.9, off = (rnd() - 0.5) * 1800, from = (rnd() - 0.6) * 4200, long = 400 + rnd() * 2200;
    const line: Point[] = Array.from({ length: 8 }, (_, i) => { const d = from + long * i / 7, bend = Math.sin(i * 0.8 + off) * 30; return [Math.cos(a) * d - Math.sin(a) * (off + bend), Math.sin(a) * d + Math.cos(a) * (off + bend)]; });
    return dirt(2 + rnd() * 3, line, 0.2 + rnd() * 0.45 * (1 - Math.min(1, Math.abs(off) / 1100)));
  });
  return [
    ...tracks,
    { kind: 'road', area: oval(0, 0, 112 * k, 104 * k, 26), strength: 0.7 },
    ...[-1, 1].map((s): Mark => ({ kind: 'road', area: [[-18 * k, 60 * k * s], [18 * k, 60 * k * s], [55 * k, 210 * k * s], [-55 * k, 210 * k * s]], strength: 0.55 })),
    { kind: 'soot', area: [[-12 * k, -70 * k], [12 * k, -70 * k], [34 * k, -170 * k], [-34 * k, -170 * k]], strength: 0.8 }, { kind: 'soot', area: [[-12 * k, 70 * k], [12 * k, 70 * k], [28 * k, 140 * k], [-28 * k, 140 * k]], strength: 0.55 },
    { kind: 'road', line: [along(m.x), along(way.long)], wide: 17, strength: 0.6 },
    ...[-2.2, 2.2].map((side): Mark => ({ kind: 'soot', line: [along(m.x, side), along(way.long, side)], wide: 0.8, strength: 0.75 })),
    { kind: 'road', area: [along(way.long - 30, -60), along(way.long + 90, -60), along(way.long + 90, 60), along(way.long - 30, 60)], strength: 0.8 },
    { kind: 'road', area: box4(-140, 120, 36, 36), strength: 0.7 }, { kind: 'road', area: box4(262, -182, 58, 44), strength: 0.75 },
    { kind: 'road', line: [[-108, 92], [-70, 60]], wide: 6, strength: 0.8 }, { kind: 'road', line: [[90, -60], [205, -150]], wide: 7, strength: 0.8 },
    dirt(8, until(terra, [[320, -182], [900, -240], [1700, -600], [3000, -700]])), dirt(5, until(terra, [[-176, 120], [-700, 300], [-1500, 260], [-2800, 700]]), 0.8),
  ];
}

/** Where the mown ground of the island ends. */
export const RING_M = 228;

export function marks(terra: Terra): Mark[] {
  // The apron, the run-outs and the foot of the ramp go by the size of the mound.
  const m = terra.heights?.mound ?? MOUNDS.big, k = Math.max(0.3, (m.x + m.spread) / 83), foot: Point = [-0.7 * m.x, m.z + m.high * 6];
  if (terra.place === 1) return playa(terra);
  if (terra.place === 2) return valley(terra, m, k);
  const road = (wide: number, ...line: Point[]): Mark => ({ kind: 'road', line, wide }), dirt = (wide: number, line: Point[], strength = 1): Mark => ({ kind: 'dirt', line, wide, strength });
  const ring: Point[] = Array.from({ length: 41 }, (_, i) => { const a = i / 40 * 6.283, r = 210 + 9 * Math.sin(a * 3 + 1) + 5 * Math.sin(a * 7); return [Math.cos(a) * r, Math.sin(a) * r]; });
  const rows = [-600, -450, -300, -150, 0, 150, 300, 450, 600], fence: Point[] = rows.map(z => [Math.max(inland(terra, z, 95), -470), z]);
  const dune: Point[] = [-1500, -1100, -800, -500, -250, 0, 250, 500, 800, 1100, 1500].map(z => [inland(terra, z, 55), z]);
  const list: Mark[] = [
    { kind: 'mown', area: ring },
    // Pale crushed coral round about the mound, and the trench's run-out at both ends.
    { kind: 'road', area: oval(0, 0, 112 * k, 104 * k, 26), strength: 0.75 },
    ...[-1, 1].flatMap((s): Mark[] => m === MOUNDS.big ? [{ kind: 'road', area: [[-15, 70 * s], [15, 70 * s], [21, (s < 0 ? 178 : 150) * s], [-21, (s < 0 ? 178 : 150) * s]], strength: 0.6 }] : []),
    { kind: 'soot', area: [[-12 * k, -70 * k], [12 * k, -70 * k], [30 * k, -165 * k], [-30 * k, -165 * k]], strength: 0.85 }, { kind: 'soot', area: [[-12 * k, 70 * k], [12 * k, 70 * k], [26 * k, 140 * k], [-26 * k, 140 * k]], strength: 0.6 },
    road(7, ...ring),
    // The haul road to the hall, from the foot of the ramp.
    road(m === MOUNDS.big ? 14 : 6, [foot[0], foot[1] - 6], [-45, 142], [5, 168], [110, 190], [330, 232], [500, 262], [600, 262]),
    road(7, [110, 190], [190, 100]), road(6, [-210, 0], [-330, 8], [inland(terra, 0, 55), 0]),
    // To the tank yards and across to the compound.
    road(6, [130, -140], [150, -150]), road(6, [-130, -130], [-152, -148]), road(6, [178, -112], [300, -215], [345, -230]), road(6, [-152, -42], [-206, -40]), road(6, [-112, 62], [-175, 118]),
    dirt(9, dune), dirt(3, fence.map(([x, z]) => [x + 8, z])),
    // Tracks into the woods and out over the plain.
    dirt(5, until(terra, [[210, -40], [600, -90], [900, -420], [1900, -700], [2900, -1100]])),
    dirt(5, until(terra, [[60, -205], [120, -620], [-40, -1300], [200, -2100], [150, -3000]])),
    dirt(5, until(terra, [[0, 210], [-90, 600], [60, 1100], [-120, 2000], [40, 2900]])),
    dirt(4, until(terra, [[345, -230], [520, -520], [430, -980], [760, -1500]]), 0.8),
    dirt(4, until(terra, [[500, 262], [620, 640], [1000, 900], [1150, 1500], [1700, 1900]]), 0.8),
    // Ground scraped bare where things are stood and parked.
    { kind: 'road', area: box4(345, -232, 62, 46), strength: 0.7 }, { kind: 'road', area: box4(590, 262, 34, 46), strength: 0.8 },
    ...[[130, -140], [-130, -130]].flatMap(([x, z]): Mark[] => [{ kind: 'road', area: box4(x!, z!, 24, 24), strength: 0.8 }]),
    ...[pool(62, 250, 30, 19), pool(-162, 66, 21, 27)].flatMap((area): Mark[] => [{ kind: 'dirt', line: [...area, area[0]!], wide: 4, strength: 0.4 }, { kind: 'water', area }]),
    // Drains in the turf.
    ...([[[24, 110], [50, 232]], [[-110, 45], [-144, 62]], [[-105, -10], [-205, -20]], [[105, -10], [206, -24]]] as Point[][]).map((line): Mark => ({ kind: 'soot', line, wide: 2.2, strength: 0.45 })),
  ];
  return list;
}

/** Two pictures of the marks: the near one fine, over 640 m, the far one over 6,400 m. */
export const NEAR_M = 640, FAR_M = 6400;
export function paint(list: Mark[], span: number, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4), c = new OffscreenCanvas(size, size), g = c.getContext('2d', { willReadFrequently: true })!, k = size / span;
  const channels: Kind[][] = [['road'], ['dirt'], ['soot'], ['mown', 'water']];
  channels.forEach((kinds, channel) => {
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, size, size); g.setTransform(k, 0, 0, k, size / 2, size / 2);
    g.lineCap = g.lineJoin = 'round';
    for (const kind of kinds) for (const m of list) {
      if (m.kind !== kind) continue;
      const v = Math.round((m.strength ?? 1) * (kind === 'mown' ? 128 : 255)), ink = `rgb(${v} ${v} ${v})`, pts = 'line' in m ? m.line : m.area;
      g.beginPath(); pts.forEach(([x, z], i) => i ? g.lineTo(x, z) : g.moveTo(x, z));
      // No thinner than a dot of the picture and a half, or a far track would break up.
      if ('line' in m) { g.strokeStyle = ink; g.lineWidth = Math.max(m.wide, 1.4 / k); g.stroke(); } else { g.closePath(); g.fillStyle = ink; g.fill(); }
    }
    const d = g.getImageData(0, 0, size, size).data;
    for (let i = 0; i < size * size; i++) out[i * 4 + channel] = d[i * 4]!;
  });
  return out;
}

/** A tapering lattice mast in bands of red and white, with a rod on top. */
function mast(h: Heap, x: number, z: number, high: number, foot = high * 0.065) {
  const n = Math.round(high / 7), at = (i: number) => foot + (0.9 - foot) * i / n, leg = 0.2 + high * 0.0025;
  for (let i = 0; i < n; i++) {
    const a = at(i) / 2, b = at(i + 1) / 2, y = high * i / n, up = high * (i + 1) / n, colour = Math.floor(i * 6 / n) % 2 ? WHITE : RED;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) h.pipe(leg * (1 - 0.5 * i / n), [x + sx * a, y, z + sz * a], [x + sx * b, up, z + sz * b], colour, 3);
    const s = i % 2 ? 1 : -1;
    for (const t of [-1, 1]) { h.pipe(leg * 0.4, [x - a * s, y, z + a * t], [x + b * s, up, z + b * t], colour, 3); h.pipe(leg * 0.4, [x + a * t, y, z - a * s], [x + b * t, up, z + b * s], colour, 3); }
  }
  h.pipe(0.16, [x, high, z], [x, high * 1.09, z], STEEL, 3);
}

/** A tank of water or cold gas: a ball on legs, braced. */
function ball(h: Heap, x: number, z: number, r: number, centre: number, legs: number, colour: Colour = WHITE) {
  h.add(new THREE.SphereGeometry(r, 16, 10).translate(x, centre, z), colour, true);
  for (let i = 0; i < legs; i++) {
    const a = i / legs * 6.283, b = (i + 1) / legs * 6.283, out = r * 0.95, p = (t: number, y: number): [number, number, number] => [x + Math.cos(t) * out, y, z + Math.sin(t) * out];
    h.pipe(r * 0.06, p(a, 0), p(a, centre), WHITE, 5); h.pipe(r * 0.022, p(a, 0), p(b, centre * 0.55), GREY, 3); h.pipe(r * 0.022, p(b, 0), p(a, centre * 0.55), GREY, 3);
  }
  h.pipe(r * 0.08, [x, 0, z], [x, centre - r, z], GREY, 6);
}

/** A low bank of earth all round a square, open towards `open` (a quarter turn count), turfed on top. */
function bank(h: Heap, x: number, z: number, half: number, high: number, open: number) {
  for (let side = 0; side < 4; side++) {
    const spans: Point[] = side === open ? [[-half, -5], [5, half]] : [[-half, half]];
    for (const [from, to] of spans) {
      const g = new THREE.BoxGeometry(to - from, high, 7), p = g.attributes.position!;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setZ(i, p.getZ(i) * 0.25);
      g.computeVertexNormals(); g.translate((from + to) / 2, high / 2, half).rotateY(side * Math.PI / 2).translate(x, 0, z);
      h.add(g, side % 2 ? TURF : EARTH);
    }
  }
}

/** A low house with a flat roof: a door, a band of windows, a box on the roof. */
function house(h: Heap, x: number, z: number, w: number, high: number, deep: number, turn: number, wall: Colour = WHITE) {
  const put = (a: number, b: number, c: number, dx: number, y: number, dz: number, col: Colour) => h.add(new THREE.BoxGeometry(a, b, c).translate(dx, y, dz).rotateY(turn).translate(x, 0, z), col);
  put(w, high, deep, 0, high / 2, 0, wall); put(w + 0.5, 0.35, deep + 0.5, 0, high + 0.17, 0, GREY);
  for (const s of [-1, 1]) put(w * 0.8, high * 0.2, 0.12, 0, high * 0.62, s * deep / 2, DARK);
  put(1.3, 2.3, 0.2, -w * 0.3, 1.15, deep / 2 + 0.02, STEEL); put(w * 0.16, 0.9, deep * 0.3, w * 0.22, high + 0.8, 0, CREAM);
}

/** What stands on the land there, for a rocket of this size and length, m. `low` is the height of the yard. */
/** The tall things near the mound also throw real shadows, onto its top and sides: all of them in one shape that only
 * the sun sees, so that it costs one draw. The rest is only in the ground's shadow picture. */
export function casting(kit: THREE.Group): THREE.Group {
  const shapes: THREE.BufferGeometry[] = [];
  for (const o of kit.children) {
    if (Math.max(Math.abs(o.position.x), Math.abs(o.position.z)) >= 170) continue;
    const mine: THREE.BufferGeometry[] = []; o.traverse(m => { if (m instanceof THREE.Mesh) mine.push(m.geometry); });
    if (!mine.some(g => { g.computeBoundingBox(); return g.boundingBox!.max.y > 30; })) continue;
    o.userData.real = true; shapes.push(...mine.map(g => g.clone().translate(o.position.x, o.position.y, o.position.z)));
  }
  if (shapes.length) { const m = new THREE.Mesh(mergeGeometries(shapes), painted); m.castShadow = true; m.layers.set(GROUND); kit.add(m); }
  return kit;
}
export function kit(terra: Terra, size: Size, length: number, low: number): THREE.Group {
  const out = new THREE.Group();
  const rnd = dice(61), big = size === 'big', small = size === 'small';
  /** One cluster of things, built round its own middle so that fine parts drop out by their own distance. */
  const at = (x: number, z: number, build: (h: Heap) => void, whole = false) => {
    // Where all of a cluster is slender there is nothing to leave out.
    const h = new Heap(); h.whole = whole; build(h);
    const o = h.mesh(painted, false); o.position.set(x, low + terra.at(x, z), z); out.add(o);
    still(o);
  };
  const corner: Point = big ? [90, 84] : size === 'mid' ? [44, 44] : [19, 19];
  /** A light mast, a house behind its bank, pipes on trestles and a row of lying tanks: the same kit everywhere. */
  const lamp = (x: number, z: number, tall: number) => at(x, z, h => { h.pole(0.3, tall, 0, 0, 0, GREY); h.box(2.4, 0.5, 0.9, 0, tall, 0, STEEL); for (const d of [-0.8, 0, 0.8]) h.box(0.5, 0.35, 0.1, d, tall, -0.5, WHITE); }, true);
  const post = (x: number, z: number) => at(x, z, h => { house(h, 0, 0, 16, 3.6, 9, 0.6, CONCRETE); const g = new THREE.BoxGeometry(24, 2.6, 7), p = g.attributes.position!; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setZ(i, p.getZ(i) * 0.25); g.computeVertexNormals(); h.add(g.translate(0, 1.3, 0).rotateY(0.6).translate(6, 0, -9), EARTH); });
  const lying = (x: number, z: number, rows: number[], walls: boolean) => at(x, z, h => {
    if (walls) bank(h, 0, 0, 24, 2.4, 0);
    for (const z of rows) {
      h.add(new THREE.CylinderGeometry(2.4, 2.4, 17, 14).rotateZ(Math.PI / 2).translate(0, 3.6, z), WHITE, true);
      for (const s of [-1, 1]) { h.add(new THREE.SphereGeometry(2.4, 10, 6).scale(0.5, 1, 1).translate(s * 8.5, 3.6, z), WHITE, true); h.box(1, 1.6, 4, s * 5.5, 0.8, z, CONCRETE); }
      h.pipe(0.18, [9.6, 2.4, z], [13, 1.2, z], GREY, 5);
    }
    h.pipe(0.3, [13, 1.2, -9], [13, 1.2, 9], RED);
  });
  const rack = (from: Point, to: Point) => {
    const mx = (from[0] + to[0]) / 2, mz = (from[1] + to[1]) / 2;
    at(mx, mz, h => {
      const a: Point = [from[0] - mx, from[1] - mz], b: Point = [to[0] - mx, to[1] - mz], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / 7), side: Point = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, z = a[1] + (b[1] - a[1]) * i / n; for (const s of [-1.1, 1.1]) h.box(0.25, 2.2, 0.25, x + side[0] * s, 1.1, z + side[1] * s, STEEL); h.box(2.6, 0.2, 0.3, x, 2.2, z, STEEL, Math.atan2(-side[1], side[0])); }
      for (const [s, r, c] of [[-0.7, 0.32, WHITE], [0.1, 0.24, WHITE], [0.75, 0.16, RED]] as const) h.pipe(r, [a[0] + side[0] * s, 2.55, a[1] + side[1] * s], [b[0] + side[0] * s, 2.55, b[1] + side[1] * s], c, 6);
    }, true);
  };
  if (terra.place === 1) {
    // The dry lake: little, light, and far apart. Guyed masts, a row of containers, trailers, a water truck.
    const guyed = (x: number, z: number, tall: number) => at(x, z, h => { h.pipe(0.3, [0, 0, 0], [0, tall, 0], GREY, 5); for (let i = 0; i < 3; i++) { const a = i * 2.094; for (const up of [0.55, 0.95]) h.pipe(0.05, [Math.cos(a) * tall * 0.5, 0, Math.sin(a) * tall * 0.5], [0, tall * up, 0], STEEL, 3); } h.box(0.8, 0.8, 0.8, 0, tall, 0, RED); }, true);
    if (!small) { const tall = Math.min(70, Math.max(24, length * 1.3)); guyed(corner[0], -corner[1], tall); guyed(-corner[0], corner[1], tall); }
    for (const [x, z] of small ? [[19, -19], [-19, -19]] : [[120, 80], [-120, -80]]) lamp(x!, z!, small ? 9 : 14);
    at(105, -62, h => { for (let i = 0; i < (small ? 2 : 6); i++) h.box(12, 2.6, 2.5, rnd() * 2, 1.3 + (i > 4 ? 2.6 : 0), i * 4.2 - 10, i % 3 === 0 ? RED : i % 3 === 1 ? WHITE : GREY, rnd() * 0.05); }, true);
    at(70, 74, h => { for (const [x, z, t] of [[0, 0, 0.3], [11, 4, -0.2], [-9, 7, 1.4]] as const) { house(h, x, z, 6.5, 2.4, 2.5, t, CREAM); h.box(5, 0.3, 2.2, x, 0.3, z, STEEL, t); } }, true);
    // The water truck.
    at(-62, 78, h => { h.add(new THREE.CylinderGeometry(1.25, 1.25, 6, 12).rotateZ(Math.PI / 2).translate(-0.8, 2.3, 0), WHITE, true); h.box(2.2, 2.1, 2.5, 3.6, 2, 0, RED); h.box(9, 0.3, 2.2, 0.4, 0.95, 0, DARK); for (const x of [-3, -1.4, 3.6]) for (const z of [-1.1, 1.1]) h.add(new THREE.CylinderGeometry(0.65, 0.65, 0.45, 10).rotateX(Math.PI / 2).translate(x, 0.65, z), DARK, true); }, true);
    if (!small) lying(-118, 96, [-5, 5], false);
    post(-232, 14);
    // The wind sock, and posts with a rope round the graded ground.
    at(52, -86, h => { h.pole(0.12, 7, 0, 0, 0, GREY); h.add(new THREE.CylinderGeometry(0.2, 0.55, 2.8, 8, 1, true).rotateZ(Math.PI / 2 - 0.25).translate(1.4, 6.6, 0), RED, true); }, true);
    for (const [ax, az, bx] of [[-170, -100, 130], [-170, 100, 130]] as const) at((ax + bx) / 2, az, h => { for (let i = 0; i <= 30; i++) h.box(0.12, 1.1, 0.12, ax + (bx - ax) * i / 30 - (ax + bx) / 2, 0.55, 0, WHITE); h.box(bx - ax, 0.04, 0.04, 0, 1, 0, DARK); }, true);
    return out;
  }
  if (terra.place === 2) {
    const way = railway(terra), turn = Math.atan2(-way.z, way.x), along = (d: number, side = 0): Point => [way.x * d - way.z * side, way.z * d + way.x * side];
    if (!small) { const high = Math.min(110, Math.max(36, length * 1.55)); for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) at(sx * corner[0], sz * corner[1], h => mast(h, 0, 0, high), true); }
    for (const [x, z] of small ? [[19, -19], [-19, -19]] : [[150, 130], [-70, 150], [215, -140], [320, -220]]) lamp(x!, z!, small ? 9 : 16);
    // The rails on their bank, and the hall they come from, its tall door towards the pad.
    if (!small) {
      for (let d = corner[0] + 30; d < way.long - 40; d += 100) { const [x, z] = along(d + 50); at(x, z, h => { for (const side of [-2.2, 2.2]) h.box(100, 0.22, 0.16, -way.z * side, 0.25, way.x * side, STEEL, turn); for (let i = -48; i < 50; i += 4) h.box(0.4, 0.12, 6, way.x * i, 0.1, way.z * i, DARK, turn); }, true); }
      const [x, z] = along(way.long + 30);
      at(x, z, h => {
        const put = (a: number, b: number, c: number, along_: number, y: number, side: number, col: Colour) => h.add(new THREE.BoxGeometry(a, b, c).translate(along_, y, side).rotateY(turn), col);
        put(70, 24, 36, 0, 12, 0, CREAM); put(72, 1.2, 38, 0, 24.6, 0, GREY); put(0.4, 19, 20, -35.2, 9.5, 0, DARK);
        for (const side of [-18.2, 18.2]) { put(66, 3, 0.3, 0, 17, side, DARK); put(66, 1.2, 0.3, 0, 8, side, GREY); }
        put(24, 9, 18, 8, 4.5, 28, CREAM); put(26, 0.6, 20, 8, 9.3, 28, GREY);
      }, true);
    }
    if (!small) { lying(-140, 120, big ? [-9, 0, 9] : [0], true); rack([-108, 92], big ? [-84, 62] : [-42, 30]); }
    post(-205, -40);
    at(262, -182, h => {
      house(h, -28, -18, 24, 5, 12, 0, CREAM); house(h, 14, -20, 18, 4, 10, 0, CREAM); house(h, -30, 16, 12, 3.4, 18, 0, WHITE); house(h, 26, 14, 30, 7, 14, 0, CREAM);
      for (let i = 0; i < 4; i++) h.box(6, 2.6, 2.4, -8 + rnd() * 3, 1.3, 2 + i * 4.5, i % 2 ? RED : GREY, rnd() * 0.1);
      // A row of trees planted against the wind.
      for (let i = 0; i < 26; i++) { const x = -58 + i * 4.6, r = 1.1 + rnd() * 0.5; h.pole(0.18, 2.2, x, 0, -48, EARTH); h.add(new THREE.IcosahedronGeometry(r, 0).scale(1, 2, 1).translate(x, 2.2 + r, -48 + rnd()), TURF, true); }
    }, true);
    return out;
  }
  // Masts that take the lightning, at the four corners; a small pad has two poles with lamps.
  if (!small) { const high = Math.min(110, Math.max(36, length * 1.55)); for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) at(sx * corner[0], sz * corner[1], h => mast(h, 0, 0, high), true); }
  const lamps: Point[] = small ? [[19, -19], [-19, -19]] : [[150, 130], [-150, 130], [-180, 10], [160, -20], [330, -185], [395, -280], [560, 215]];
  for (const [x, z] of lamps) lamp(x, z, small ? 9 : 16);
  if (small) {
    // A trailer and a tent: what a small launch brings with it.
    at(-40, 24, h => { house(h, 0, 0, 6, 2.4, 2.4, 0.4, CREAM); h.box(5, 0.3, 2.2, 0, 0.3, 0, STEEL); h.pole(0.06, 6, 3.6, 0, 1, GREY); });
    at(-33, 40, h => { for (const s of [-1, 1]) { const g = new THREE.BoxGeometry(5, 0.12, 2.4).rotateX(s * 0.62).translate(0, 1.75, s * 0.95); h.add(g, CANVAS, true); } for (const x of [-2.4, 2.4]) for (const z of [-1.8, 1.8]) h.pole(0.05, 1.1, x, 0, z, STEEL); h.box(1.6, 0.8, 0.8, 0.5, 0.4, 0, GREY); });
  } else {
    at(-152, -42, h => { const tall = big ? 46 : 28; ball(h, 0, 0, big ? 6.5 : 4.5, tall, 6); h.ladder(0, 0, big ? 6.4 : 4.6, tall); }, true);
    if (big) at(130, -140, h => { bank(h, 0, 0, 26, 2.6, 0); ball(h, -5, -4, 9, 12.5, 8); h.pipe(0.3, [-5, 3.5, -4], [-22, 3.5, -4], WHITE); house(h, 14, 12, 7, 3, 5, 0, CREAM); }, true);
    lying(-130, -130, big ? [-9, 0, 9] : [0], true);
    // Pipes on trestles, from the yards to the mound.
    for (const [from, to] of (big ? [[[104, -114], [84, -62]], [[-106, -108], [-84, -62]]] : [[[-106, -108], [-42, -30]]]) as [Point, Point][]) rack(from, to);
    // The service compound: houses, a long store, a few tanks and containers, dishes.
    at(345, -232, h => {
      house(h, -30, -22, 26, 5, 12, 0); house(h, 16, -24, 18, 4, 10, 0, CREAM); house(h, -36, 14, 12, 3.4, 18, 0, CREAM); house(h, 26, 16, 34, 8, 16, 0);
      for (let i = 0; i < 5; i++) h.box(6, 2.6, 2.4, -12 + rnd() * 3, 1.3, 2 + i * 4.5, i % 2 ? RED : GREY, rnd() * 0.1);
      for (const x of [-48, -42]) { h.pole(0.2, 2.5, x, 0, -36, GREY); h.add(new THREE.SphereGeometry(3, 12, 4, 0, 6.283, 0, 0.75).rotateX(Math.PI * 0.75).translate(x, 5, -36), WHITE, true); }
    });
    // The control post, low behind its bank.
    post(-175, 122);
  }
  // The fence on the side of the sea, in lengths of a hundred and fifty metres.
  if (!small) for (let z = -600; z < 600; z += 150) {
    const a: Point = [Math.max(inland(terra, z, 95), -470), z], b: Point = [Math.max(inland(terra, z + 150, 95), -470), z + 150];
    at((a[0] + b[0]) / 2, z + 75, h => {
      const mx = (a[0] + b[0]) / 2, turn = Math.atan2(-150, b[0] - a[0]), len = Math.hypot(150, b[0] - a[0]);
      for (let i = 0; i <= 25; i++) h.box(0.14, 2.3, 0.14, a[0] + (b[0] - a[0]) * i / 25 - mx, 1.15, -75 + 6 * i, GREY);
      for (const y of [1.2, 2.15]) h.box(len, 0.08, 0.05, 0, y, 0, GREY, turn);
    }, true);
  }
  return out;
}
