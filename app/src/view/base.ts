// The launch place laid out at a real site: what is marked on the land (roads, cleared ground, soot, mown turf,
// ponds) and what stands on it (masts, water tower, tank yards, sheds, fence). Designed here, after how real launch
// places look from above; none is copied. All in metres from the pad, x east and z south.
import * as THREE from 'three';
import { dice } from '../field.ts';
import { MOUNDS, type Size } from '../ground.ts';
import { Heap, painted } from './scenery.ts';
import type { Terra } from './terra.ts';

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

/** Where the mown ground of the island ends. */
export const RING_M = 228;

export function marks(terra: Terra): Mark[] {
  if (terra.place !== 0) return [];
  // The apron, the run-outs and the foot of the ramp go by the size of the mound.
  const m = terra.heights?.mound ?? MOUNDS.big, k = Math.max(0.3, (m.x + m.spread) / 83), foot: Point = [-0.7 * m.x, m.z + m.high * 6];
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
    ...[pool(62, 250, 30, 19), pool(-162, 66, 21, 27)].flatMap((area): Mark[] => [{ kind: 'road', line: [...area, area[0]!], wide: 6, strength: 0.6 }, { kind: 'water', area }]),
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
export function kit(terra: Terra, size: Size, length: number, low: number): THREE.Group {
  const out = new THREE.Group(); if (terra.place !== 0) return out;
  const rnd = dice(61), big = size === 'big', small = size === 'small';
  /** One cluster of things, built round its own middle so that fine parts drop out by their own distance. */
  const at = (x: number, z: number, build: (h: Heap) => void, whole = false) => {
    // Where all of a cluster is slender there is nothing to leave out.
    const h = new Heap(); h.whole = whole; build(h);
    const o = h.mesh(painted, false); o.position.set(x, low + terra.at(x, z), z); out.add(o);
  };
  const corner: Point = big ? [90, 84] : size === 'mid' ? [44, 44] : [19, 19];
  // Masts that take the lightning, at the four corners; a small pad has two poles with lamps.
  if (!small) { const high = Math.min(110, Math.max(36, length * 1.55)); for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) at(sx * corner[0], sz * corner[1], h => mast(h, 0, 0, high), true); }
  const lamps: Point[] = small ? [[19, -19], [-19, -19]] : [[150, 130], [-150, 130], [-180, 10], [160, -20], [330, -185], [395, -280], [560, 215]];
  for (const [x, z] of lamps) at(x, z, h => { const tall = small ? 9 : 16; h.pole(0.3, tall, 0, 0, 0, GREY); h.box(2.4, 0.5, 0.9, 0, tall, 0, STEEL); for (const d of [-0.8, 0, 0.8]) h.box(0.5, 0.35, 0.1, d, tall, -0.5, WHITE); }, true);
  if (small) {
    // A trailer and a tent: what a small launch brings with it.
    at(-40, 24, h => { house(h, 0, 0, 6, 2.4, 2.4, 0.4, CREAM); h.box(5, 0.3, 2.2, 0, 0.3, 0, STEEL); h.pole(0.06, 6, 3.6, 0, 1, GREY); });
    at(-33, 40, h => { for (const s of [-1, 1]) { const g = new THREE.BoxGeometry(5, 0.12, 2.4).rotateX(s * 0.62).translate(0, 1.75, s * 0.95); h.add(g, CANVAS, true); } for (const x of [-2.4, 2.4]) for (const z of [-1.8, 1.8]) h.pole(0.05, 1.1, x, 0, z, STEEL); h.box(1.6, 0.8, 0.8, 0.5, 0.4, 0, GREY); });
  } else {
    at(-152, -42, h => { const tall = big ? 46 : 28; ball(h, 0, 0, big ? 6.5 : 4.5, tall, 6); h.ladder(0, 0, big ? 6.4 : 4.6, tall); }, true);
    if (big) at(130, -140, h => { bank(h, 0, 0, 26, 2.6, 0); ball(h, -5, -4, 9, 12.5, 8); h.pipe(0.3, [-5, 3.5, -4], [-22, 3.5, -4], WHITE); house(h, 14, 12, 7, 3, 5, 0, CREAM); }, true);
    at(-130, -130, h => {
      bank(h, 0, 0, 24, 2.4, 0);
      for (const z of big ? [-9, 0, 9] : [0]) {
        h.add(new THREE.CylinderGeometry(2.4, 2.4, 17, 14).rotateZ(Math.PI / 2).translate(0, 3.6, z), WHITE, true);
        for (const s of [-1, 1]) { h.add(new THREE.SphereGeometry(2.4, 10, 6).scale(0.5, 1, 1).translate(s * 8.5, 3.6, z), WHITE, true); h.box(1, 1.6, 4, s * 5.5, 0.8, z, CONCRETE); }
        h.pipe(0.18, [9.6, 2.4, z], [13, 1.2, z], GREY, 5);
      }
      h.pipe(0.3, [13, 1.2, -9], [13, 1.2, 9], RED);
    });
    // Pipes on trestles, from the yards to the mound.
    for (const [from, to] of (big ? [[[104, -114], [84, -62]], [[-106, -108], [-84, -62]]] : [[[-106, -108], [-42, -30]]]) as [Point, Point][]) {
      const mx = (from[0] + to[0]) / 2, mz = (from[1] + to[1]) / 2;
      at(mx, mz, h => {
        const a: Point = [from[0] - mx, from[1] - mz], b: Point = [to[0] - mx, to[1] - mz], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / 7), side: Point = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, z = a[1] + (b[1] - a[1]) * i / n; for (const s of [-1.1, 1.1]) h.box(0.25, 2.2, 0.25, x + side[0] * s, 1.1, z + side[1] * s, STEEL); h.box(2.6, 0.2, 0.3, x, 2.2, z, STEEL, Math.atan2(-side[1], side[0])); }
        for (const [s, r, c] of [[-0.7, 0.32, WHITE], [0.1, 0.24, WHITE], [0.75, 0.16, RED]] as const) h.pipe(r, [a[0] + side[0] * s, 2.55, a[1] + side[1] * s], [b[0] + side[0] * s, 2.55, b[1] + side[1] * s], c, 6);
      }, true);
    }
    // The service compound: houses, a long store, a few tanks and containers, dishes.
    at(345, -232, h => {
      house(h, -30, -22, 26, 5, 12, 0); house(h, 16, -24, 18, 4, 10, 0, CREAM); house(h, -36, 14, 12, 3.4, 18, 0, CREAM); house(h, 26, 16, 34, 8, 16, 0);
      for (let i = 0; i < 5; i++) h.box(6, 2.6, 2.4, -12 + rnd() * 3, 1.3, 2 + i * 4.5, i % 2 ? RED : GREY, rnd() * 0.1);
      for (const x of [-48, -42]) { h.pole(0.2, 2.5, x, 0, -36, GREY); h.add(new THREE.SphereGeometry(3, 12, 4, 0, 6.283, 0, 0.75).rotateX(Math.PI * 0.75).translate(x, 5, -36), WHITE, true); }
    });
    // The control post, low behind its bank.
    at(-175, 122, h => { house(h, 0, 0, 16, 3.6, 9, 0.6, CONCRETE); const g = new THREE.BoxGeometry(24, 2.6, 7), p = g.attributes.position!; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setZ(i, p.getZ(i) * 0.25); g.computeVertexNormals(); h.add(g.translate(0, 1.3, 0).rotateY(0.6).translate(6, 0, -9), EARTH); });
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
