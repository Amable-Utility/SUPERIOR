// What people built on the cliff coast, and what lives and moves there: raised pad, roads, hangars, tanks, dishes,
// solar panels, a ship and a platform out at sea, a waterfall, birds, mist and vapour. All invented, life size, and
// still except for what the graphics card moves by itself.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { dice } from '../field.ts';
import { SEA, coastAt, wave } from './coastline.ts';
import { foliage } from './coast.ts';
import { padSide, padTop, roadway, yard } from './paving.ts';
import { landAt, type Keep } from './coast.ts';
import { still } from './shade.ts';
import { Coat, dress } from './surface.ts';
import { EARTH_R } from './sky.ts';

/** How large the pad is: for a wide rocket, a middling one, or a small one. */
export type Size = 'big' | 'mid' | 'small';
/** The raised pad: half its top, how far the sides spread, and its height, m. */
export const MOUNDS: Record<Size, { x: number; z: number; spread: number; high: number }> = { big: { x: 70, z: 66, spread: 13, high: 8 }, mid: { x: 30, z: 30, spread: 7, high: 4 }, small: { x: 11, z: 11, spread: 4, high: 3 } };
/** How far out the camp's distances reach, for each size. */
const CAMP: Record<Size, number> = { big: 1, mid: 0.62, small: 0.45 };

type Color = [number, number, number];
const WHITE: Color = [0.6, 0.595, 0.565], CREAM: Color = [0.5, 0.45, 0.35], GREY: Color = [0.27, 0.285, 0.29], STEEL: Color = [0.14, 0.15, 0.16], DARK: Color = [0.035, 0.038, 0.042], GLASS: Color = [0.025, 0.05, 0.072], GRASS: Color = [0.052, 0.088, 0.024], VERGE: Color = [0.27, 0.255, 0.215], RED: Color = [0.42, 0.045, 0.02], ORANGE: Color = [0.55, 0.2, 0.02], YELLOW: Color = [0.6, 0.38, 0.02], CELL: Color = [0.015, 0.03, 0.085], RUST: Color = [0.14, 0.065, 0.028];

/** Further from the pad than this, the fine details are not drawn, m. */
const FINE = 390;
/** Shapes of many colours, drawn in one go. Each colour is a little blotchy, as weather leaves it. */
class Heap {
  private parts: THREE.BufferGeometry[] = []; private thin: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: Color, over = false) {
    const x = g.index ? g.toNonIndexed() : g; x.deleteAttribute('uv');
    // A box's underside is never seen, unless it hangs over something.
    if (g.type === 'BoxGeometry' && !over) for (const name of ['position', 'normal']) { const a = x.attributes[name]!.array as Float32Array, kept = new Float32Array(90); kept.set(a.subarray(0, 54)); kept.set(a.subarray(72), 54); x.setAttribute(name, new THREE.BufferAttribute(kept, 3)); }
    const p = x.attributes.position!, n = p.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const k = 0.84 + 0.3 * wave(p.getX(i) * 0.9 + p.getY(i) * 1.7, p.getZ(i) * 0.9 - p.getY(i)); c.set([color[0] * k, color[1] * k, color[2] * k * 0.98], i * 3); }
    x.setAttribute('color', new THREE.BufferAttribute(c, 3));
    // Rails, rungs and other slender things are left out when seen from far off.
    x.computeBoundingBox(); const size = x.boundingBox!.getSize(new THREE.Vector3()).toArray().sort((a, b) => a - b);
    (size[1]! < 1 ? this.thin : this.parts).push(x);
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: Color, turn = 0) { this.add(new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y, z), color); }
  pole(r: number, h: number, x: number, y: number, z: number, color: Color) { this.add(new THREE.CylinderGeometry(r * 0.7, r, h, 7).translate(x, y + h / 2, z), color); }
  /** A round bar from one point to another. */
  pipe(r: number, a: [number, number, number], b: [number, number, number], color: Color, sides = 7) {
    const from = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(from), g = new THREE.CylinderGeometry(r, r, d.length(), sides, 1, true).translate(0, d.length() / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); this.add(g.translate(from.x, from.y, from.z), color);
  }
  /** Posts with a top and a middle rail along a straight line. */
  railing(a: [number, number], b: [number, number], y: number, color: Color = YELLOW) {
    const dx = b[0] - a[0], dz = b[1] - a[1], long = Math.hypot(dx, dz), n = Math.max(1, Math.round(long / 3)), turn = Math.atan2(-dz, dx);
    for (let i = 0; i <= n; i++) this.box(0.08, 1.1, 0.08, a[0] + dx * i / n, y + 0.55, a[1] + dz * i / n, color);
    for (const h of [0.6, 1.1]) this.box(long, 0.07, 0.07, a[0] + dx / 2, y + h, a[1] + dz / 2, color, turn);
    this.box(long, 0.12, 0.04, a[0] + dx / 2, y + 0.1, a[1] + dz / 2, STEEL, turn);
  }
  /** A ladder up from a point, facing +z, with hoops round it when it is tall. */
  ladder(x: number, y: number, z: number, high: number, turn = 0) {
    const put = (g: THREE.BufferGeometry, c: Color) => this.add(g.rotateY(turn).translate(x, y, z), c);
    for (const s of [-0.25, 0.25]) put(new THREE.BoxGeometry(0.06, high, 0.06).translate(s, high / 2, 0.12), STEEL);
    for (let h = 0.3; h < high; h += high > 16 ? 0.9 : 0.4) put(new THREE.PlaneGeometry(0.5, 0.05).translate(0, h, 0.12), STEEL);
    if (high > 5) for (let h = 2.6; h <= high; h += 3) put(new THREE.TorusGeometry(0.42, 0.025, 3, 5, Math.PI).rotateX(Math.PI / 2).translate(0, h, 0.14), YELLOW);
  }
  mesh(m: THREE.Material, casts = true): THREE.Object3D {
    const of = (l: THREE.BufferGeometry[]) => { const o = new THREE.Mesh(mergeGeometries(l), m); o.castShadow = casts; o.receiveShadow = true; return o; };
    if (!this.thin.length) return of(this.parts);
    const near = new THREE.LOD(); near.addLevel(of(this.thin), 0); near.addLevel(new THREE.Object3D(), FINE); near.name = 'fine';
    const g = new THREE.Group(); g.add(of(this.parts), near); return g;
  }
}
const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.08 }); dress(painted, { look: [Coat.paint, 2.6, 0.9] });
const turfed = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }); dress(turfed, { look: [Coat.grass, 2.2, 1.5], clean: true });
const distant = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }); dress(distant, { clean: true });
const wet = new THREE.MeshStandardMaterial({ color: 0x35322c, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }); dress(wet, { clean: true });
let yard_: THREE.MeshStandardMaterial | null = null;
const concreted = () => { if (!yard_) { yard_ = new THREE.MeshStandardMaterial({ map: yard(), vertexColors: true, roughness: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }); dress(yard_, { clean: true }); } return yard_; };
let road_: THREE.MeshStandardMaterial | null = null, side_: THREE.MeshStandardMaterial | null = null;
const tarmac = () => { if (!road_) { road_ = new THREE.MeshStandardMaterial({ map: roadway(), roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }); dress(road_, { clean: true }); } return road_; };
const sides = () => { if (!side_) { const map = padSide(); side_ = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 2, roughness: 0.85 }); dress(side_, { look: [Coat.concrete, 5, 1] }); } return side_; };
const tops = new Map<Size, THREE.MeshStandardMaterial>();
const topOf = (size: Size) => { let t = tops.get(size); if (!t) { const m = MOUNDS[size], map = padTop(m.x * 2, m.z * 2); t = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 2, roughness: 0.72 }); dress(t, { look: [Coat.concrete, 4, 1] }); tops.set(size, t); } return t; };

/** A block with sloped sides: top from x0 to x1 and ±z, the foot wider by `spread` on the sides named. */
function slope(x0: number, x1: number, z: number, spread: [number, number, number], low: number, high: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1), p = g.attributes.position!, uv = g.attributes.uv!;
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0, east = p.getX(i) > 0, south = p.getZ(i) > 0;
    p.setXYZ(i, east ? x1 + (top ? 0 : spread[1]) : x0 - (top ? 0 : spread[0]), top ? high : low, (south ? 1 : -1) * (z + (top ? 0 : spread[2])));
  }
  g.computeVertexNormals();
  // The picture of the sides runs once from foot to top and repeats along.
  const n = g.attributes.normal!; for (let i = 0; i < p.count; i++) uv.setXY(i, (Math.abs(n.getX(i)) > Math.abs(n.getZ(i)) ? p.getZ(i) : p.getX(i)) / 24, p.getY(i) > low + 0.01 ? 1 : 0);
  return g;
}

/** The raised concrete pad, from the ground at `low`. A wide one has a trench for the flames through it. */
export function mound(size: Size, low: number): THREE.Object3D[] {
  const m = MOUNDS[size], high = low + m.high, g: THREE.BufferGeometry[] = [], decks: THREE.BufferGeometry[] = [], h = new Heap(), rnd = dice(7), big = size === 'big';
  const top = (x0: number, x1: number) => {
    const t = new THREE.PlaneGeometry(x1 - x0, m.z * 2).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, high + 0.02, 0), p = t.attributes.position!, uv = t.attributes.uv!;
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / m.x / 2, 0.5 - p.getZ(i) / m.z / 2);
    decks.push(t);
  };
  if (big) {
    g.push(slope(11, m.x, m.z, [0, m.spread, m.spread], low, high), slope(-m.x, -11, m.z, [m.spread, 0, m.spread], low, high));
    top(11, m.x); top(-m.x, -11);
    // Walls and lip of the flame trench.
    for (const s of [-1, 1]) {
      g.push(new THREE.BoxGeometry(1.2, 0.7, m.z * 2).translate(s * 11.6, high + 0.35, 0));
      h.box(0.3, m.high - 1, m.z * 2 - 6, s * 10.85, low + (m.high - 1) / 2, 0, DARK);
      h.railing([s * 12.6, -m.z + 1], [s * 12.6, m.z - 1], high);
      for (let z = -m.z + 3; z < m.z; z += 5) h.box(0.35, m.high - 1.4, 0.5, s * 10.7, low + (m.high - 1.4) / 2, z, RUST);
      for (const y of [1.6, 2.3]) h.pipe(0.22, [s * 10.55, low + y, -m.z + 4], [s * 10.55, low + y, m.z - 4], y > 2 ? RED : GREY);
    }
    h.box(21.5, 0.15, m.z * 2 + 40, 0, low + 0.45, 0, DARK);
    for (let z = -m.z - 18; z < m.z + 20; z += 3.5) h.box(21, 0.12, 0.35, 0, low + 0.56, z, STEEL);
  } else { g.push(slope(-m.x, m.x, m.z, [m.spread, m.spread, m.spread], low, high)); top(-m.x, m.x); }
  // A ramp up from the road, with kerbs.
  const run = m.high * 6, wide = Math.min(12, m.x * 0.5), ramp = slope(-m.x * 0.7 - wide / 2, -m.x * 0.7 + wide / 2, 0.5, [0, 0, 0], low, high);
  const p = ramp.attributes.position!; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) > 0 ? m.z + (p.getY(i) > low + 0.01 ? 0 : run) : m.z - 1);
  ramp.computeVertexNormals(); g.push(ramp);
  for (const s of [-1, 1]) h.pipe(0.22, [-m.x * 0.7 + s * wide / 2, high + 0.15, m.z], [-m.x * 0.7 + s * wide / 2, low + 0.15, m.z + run], YELLOW, 6);
  // Steps up the north side.
  const stair = m.x * 0.45, n = Math.ceil(m.high / 0.2), out = Math.max(m.spread + 1, n * 0.28);
  for (let i = 0; i < n; i++) { const y = high - (i + 1) * m.high / n, z = -m.z - (i + 0.5) / n * out; h.box(2.2, m.high / n + 0.05, out / n + 0.12, stair, y + 0.14, z, VERGE); if (i % 4 === 0) for (const s of [-1.15, 1.15]) h.box(0.08, 1.15, 0.08, stair + s, y + 0.8, z, YELLOW); }
  for (const s of [-1.15, 1.15]) { h.pipe(0.05, [stair + s, high + 1.15, -m.z], [stair + s, low + 1.35, -m.z - out], YELLOW, 5); h.pipe(0.14, [stair + s, high, -m.z], [stair + s, low + 0.1, -m.z - out], STEEL, 5); }
  // Rails along the top, open where the steps and the ramp arrive.
  for (const s of [-1, 1]) {
    const gap = s < 0 ? stair : -m.x * 0.7, half = s < 0 ? 1.4 : wide / 2, e = s * (m.z - 0.35);
    for (const [a, b] of [[-m.x + 0.35, gap - half], [gap + half, m.x - 0.35]] as const) for (const [c, d] of big ? [[a, Math.min(b, -12.6)], [Math.max(a, 12.6), b]] : [[a, b]]) if (d! > c!) h.railing([c!, e], [d!, e], high);
    h.railing([s * (m.x - 0.35), -m.z + 0.35], [s * (m.x - 0.35), m.z - 0.35], high);
  }
  // Kerbs in blocks, and a drain with its grating a little inside the edge.
  for (const s of [-1, 1]) {
    for (let x = -m.x; x < m.x - 0.1; x += 3) if (!big || Math.abs(x + 1.5) > 12.5) h.box(2.96, 0.22, 0.45, x + 1.5, high + 0.11, s * (m.z - 0.02), Math.round(x / 3) % 2 || size === 'small' ? VERGE : YELLOW);
    for (let z = -m.z; z < m.z - 0.1; z += 3) h.box(0.45, 0.22, 2.96, s * (m.x - 0.02), high + 0.11, z + 1.5, VERGE);
    const d = s * (m.z - Math.min(4, m.z * 0.16));
    for (const [a, b] of big ? [[-m.x + 3, -13], [13, m.x - 3]] : [[-m.x + 1.5, m.x - 1.5]]) { h.box(b! - a!, 0.06, 0.6, (a! + b!) / 2, high + 0.04, d, DARK); for (let x = a!; x < b!; x += 2) h.box(0.12, 0.05, 0.56, x, high + 0.08, d, STEEL); }
  }
  // Poles with lamps and ladders at the corners.
  const tall = 9 + m.high * 4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (m.x - 1.5), z = sz * (m.z - 1.5); h.pole(0.14 + m.high * 0.03, tall, x, high, z, GREY); h.box(1, 0.25, 1, x, high + 0.12, z, VERGE);
    h.box(1.2 + m.high * 0.25, 0.14, 0.9, x, high + tall, z, STEEL);
    for (const d of [-1, 0, 1]) { const a = x + d * (0.45 + m.high * 0.08); h.box(0.3 + m.high * 0.05, 0.45, 0.5, a, high + tall + 0.3, z, STEEL); h.box(0.24 + m.high * 0.04, 0.35, 0.06, a, high + tall + 0.3, z - 0.28, WHITE); }
    if (sx < 0 && sz < 0) h.ladder(x, high, z + 0.06, tall - 0.2);
  }
  // Cabinets: plinth, doors with handles, a slatted vent and a cap, and the cable that feeds each.
  const cabinet = (x: number, z: number, w: number, up: number, deep: number, turn: number, color: Color) => {
    const put = (a: number, b: number, c: number, dx: number, y: number, dz: number, col: Color) => h.add(new THREE.BoxGeometry(a, b, c).translate(dx, y, dz).rotateY(turn).translate(x, high, z), col);
    put(w + 0.2, 0.18, deep + 0.2, 0, 0.09, 0, VERGE); put(w, up, deep, 0, 0.18 + up / 2, 0, color); put(w + 0.14, 0.09, deep + 0.14, 0, 0.22 + up, 0, STEEL);
    for (const f of [-1, 1]) for (const d of [-0.25, 0.25]) { put(w * 0.44, up * 0.82, 0.04, d * w, 0.18 + up / 2, f * (deep / 2 + 0.01), GREY); put(0.04, up * 0.2, 0.05, d * w * 0.3, 0.18 + up / 2, f * (deep / 2 + 0.04), DARK); for (let i = 0; i < 4; i++) put(w * 0.3, 0.035, 0.03, d * w, 0.3 + i * 0.09, f * (deep / 2 + 0.04), DARK); }
    put(0.05, up * 0.5, deep * 0.5, w / 2 + 0.02, 0.18 + up * 0.6, 0, DARK); put(0.1, 0.5, 0.1, w / 2 + 0.08, 0.35, 0.2, DARK);
  };
  for (let i = 0; i < (size === 'small' ? 4 : 9); i++) { const s = i % 2 ? 1 : -1, x = s * m.x * (0.55 + rnd() * 0.3), z = (rnd() - 0.5) * m.z * 1.3; cabinet(x, z, 0.9 + rnd() * 1.4, 0.8 + rnd() * 0.9, 0.6 + rnd() * 0.5, rnd() < 0.5 ? 0 : Math.PI / 2, i % 3 === 0 ? CREAM : i % 3 === 1 ? GREY : WHITE); h.pipe(0.07, [x, high + 0.1, z], [x - s * m.x * 0.2, high + 0.1, z], DARK, 5); }
  // Pipes on sleepers and a cable tray, in from the west edge.
  const near = big ? 13 : size === 'mid' ? 6 : 3.2;
  for (const [z, r, c] of [[m.z * 0.24, 0.2, WHITE], [m.z * 0.24 + 0.6, 0.14, RED], [m.z * 0.24 + 1.05, 0.09, GREY]] as const) { h.pipe(r, [-m.x + 0.5, high + 0.45, z], [-near, high + 0.45, z], c, 6); for (let x = -m.x + 3; x < -near; x += 8) h.add(new THREE.TorusGeometry(r, 0.035, 3, 6).rotateY(Math.PI / 2).translate(x, high + 0.45, z), STEEL); }
  for (let x = -m.x + 1.5; x < -near; x += 2.5) h.box(0.3, 0.3, 1.7, x, high + 0.15, m.z * 0.24 + 0.5, VERGE);
  const tz = -m.z * 0.22;
  for (const s of [-0.35, 0.35]) h.box(m.x - near, 0.1, 0.06, -(m.x + near) / 2, high + 0.2, tz + s, STEEL);
  for (let x = -m.x + 0.4; x < -near; x += 1.2) h.box(0.08, 0.05, 0.7, x, high + 0.17, tz, STEEL);
  for (const [s, c] of [[-0.18, DARK], [0.02, DARK], [0.2, RUST]] as const) h.pipe(0.05, [-m.x + 0.4, high + 0.25, tz + s], [-near, high + 0.25, tz + s], c, 4);
  // Water left standing.
  const puddles = Array.from({ length: 16 }, () => {
    const r = m.x * (0.02 + rnd() * 0.07), x = (rnd() - 0.5) * 1.7 * m.x, z = (rnd() - 0.5) * 1.7 * m.z;
    const round = new THREE.CircleGeometry(r, 16), b = round.attributes.position!; for (let k = 1; k < b.count; k++) { const w = 0.4 + 1.2 * wave(k % 16 * 0.9, x); b.setXY(k, b.getX(k) * w, b.getY(k) * w); }
    return round.rotateX(-Math.PI / 2).scale(1, 1, 0.4 + rnd() * 0.6).rotateY(rnd() * 3).translate(big ? Math.sign(x || 1) * Math.max(Math.abs(x), 13 + r) : x, high + 0.035 + rnd() * 0.01, z);
  });
  const solid = (o: THREE.Mesh) => { o.castShadow = o.receiveShadow = true; return o; }, deck = new THREE.Mesh(mergeGeometries(decks), topOf(size)); deck.receiveShadow = true;
  return [solid(new THREE.Mesh(mergeGeometries(g), sides())), deck, h.mesh(painted, false), new THREE.Mesh(mergeGeometries(puddles), wet)];
}

/** Words for the boards beside the roads, all painted on one picture. */
const BOARDS = { name: ['CLIFF COAST', 'Launch site, pad 1'], pad: ['Pad 1', '\u2191'], hangars: ['Hangars', '\u2192'], tanks: ['Tank yard', '\u2190'], dishes: ['Dishes', '\u2192'], tunnel: ['Tunnel 4.2 m', ''], keep: ['KEEP OUT', 'during a launch'], slow: ['30', ''] };
type Board = keyof typeof BOARDS;
let boards_: THREE.MeshStandardMaterial | null = null;
function lettering(): THREE.MeshStandardMaterial {
  if (boards_) return boards_;
  const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const x = c.getContext('2d')!;
  Object.entries(BOARDS).forEach(([key, [a, b]], i) => {
    const y = i * 128; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (key === 'slow') { x.fillStyle = '#e8e6e0'; x.fillRect(0, y, 128, 128); x.strokeStyle = '#b02418'; x.lineWidth = 16; x.beginPath(); x.arc(64, y + 64, 55, 0, 7); x.stroke(); x.fillStyle = '#17181a'; x.font = '60px sans-serif'; x.fillText(a!, 64, y + 68); return; }
    const [back, ink] = key === 'keep' ? ['#e4b21a', '#17181a'] : key === 'name' ? ['#163a52', '#f0eee8'] : ['#205c3e', '#f4f2ec'], arrow = b!.length === 1;
    x.fillStyle = back!; x.fillRect(0, y, 512, 128); x.strokeStyle = ink!; x.lineWidth = 4; x.strokeRect(8, y + 8, 496, 112);
    x.fillStyle = ink!; x.font = `${key === 'name' || key === 'keep' ? 58 : 54}px sans-serif`; x.fillText(a!, arrow ? 220 : 256, y + (arrow ? 66 : b ? 46 : 66), arrow ? 360 : 470);
    if (b) { x.font = `${arrow ? 76 : 36}px sans-serif`; x.fillText(b, arrow ? 446 : 256, y + (arrow ? 62 : 96)); }
  });
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  boards_ = new THREE.MeshStandardMaterial({ map, roughness: 0.6 }); dress(boards_, { clean: true });
  return boards_;
}

/** Small plants where turf or earth lies on something built: pictures of leaves, crossed. */
function tufts(list: [number, number, number, number][]): THREE.Mesh {
  const rnd = dice(33), all = list.flatMap(([x, y, z, s]) => {
    const l = 0.55 + rnd() * 0.7, warm = 0.85 + rnd() * 0.4;
    return [0, 1].map(k => {
      const g = new THREE.PlaneGeometry(s * 1.5, s).translate(0, s * 0.3, 0).rotateY(k * Math.PI / 2 + x), uv = g.attributes.uv!, n = g.attributes.normal!, col = new Float32Array(12);
      for (let i = 0; i < 4; i++) { uv.setXY(i, 0.07 + uv.getX(i) * 0.36, 0.36 + uv.getY(i) * 0.6); n.setXYZ(i, 0, 1, 0); col.set([l * warm, l, l * 0.75], i * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g.translate(x, y, z);
    });
  });
  const m = new THREE.Mesh(mergeGeometries(all), foliage()); m.receiveShadow = true;
  return m;
}

/** Buildings, roads and what else is on the headland, and which spots they take up. */
export function camp(size: Size): { group: THREE.Group; taken: Keep } {
  const s = CAMP[size], m = MOUNDS[size], near = new Heap(), rnd = dice(19), used: [number, number, number][] = [];
  const claim = (x: number, z: number, r: number) => used.push([x, z, r]);
  const lawns = new Heap(), lawn = (x: number, z: number, r: number) => { lawns.add(new THREE.CircleGeometry(r, 24).rotateX(-Math.PI / 2).translate(x, 0.008, z), GRASS); };
  const roads: THREE.BufferGeometry[] = [], signs: THREE.BufferGeometry[] = [], turf: [number, number, number, number][] = [];
  const yards: THREE.BufferGeometry[] = [];
  /** Concrete on the ground, its edge breaking up into the grass over two metres. */
  const apron = (x: number, z: number, turn: number, w: number, d: number, dx = 0, dz = 0) => {
    const g = new THREE.PlaneGeometry(1, 1, 3, 3).rotateX(-Math.PI / 2), p = g.attributes.position!, uv = g.attributes.uv!, col = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const u = Math.round(uv.getX(i) * 3), v = Math.round(uv.getY(i) * 3), px = [-w / 2, -w / 2 + 2, w / 2 - 2, w / 2][u]!, pz = [d / 2, d / 2 - 2, -d / 2 + 2, -d / 2][v]!;
      p.setXYZ(i, px + dx, 0.006 + yards.length * 0.0001, pz + dz); uv.setXY(i, (px + dx) / 16, (pz + dz) / 16); col.set([1, 1, 1, u % 3 && v % 3 ? 1 : 0], i * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 4)); yards.push(g.rotateY(turn).translate(x, 0, z));
  };
  /** A road along a smooth line. Posts stand along its bends. */
  const road = (wide: number, points: [number, number][]) => {
    const line = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z))), long = line.getLength(), n = Math.ceil(long / 4), p = line.getSpacedPoints(n), w = wide * 256 / 204;
    const pos: number[] = [], uv: number[] = [], nor: number[] = [], ix: number[] = [], lift = 0.01 + roads.length * 0.0006;
    p.forEach((q, i) => {
      const t = line.getTangentAt(i / n); pos.push(q.x - t.z * w / 2, lift, q.z + t.x * w / 2, q.x + t.z * w / 2, lift, q.z - t.x * w / 2); uv.push(0, i / n * long / 16, 1, i / n * long / 16); nor.push(0, 1, 0, 0, 1, 0);
      if (i < n) ix.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 2, i * 2 + 3, i * 2 + 1);
      if (i > 0 && i < n && i % 4 === 0 && line.getTangentAt((i + 1) / n).angleTo(line.getTangentAt((i - 1) / n)) > 0.18) for (const e of [-1, 1]) { const x = q.x - e * t.z * (w / 2 + 0.3), z = q.z + e * t.x * (w / 2 + 0.3); near.box(0.12, 0.95, 0.12, x, 0.48, z, WHITE); }
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); roads.push(g);
    p.forEach(q => claim(q.x, q.z, wide));
  };
  /** A board on one or two posts, facing `turn`, with a bracket behind. */
  const sign = (what: Board, x: number, z: number, turn: number, w: number, h: number, up: number) => {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv!, i = Object.keys(BOARDS).indexOf(what), span = what === 'slow' ? 0.25 : 1;
    for (let k = 0; k < 4; k++) uv.setXY(k, uv.getX(k) * span, 1 - (i + 1) / 8 + uv.getY(k) / 8);
    signs.push(g.translate(0, up + h / 2, 0.06).rotateY(turn).translate(x, 0, z));
    const put = (a: number, b: number, c: number, dx: number, y: number, dz: number, col: Color) => near.add(new THREE.BoxGeometry(a, b, c).translate(dx, y, dz).rotateY(turn).translate(x, 0, z), col);
    put(w + 0.08, h + 0.08, 0.06, 0, up + h / 2, 0.02, STEEL); put(w * 0.8, 0.08, 0.06, 0, up + h / 2, -0.04, GREY);
    for (const e of w > 1.2 ? [-1, 1] : [0]) { put(0.11, up + h * 0.8, 0.11, e * w * 0.36, (up + h * 0.8) / 2, -0.09, GREY); put(0.3, 0.1, 0.3, e * w * 0.36, 0.05, -0.09, VERGE); }
    claim(x, z, Math.max(1.5, w / 2));
  };
  /** A building: plinth, walls, windows in their frames, a door, a parapet, things on the roof, pipes and a ladder. */
  const block = (x: number, z: number, turn: number, w: number, h: number, d: number, wall: Color) => {
    const put = (a: number, b: number, c: number, dx: number, y: number, dz: number, col: Color, over = false) => near.add(new THREE.BoxGeometry(a, b, c).translate(dx, y, dz).rotateY(turn).translate(x, 0, z), col, over);
    const pane = (a: number, b: number, dx: number, y: number, f: number, out: number, col: Color) => near.add(new THREE.PlaneGeometry(a, b).rotateY(f > 0 ? 0 : Math.PI).translate(dx, y, f * (d / 2 + out)).rotateY(turn).translate(x, 0, z), col);
    put(w + 0.3, 0.5, d + 0.3, 0, 0.25, 0, VERGE); put(w, h, d, 0, h / 2, 0, wall);
    put(w + 0.5, 0.3, d + 0.5, 0, h + 0.15, 0, GREY, true); for (const e of [-1, 1]) { put(w + 0.5, 0.4, 0.2, 0, h + 0.5, e * (d / 2 + 0.15), GREY); put(0.2, 0.4, d + 0.5, e * (w / 2 + 0.15), h + 0.5, 0, GREY); }
    const storeys = Math.max(1, Math.floor((h - 0.8) / 2.6)), across = Math.max(2, Math.floor(w / 2.4));
    for (const f of [-1, 1]) for (let j = 0; j < storeys; j++) for (let i = 0; i < across; i++) {
      const dx = ((i + 0.5) / across - 0.5) * (w - 1), y = 1.7 + j * 2.6;
      if (!j && i === 0) { put(1.3, 2.4, 0.12, dx, 1.2, f * (d / 2 + 0.02), STEEL); put(1.05, 2.2, 0.06, dx, 1.1, f * (d / 2 + 0.09), RUST); put(0.08, 0.2, 0.06, dx + 0.36, 1.1, f * (d / 2 + 0.14), WHITE); put(1.9, 0.12, 1, dx, 2.6, f * (d / 2 + 0.5), STEEL, true); put(1.8, 0.16, 0.9, dx, 0.08, f * (d / 2 + 0.55), VERGE); continue; }
      pane(1.45, 1.3, dx, y, f, 0.02, STEEL); pane(1.25, 1.1, dx, y, f, 0.05, GLASS); pane(0.07, 1.1, dx, y, f, 0.07, STEEL); put(1.65, 0.1, 0.22, dx, y - 0.72, f * (d / 2 + 0.08), VERGE);
    }
    for (const e of [-1, 1]) { put(0.14, h, 0.14, e * (w / 2 + 0.08), h / 2, d / 2 - 0.4, STEEL); for (let i = 0; i < 6; i++) put(0.05, 0.05, d * 0.3, e * (w / 2 + 0.03), h * 0.55 + i * 0.12, -d * 0.15, DARK); put(0.2, 0.9, 0.7, e * (w / 2 + 0.1), 1.2, -d * 0.2, GREY); }
    for (let i = 0; i < 3; i++) {
      const dx = (i - 1) * w * 0.28 + (rnd() - 0.5), dz = (rnd() - 0.5) * d * 0.4;
      put(1.4, 0.8, 1.1, dx, h + 0.7, dz, WHITE); for (let k = 0; k < 5; k++) put(1.1, 0.04, 0.03, dx, h + 0.45 + k * 0.12, dz + 0.57, DARK);
      near.add(new THREE.CylinderGeometry(0.35, 0.35, 0.12, 10).translate(dx, h + 1.16, dz).rotateY(turn).translate(x, 0, z), DARK); put(0.18, 0.18, d * 0.35, dx + 0.4, h + 0.4, 0, GREY);
    }
    near.add(new THREE.CylinderGeometry(0.18, 0.18, 1.6, 8).translate(w * 0.4, h + 1.1, -d * 0.3).rotateY(turn).translate(x, 0, z), STEEL);
    near.ladder(x + Math.sin(turn) * -(d / 2 + 0.02) + Math.cos(turn) * w * 0.32, 0, z + Math.cos(turn) * -(d / 2 + 0.02) - Math.sin(turn) * w * 0.32, h + 1, turn + Math.PI);
    claim(x, z, Math.max(w, d) / 2 + 6);
  };
  /** An arched hangar: a low vault with ribs and seams, and a glass front with a great door at each end. */
  const hangar = (x: number, z: number, turn: number, half: number, long: number, roof: Color, green = false) => {
    const high = half * 0.52, put = (g: THREE.BufferGeometry, color: Color) => near.add(g.rotateY(turn).translate(x, 0, z), color), vault = (r: number, deep: number) => new THREE.CylinderGeometry(r, r, deep, 22, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, high / half, 1);
    const cube = (a: number, b: number, c: number, dx: number, y: number, dz: number, col: Color) => put(new THREE.BoxGeometry(a, b, c).translate(dx, y, dz), col);
    put(vault(half, long), roof);
    /** A band over the roof, this far along it. */
    const rib = (dz: number, wide: number, thick: number, color: Color) => put(new THREE.TorusGeometry(half + thick * 0.3, thick, 3, 18, Math.PI).scale(1, high / half, wide / thick).translate(0, 0, dz), color);
    if (green) {
      for (let i = 0; i < 300; i++) {
        const a = 0.14 + rnd() * 2.86, dz = (rnd() - 0.5) * (long - 3), at = new THREE.Vector3(Math.cos(a) * (half - 0.1), 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
        turf.push([x + at.x, Math.sin(a) * (high - 0.1), z + at.z, 0.8 + rnd() * 1.5]);
      }
      // A walk along the top.
      cube(1.2, 0.2, long - 2, 0, high + 0.12, 0, VERGE);
    } else {
      for (let i = 1; i < 8; i++) rib((i / 8 - 0.5) * long, 0.5, 0.35, GREY);
      // Seams between the sheets, and rooflights.
      for (let i = 1; i < 10; i++) { const a = i / 10 * Math.PI; put(new THREE.BoxGeometry(0.12, 0.1, long).rotateZ(a - Math.PI / 2).translate(Math.cos(a) * (half + 0.03), Math.sin(a) * (high + 0.03), 0), STEEL); }
      for (let i = 0; i < 8; i++) for (const a of [1.12, 2.02]) put(new THREE.BoxGeometry(2.4, 0.16, long / 16).rotateZ(a - Math.PI / 2).translate(Math.cos(a) * half, Math.sin(a) * high, ((i + 0.5) / 8 - 0.5) * long), GLASS);
    }
    for (const e of [-1, 1]) {
      rib(e * long / 2, 1.3, 0.9, WHITE);
      const face = e * (long / 2 - 0.4), front = face + e * 0.15, tall = (dx: number) => high * Math.sqrt(Math.max(0, 1 - (dx / half) ** 2));
      put(new THREE.CircleGeometry(half, 20, 0, Math.PI).rotateY(e < 0 ? Math.PI : 0).scale(1, high / half, 1).translate(0, 0, face), GLASS);
      for (let i = -7; i <= 7; i++) { const dx = i * half / 8; cube(0.16, tall(dx), 0.14, dx, tall(dx) / 2, front, WHITE); }
      for (const f of [0.2, 0.4, 0.6, 0.8]) cube(2 * half * Math.sqrt(1 - f * f) - 0.6, 0.14, 0.14, 0, high * f, front, f === 0.6 ? WHITE : GREY);
      // The great door in ribbed leaves, on its track, and a small one beside it.
      for (let i = 0; i < 6; i++) { const dx = (i - 2.5) * half * 0.16; cube(half * 0.155, high * 0.56, 0.4 + (i % 2) * 0.12, dx, high * 0.28, face + e * 0.2, i % 2 ? GREY : STEEL); for (let k = 1; k < 6; k++) cube(half * 0.14, 0.08, 0.1, dx, high * 0.56 * k / 6, face + e * (0.48 + (i % 2) * 0.06), DARK); }
      cube(half * 1.7, 0.35, 0.7, 0, high * 0.58, face + e * 0.25, STEEL); cube(half * 1.7, 0.08, 0.5, 0, 0.12, face + e * 0.5, DARK);
      for (const dx of [-1, 1]) { cube(1.3, 2.5, 0.2, dx * half * 0.66, 1.25, face + e * 0.25, STEEL); cube(1.05, 2.3, 0.1, dx * half * 0.66, 1.15, face + e * 0.38, CREAM); cube(half * 0.2, 1.2, 0.12, dx * half * 0.8, 1.6, face + e * 0.24, GLASS); cube(0.3, 0.9, 0.3, dx * half * 0.52, 0.45, face + e * 1.1, YELLOW); }
    }
    for (const e of [-1, 1]) {
      cube(1.6, high * 0.3, long + 2, e * half, high * 0.15, 0, WHITE); cube(1.9, 0.25, long + 2.2, e * half, high * 0.3 + 0.1, 0, GREY);
      for (let i = 0; i < 9; i++) { const dz = ((i + 0.5) / 9 - 0.5) * long; cube(0.14, high * 0.13, long / 14, e * (half + 0.82), high * 0.18, dz, GLASS); cube(0.22, high * 0.3, 0.22, e * (half + 0.85), high * 0.15, dz + long / 18, STEEL); }
    }
    apron(x, z, turn, half * 2.6, long + 30);
    claim(x, z, Math.max(half, long / 2) + 14);
  };
  const truck = (x: number, z: number, turn: number, body: Color) => {
    const put = (w: number, h: number, d: number, dx: number, y: number, dz: number, c: Color) => near.add(new THREE.BoxGeometry(w, h, d).translate(dx, y, dz).rotateY(turn).translate(x, 0, z), c);
    put(2.4, 1.9, 2, 0, 1.6, 2.6, body); put(2.2, 0.7, 0.1, 0, 2.05, 3.62, GLASS); put(2.5, 2.2, 4.6, 0, 1.9, -0.9, WHITE); put(2.2, 0.3, 7, 0, 0.75, 0, DARK); put(2.4, 0.35, 0.2, 0, 0.7, 3.7, STEEL);
    for (let i = -2.8; i < 1.2; i += 0.9) put(2.56, 2.1, 0.08, 0, 1.9, i, GREY);
    for (const e of [-1, 1]) { put(0.06, 0.7, 0.9, e * 1.21, 2.05, 2.9, GLASS); put(0.25, 0.4, 0.15, e * 1.4, 2.1, 3.4, DARK); put(0.3, 0.18, 0.06, e * 0.8, 1.05, 3.64, CREAM); }
    for (const wz of [-2.4, -1.2, 2.5]) for (const e of [-1.15, 1.15]) { near.add(new THREE.CylinderGeometry(0.52, 0.52, 0.45, 9).rotateZ(Math.PI / 2).translate(e, 0.52, wz).rotateY(turn).translate(x, 0, z), DARK); near.add(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 6).rotateZ(Math.PI / 2).translate(e, 0.52, wz).rotateY(turn).translate(x, 0, z), GREY); }
    claim(x, z, 6);
  };
  const at = (x: number, z: number): [number, number] => [x * s, z * s];

  // Roads: a loop behind the pad through two roundabouts to the hangars, and off into the hills.
  const gate = m.z + m.high * 6, join = gate + 14 * s + 5;
  type Spot2 = [number, number];
  /** A roundabout with grass in it: roads that meet it end on its ring. Returns where one going towards a point does. */
  const round = (c: Spot2, r: number, wide: number) => {
    lawn(c[0], c[1], r - wide * 0.4); road(wide, Array.from({ length: 17 }, (_, i) => [c[0] + Math.cos(i / 16 * 6.2832) * r, c[1] + Math.sin(i / 16 * 6.2832) * r] as Spot2));
    return (to: Spot2): Spot2 => { const d = Math.hypot(to[0] - c[0], to[1] - c[1]); return [c[0] + (to[0] - c[0]) * r / d, c[1] + (to[1] - c[1]) * r / d]; };
  };
  const one = round([-m.x * 0.8, join + 4 * s], 18 * s + 4, 6), two = round(at(56, 160), 14 * s + 4, 5.5), foot: Spot2 = [-m.x * 0.7, gate - 1];
  apron(foot[0], gate + 2, 0, Math.min(12, m.x * 0.5) + 4, 8);
  road(7, [foot, one(foot)]);
  road(7, [one(at(-100, 160)), at(-100, 162), at(-130, 165), at(-165, 128), at(-150, 82), at(-140, 46), at(-150, 8), at(-240, 10), at(-380, -40), at(-520, -30)]);
  road(6, [one(at(-14, 164)), at(-14, 165), at(18, 172), two(at(18, 172))]);
  road(6, [two(at(92, 138)), at(92, 136), at(112, 96), at(100, 20), [m.x + m.spread + 10, -8]]);
  road(6, [at(-130, 165), at(-105, 235), at(-140, 330), at(-260, 390), at(-350, 540)]);
  hangar(...at(-188, 112), 1.85, 24 * (0.5 + s * 0.5), 46 * (0.5 + s * 0.5), [0.42, 0.46, 0.48]);
  hangar(...at(-122, 222), 2.5, 22 * (0.5 + s * 0.5), 42 * (0.5 + s * 0.5), [0.05, 0.085, 0.025], true);
  hangar(...at(48, 215), 3.3, 13 * (0.5 + s * 0.5), 26 * (0.5 + s * 0.5), WHITE);

  // Two tanks lying on saddles in a railed yard beside the tower.
  const tx = -(m.x + m.spread + 22), tz = 14;
  for (let i = 0; i < 2; i++) {
    const z = tz + (i - 0.5) * 8;
    near.add(new THREE.CapsuleGeometry(2.7, 15, 5, 18).rotateZ(Math.PI / 2).translate(tx, 3.7, z), WHITE);
    for (const e of [-7.5, -2.5, 2.5, 7.5]) near.add(new THREE.TorusGeometry(2.72, Math.abs(e) > 7 ? 0.11 : 0.06, 3, 18).rotateY(Math.PI / 2).translate(tx + e, 3.7, z), Math.abs(e) > 7 ? GREY : STEEL);
    for (const e of [-5.5, 0, 5.5]) {
      near.box(0.7, 1.1, 4.6, tx + e, 0.55, z, VERGE); near.box(1.2, 0.2, 5, tx + e, 0.1, z, VERGE);
      near.add(new THREE.TorusGeometry(2.82, 0.22, 3, 9, 1.9).rotateZ(-Math.PI / 2 - 0.95).rotateY(Math.PI / 2).translate(tx + e, 3.7, z), STEEL);
    }
    // A walk along the top with rails, a hatch, valves with their wheels and the pipes from below.
    near.box(13, 0.1, 1.1, tx, 6.55, z, STEEL); for (const e of [-0.55, 0.55]) near.railing([tx - 6.5, z + e], [tx + 6.5, z + e], 6.6);
    near.pole(0.55, 0.4, tx - 3, 6.55, z, GREY); near.pole(0.14, 1.3, tx + 4, 6.5, z, GREY);
    near.ladder(tx + 6.8, 0, z + (i ? 3 : -3), 6.6, i ? 0 : Math.PI);
    near.pipe(0.28, [tx + 6, 1.3, z], [tx + 12, 1.3, z], GREY); near.pipe(0.28, [tx + 6, 1.3, z], [tx + 6, 2.2, z], GREY);
    near.add(new THREE.SphereGeometry(0.45, 8, 5).translate(tx + 9, 1.3, z), RED); near.pole(0.07, 0.7, tx + 9, 1.3, z, STEEL); near.add(new THREE.TorusGeometry(0.34, 0.05, 4, 12).rotateX(Math.PI / 2).translate(tx + 9, 2.05, z), RED);
    for (const e of [8, 11]) near.box(0.3, 1.2, 0.3, tx + e, 0.6, z, STEEL);
    near.pipe(0.2, [tx + 12, 1.3, z], [tx + 12, 0.3, z], GREY); near.pipe(0.2, [tx + 12, 0.3, z], [-(m.x + m.spread - 1), 0.3, z], i ? RED : GREY);
    for (let x = tx + 14; x < -(m.x + m.spread); x += 3) near.box(0.3, 0.3, 0.9, x, 0.15, z, VERGE);
  }
  apron(tx - 1, tz, 0, 33, 25);
  for (const e of [-1, 1]) near.railing([tx - 16, tz + e * 11], [tx + 14, tz + e * 11], 0.05, WHITE);
  near.railing([tx - 16, tz - 11], [tx - 16, tz + 11], 0.05, WHITE);
  claim(tx, tz, 21);
  // Standing tanks by the hangars, with their seams, ladders and rails.
  for (let i = 0; i < 2; i++) {
    const [x, z] = at(-205 - i * 4, 165 + i * 20);
    near.add(new THREE.CylinderGeometry(6, 6, 11, 22, 1, true).translate(x, 5.8, z), i ? CREAM : WHITE); near.add(new THREE.SphereGeometry(6, 22, 4, 0, 7, 0, Math.PI / 2).scale(1, 0.3, 1).translate(x, 11.3, z), WHITE);
    for (const y of [0.4, 3.9, 7.5, 11.3]) near.add(new THREE.TorusGeometry(6.02, 0.09, 3, 22).rotateX(Math.PI / 2).translate(x, y, z), GREY);
    apron(x, z, 0, 18, 18); near.add(new THREE.CylinderGeometry(7, 7.2, 0.5, 20).translate(x, 0.2, z), VERGE);
    for (let k = 0; k < 12; k++) { const a = k / 12 * 6.2832; near.box(0.07, 1, 0.07, x + Math.cos(a) * 5.8, 11.8, z + Math.sin(a) * 5.8, YELLOW); }
    near.add(new THREE.TorusGeometry(5.8, 0.045, 3, 22).rotateX(Math.PI / 2).translate(x, 12.3, z), YELLOW);
    near.ladder(x, 0, z + 6.05, 12); near.pipe(0.25, [x + 6.3, 0.6, z], [x + 6.3, 9, z], GREY); near.pipe(0.25, [x + 6.3, 9, z], [x + 5.6, 9, z], GREY); near.pole(0.3, 0.9, x, 12.9, z, GREY);
    claim(x, z, 9);
  }
  // The tunnel into the hill to the south-west, its road and wing walls.
  {
    const hx = -640, hz = 400, away = Math.hypot(hx, hz), dx = -hx / away, dz = -hz / away;
    let d = 0; while (d < 260 && landAt(hx + dx * d, hz + dz * d) > 1) d += 3;
    const x = hx + dx * d, z = hz + dz * d, turn = Math.atan2(dx, dz), put = (w: number, h: number, deep: number, side: number, y: number, ahead: number, c: Color) => near.add(new THREE.BoxGeometry(w, h, deep).translate(side, y, ahead).rotateY(turn).translate(x, 0, z), c);
    put(24, 3.4, 9, 0, 11.7, -3, VERGE); put(5, 10, 9, -9.5, 5, -3, VERGE); put(5, 10, 9, 9.5, 5, -3, VERGE); put(14, 10, 1, 0, 5, -6, DARK); put(25, 0.7, 10, 0, 13.7, -3, WHITE);
    for (let k = -3; k <= 3; k++) put(0.16, 3.4, 0.1, k * 3.4, 11.7, 1.56, STEEL);
    for (let k = -5; k <= 5; k++) put(1.25, 0.5, 0.12, k * 1.3, 9.7, 1.55, k % 2 ? DARK : YELLOW);
    // Earth heaped over it, so that it goes into a hill, with bushes on the earth.
    near.add(slope(-13, 13, 8, [20, 20, 4], 0, 14).translate(0, 0, -20).rotateY(turn).translate(x, 0, z), [GRASS[0] * 0.8, GRASS[1] * 0.85, GRASS[2]]);
    for (let i = 0; i < 70; i++) { const side = (rnd() - 0.5) * 52, deep = -10 - rnd() * 22, spot = new THREE.Vector3(side, 0, deep).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn); turf.push([x + spot.x, Math.max(0, 14 - Math.max(0, Math.abs(side) - 13) * 0.72) - 0.4, z + spot.z, 2 + rnd() * 3]); }
    for (const e of [-1, 1]) for (let i = 0; i < 3; i++) put(1.4, 8 - i * 2.3, 6, e * (12.4 + i * 1.4), (8 - i * 2.3) / 2, 1 + i * 6, VERGE);
    road(8, [at(-240, 10), [x + dx * 90, z + dz * 90], [x + dx * 30, z + dz * 30], [x - dx * 2, z - dz * 2]]);
    claim(x - dx * 18, z - dz * 18, 30);
    sign('tunnel', x + dx * 26 + dz * 6, z + dz * 26 - dx * 6, turn, 1.8, 0.45, 2.2);
  }
  block(...at(108, 138), 0.4, 18, 5, 9, CREAM); block(...at(-188, 40), 0.1, 14, 4.5, 10, WHITE); block(...at(10, 265), 1.9, 22, 4, 8, CREAM); block(...at(130, -62), -0.3, 9, 3.6, 7, WHITE);
  truck(...at(-152, 112), 1.8, WHITE); truck(...at(-96, 190), -0.6, ORANGE); truck(...at(30, 188), 1.6, WHITE); truck(-m.x * 0.7 - 2, gate + 8, 0.15, ORANGE);
  // Lamps along the near road.
  for (const [x, z] of [[-142, 152], [-176, 105], [-108, 38], [-86, 172], [18, 176], [88, 138], [122, 58], [-190, -6]] as const) { const [a, b] = at(x, z); near.pole(0.14, 9, a, 0, b, GREY); near.pipe(0.06, [a, 9, b], [a + 1.2, 9.3, b], GREY); near.box(0.7, 0.18, 0.35, a + 1.4, 9.3, b, STEEL); near.box(0.4, 0.5, 0.3, a, 1.2, b, GREY); }
  // Boards beside the roads.
  const x0 = -m.x * 0.8;
  sign('name', x0 - 9, join + 6, 2.6, 4, 1, 1.4); sign('pad', x0 + 7, join + 5, 0.1, 1.8, 0.45, 2); sign('hangars', x0 - 6, join - 3, Math.PI - 0.4, 1.8, 0.45, 2); sign('tanks', x0 + 7, join + 5, Math.PI + 0.1, 1.8, 0.45, 2.5);
  sign('keep', -m.x * 0.7 - 9, gate + 3, 0.2, 1.6, 0.4, 1.3); sign('keep', m.x + m.spread + 12, -3, -1.4, 1.6, 0.4, 1.3);
  sign('slow', -m.x * 0.7 + 8, gate + 2, 0.1, 0.75, 0.75, 1.6); sign('slow', ...at(-160, 76), 3, 0.75, 0.75, 1.6); sign('slow', ...at(64, 143), -1.3, 0.75, 0.75, 1.6);
  sign('dishes', ...at(-118, 247), 2.7, 1.8, 0.45, 2); sign('hangars', ...at(-156, 141), 1, 1.8, 0.45, 2);

  const group = new THREE.Group(), built = near.mesh(painted); still(built);
  const tar = new THREE.Mesh(mergeGeometries(roads), tarmac()); tar.renderOrder = -1; tar.receiveShadow = true;
  const boards = new THREE.Mesh(mergeGeometries(signs), lettering()); still(boards);
  const green = tufts(turf); green.name = 'fine';
  const slabs = new THREE.Mesh(mergeGeometries(yards), concreted()); slabs.renderOrder = -2; slabs.receiveShadow = true;
  group.add(built, lawns.mesh(turfed, false), slabs, tar, boards, green);
  const taken: Keep = (x, z) => used.some(([ux, uz, r]) => Math.hypot(x - ux, z - uz) < r) || Math.abs(x) < m.x + m.spread + 8 && z > -m.z - m.spread - 8 && z < gate + 8;
  return { group, taken };
}

/** How far things this far out have sunk below the flat, m. */
const sunk = (x: number, z: number) => (x * x + z * z) / (2 * EARTH_R);

/** What stands far off: dishes and panels on the hills, the ship and the platform. */
export function farThings(): THREE.Object3D {
  const h = new Heap(), stand = (x: number, z: number) => landAt(x, z) - sunk(x, z);
  for (const [x, z, r] of [[412, 712, 12], [462, 756, 8], [392, 764, 5]] as const) {
    const y = stand(x, z);
    h.box(r * 1.5, r * 0.55, r * 1.2, x, y + r * 0.2, z, WHITE); h.pole(r * 0.16, r * 0.9, x, y + r * 0.4, z, GREY);
    // The dish, tipped up towards the south.
    const tip = (g: THREE.BufferGeometry) => g.rotateX(0.75).rotateY(-0.35).translate(x, y + r * 1.5, z);
    h.add(tip(new THREE.SphereGeometry(r * 1.25, 16, 4, 0, 7, Math.PI - 0.88, 0.88).translate(0, r * 1.05, 0)), WHITE);
    h.add(tip(new THREE.CylinderGeometry(r * 0.04, r * 0.04, r, 5).translate(0, r * 0.3, 0)), GREY);
    h.add(tip(new THREE.SphereGeometry(r * 0.11, 8, 6).translate(0, r * 0.82, 0)), DARK);
  }
  // Rows of solar panels on terraces.
  for (let row = 0; row < 6; row++) for (let i = 0; i < 9; i++) {
    const x = -420 + i * 22 + row * 3, z = 800 + row * 19, y = stand(x, z);
    h.add(new THREE.BoxGeometry(21, 0.2, 8).rotateX(-0.55).translate(x, y + 2.4, z), CELL);
    h.box(0.25, 2.2, 0.25, x, y + 1.1, z + 0.6, GREY);
    h.box(22, 1.2, 1, x, y - 0.3, z - 4.5, VERGE);
  }
  // A ship: hull, deck house, mast and funnel.
  const sea = (x: number, z: number) => -SEA - sunk(x, z);
  {
    const x = 760, z = 310, turn = 2.6, y = sea(x, z), put = (g: THREE.BufferGeometry, c: Color) => h.add(g.rotateY(turn).translate(x, y, z), c);
    const outline = new THREE.Shape([[-7, -32], [7, -32], [7.5, 18], [0, 34], [-7.5, 18]].map(([a, b]) => new THREE.Vector2(a!, b!)));
    put(new THREE.ExtrudeGeometry(outline, { depth: 6, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, 5.5, 0), DARK);
    put(new THREE.BoxGeometry(14.4, 0.8, 49).translate(0, 5.9, -7), RED);
    put(new THREE.BoxGeometry(11, 7, 13).translate(0, 9.8, -21), WHITE); put(new THREE.BoxGeometry(11.2, 1.4, 13.2).translate(0, 11.8, -21), GLASS);
    put(new THREE.BoxGeometry(6, 4, 6).translate(0, 15.2, -21), WHITE); put(new THREE.CylinderGeometry(1.8, 2.2, 6, 10).translate(0, 15.5, -28), ORANGE);
    put(new THREE.CylinderGeometry(0.25, 0.4, 18, 6).translate(0, 15, 14), GREY);
    for (let i = 0; i < 4; i++) put(new THREE.BoxGeometry(9, 2.6, 6).translate(0, 7.6, -8 + i * 7), i % 2 ? GREY : ORANGE);
  }
  // A platform on four legs, with a derrick.
  {
    const x = 2300, z = 1150, y = sea(x, z);
    for (const a of [-1, 1]) for (const b of [-1, 1]) h.add(new THREE.CylinderGeometry(3.5, 4.5, 30, 10).translate(x + a * 24, y + 12, z + b * 24), ORANGE);
    h.box(68, 9, 68, x, y + 31, z, GREY); h.box(30, 14, 22, x - 16, y + 42, z + 18, WHITE); h.box(36, 2, 36, x + 40, y + 37, z - 30, ORANGE);
    for (let i = 0; i < 5; i++) { const w = 20 - i * 3.4; for (const a of [-1, 1]) for (const b of [-1, 1]) h.box(1.4, 15, 1.4, x + 6 + a * w / 2, y + 43 + i * 14, z - 8 + b * w / 2, RED); h.box(w + 1, 1, w + 1, x + 6, y + 50 + i * 14, z - 8, RED); }
    h.pole(0.8, 34, x - 30, y + 35, z - 28, GREY);
  }
  return h.mesh(distant, false);
}

/** Birds, puffs of white and falling water, all moved by the graphics card. */
export interface Air { uTime: { value: number }; uLight: { value: THREE.Vector3 } }
const tail = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';

export function birds(air: Air): THREE.Mesh {
  const rnd = dice(83), pos: number[] = [], home: number[] = [], how: number[] = [];
  for (let n = 0; n < 60; n++) {
    // Three flocks over the cliffs and the water.
    const [x, y, z] = ([[300, 16, 40], [330, 6, 250], [520, 45, 560]] as const)[n % 3]!, h = [x + (rnd() - 0.5) * 60, y + rnd() * 16, z + (rnd() - 0.5) * 60], w = [12 + rnd() * 45, rnd() * 6.3, 0.7 + rnd() * 0.5];
    for (const v of [[0, 0, 0.25], [-1, 0, -0.15], [0, 0, -0.2], [0, 0, 0.25], [0, 0, -0.2], [1, 0, -0.15]]) { pos.push(...v); home.push(...h); how.push(...w); }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list] of [['position', pos], ['aHome', home], ['aHow', how]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  const m = new THREE.ShaderMaterial({ uniforms: air as never, side: THREE.DoubleSide,
    vertexShader: `uniform float uTime; attribute vec3 aHome, aHow; void main() {
  float a = uTime * 9.0 / aHow.x + aHow.y; vec3 ahead = vec3(-sin(a), 0.0, cos(a)), side = vec3(ahead.z, 0.0, -ahead.x), p = position * aHow.z;
  float flap = sin(uTime * 6.0 + aHow.y * 7.0) * step(-.3, sin(uTime * .7 + aHow.y * 3.0));
  vec3 at = aHome + aHow.x * vec3(cos(a), 0.0, sin(a)) + side * p.x * (1.0 - .2 * flap * flap) + ahead * p.z + vec3(0.0, abs(position.x) * aHow.z * (flap * .55 + .12), 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0); }`,
    fragmentShader: 'uniform vec3 uLight; void main() { gl_FragColor = vec4(uLight * .35, 1.0);' + tail });
  const out = new THREE.Mesh(g, m); out.frustumCulled = false;
  return out;
}

/** Soft puffs. Each rises from its place, drifts, grows and fades, again and again. */
export interface Puff { at: [number, number, number]; drift: [number, number, number]; size: number; life: number; thick: number }
export function puffs(air: Air, list: Puff[]): THREE.Mesh {
  const rnd = dice(29), corner: number[] = [], at: number[] = [], drift: number[] = [], how: number[] = [], ix: number[] = [];
  list.forEach((p, n) => {
    const phase = rnd();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { corner.push(a!, b!, rnd() * 0); at.push(...p.at); drift.push(...p.drift); how.push(p.size, p.life, phase, p.thick); }
    ix.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4, n * 4 + 2, n * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(corner, 3)); g.setAttribute('aAt', new THREE.Float32BufferAttribute(at, 3)); g.setAttribute('aDrift', new THREE.Float32BufferAttribute(drift, 3)); g.setAttribute('aHow', new THREE.Float32BufferAttribute(how, 4)); g.setIndex(ix);
  const m = new THREE.ShaderMaterial({ uniforms: air as never, transparent: true, depthWrite: false,
    vertexShader: `uniform float uTime; attribute vec3 aAt, aDrift; attribute vec4 aHow; varying vec2 vU; varying float vA, vSeed, vLow;
void main() {
  float t = fract(uTime / aHow.y + aHow.z), size = aHow.x * (.45 + .9 * t);
  vec4 mv = modelViewMatrix * vec4(aAt + aDrift * t, 1.0); mv.xy += position.xy * size;
  // How far above its own foot this corner is, so that it does not end in a hard line on the ground.
  vU = position.xy; vSeed = aHow.z * 40.0; vA = aHow.w * smoothstep(0.0, .2, t) * (1.0 - smoothstep(.45, 1.0, t)); vLow = (aDrift.y * t + position.y * size) / size;
  gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uLight; uniform float uTime; varying vec2 vU; varying float vA, vSeed, vLow;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float wisp = n(vU * 2.2 + vSeed + uTime * .12) * .65 + n(vU * 5.0 - vSeed) * .35;
  float a = vA * smoothstep(1.0, .15, length(vU) + (wisp - .5) * 1.1) * smoothstep(-1.0, -.2, vLow);
  if (a < .004) discard;
  gl_FragColor = vec4(uLight * (.8 + .3 * wisp + .12 * vU.y), a);` + tail });
  const out = new THREE.Mesh(g, m); out.frustumCulled = false; out.renderOrder = 2;
  return out;
}

/** Water over the edge of the headland. */
export function waterfall(air: Air): THREE.Object3D[] {
  const z = 612, wide = 17, edge = coastAt(z), pos: number[] = [], uv: number[] = [], ix: number[] = [], n = 26;
  let run = 0, was = 0;
  for (let i = 0; i <= n; i++) {
    const d = 34 - 36 * i / n, y = landAt(edge - d, z), x = edge - d + 2.2 + (d < 0 ? 1.5 : 0);
    run += i ? Math.hypot(36 / n, y - was) : 0; was = y;
    for (const s of [-1, 1]) { pos.push(x, y + 1.2 - sunk(x, z), z + s * wide / 2 * (0.5 + 0.5 * i / n)); uv.push(s, run); }
    if (i < n) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
  const m = new THREE.ShaderMaterial({ uniforms: air as never, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: 'varying vec2 vU; void main() { vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uLight; uniform float uTime; varying vec2 vU;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() { float s = n(vec2(vU.x * 7.0, vU.y * .22 - uTime * 2.4)) * .6 + n(vec2(vU.x * 17.0, vU.y * .5 - uTime * 4.0)) * .4; gl_FragColor = vec4(uLight * (.55 + .55 * s), smoothstep(1.05, .65, abs(vU.x) + (s - .5) * .5) * (.75 + .25 * s));` + tail });
  const fall = new THREE.Mesh(g, m); fall.frustumCulled = false;
  const foot = edge + 4, spray = puffs(air, Array.from({ length: 14 }, (_, i) => ({ at: [foot + (i % 3) * 3, -SEA + 1, z + (i % 5 - 2) * 3], drift: [6 + i % 4 * 3, 9 + i % 5 * 3, -5], size: 11, life: 6 + i % 4, thick: 0.55 })));
  return [fall, spray];
}

/** Banks of mist lying in the folds of the hills. */
export function mist(air: Air): THREE.Mesh {
  const rnd = dice(3), list: Puff[] = [];
  for (const [x, z] of [[-760, 640], [-540, 1350], [-1300, 300], [-300, 1750], [350, 1500], [-1500, 1500], [-900, 2400], [100, 2600]] as const) {
    for (let i = 0; i < 7; i++) { const a = x + (rnd() - 0.5) * 320, b = z + (rnd() - 0.5) * 220; list.push({ at: [a, Math.max(0, landAt(a, b)) * 0.75 + 14 - sunk(a, b), b], drift: [30 + rnd() * 40, 8, -20], size: 60 + rnd() * 75, life: 60 + rnd() * 50, thick: 0.34 }); }
  }
  return puffs(air, list);
}

/** White vapour leaving the lower end of a rocket that waits to be launched, for one this wide. */
export function vapour(air: Air, wide: number): THREE.Mesh {
  const rnd = dice(17), k = Math.max(0.35, wide);
  return puffs(air, Array.from({ length: 34 }, (_, i) => {
    const a = i * 2.4, r = k * 0.55;
    return { at: [Math.cos(a) * r, k * (0.05 + rnd() * (i % 4 ? 0.5 : 2.4)), Math.sin(a) * r], drift: [k * (2.2 + rnd() * 2.6), k * (rnd() * 1.4 - 0.9), k * (rnd() * 2 - 1.6)], size: k * (0.28 + rnd() * 0.42), life: 3 + rnd() * 3, thick: 0.5 };
  }));
}
