// What people built on the cliff coast, and what lives and moves there: raised pad, roads, hangars, tanks, dishes,
// solar panels, a ship and a platform out at sea, a waterfall, birds, mist and vapour. All invented, life size, and
// still except for what the graphics card moves by itself.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { dice } from '../field.ts';
import { SEA, coastAt, wave } from './coastline.ts';
import { landAt, type Keep } from './coast.ts';
import { still } from './shade.ts';
import { dress } from './surface.ts';
import { EARTH_R } from './sky.ts';

/** How large the pad is: for a wide rocket, a middling one, or a small one. */
export type Size = 'big' | 'mid' | 'small';
/** The raised pad: half its top, how far the sides spread, and its height, m. */
export const MOUNDS: Record<Size, { x: number; z: number; spread: number; high: number }> = { big: { x: 70, z: 66, spread: 13, high: 8 }, mid: { x: 30, z: 30, spread: 7, high: 4 }, small: { x: 11, z: 11, spread: 4, high: 3 } };
/** How far out the camp's distances reach, for each size. */
const CAMP: Record<Size, number> = { big: 1, mid: 0.62, small: 0.45 };

type Color = [number, number, number];
const WHITE: Color = [0.66, 0.66, 0.63], GREY: Color = [0.3, 0.31, 0.31], DARK: Color = [0.035, 0.038, 0.042], GLASS: Color = [0.03, 0.055, 0.075], GRASS: Color = [0.075, 0.13, 0.028], ROAD: Color = [0.058, 0.058, 0.06], VERGE: Color = [0.27, 0.26, 0.23], RED: Color = [0.42, 0.045, 0.02], ORANGE: Color = [0.55, 0.2, 0.02], CELL: Color = [0.015, 0.03, 0.085];

/** Shapes of many colours, drawn in one go. */
class Heap {
  private parts: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: Color) {
    const x = g.index ? g.toNonIndexed() : g; x.deleteAttribute('uv');
    const n = x.attributes.position!.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(color, i * 3);
    x.setAttribute('color', new THREE.BufferAttribute(c, 3)); this.parts.push(x);
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: Color, turn = 0) { this.add(new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y, z), color); }
  pole(r: number, h: number, x: number, y: number, z: number, color: Color) { this.add(new THREE.CylinderGeometry(r * 0.7, r, h, 6).translate(x, y + h / 2, z), color); }
  mesh(m: THREE.Material, solid = true) {
    const o = new THREE.Mesh(mergeGeometries(this.parts), m); o.castShadow = o.receiveShadow = solid; return o;
  }
}
const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 }); dress(painted);
const distant = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }); dress(distant, { clean: true });
const flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }); dress(flat, { clean: true });
const wet = new THREE.MeshStandardMaterial({ color: 0x35322c, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }); dress(wet, { clean: true });

/** A block with sloped sides: top from x0 to x1 and ±z, the foot wider by `spread` on the sides named. */
function slope(x0: number, x1: number, z: number, spread: [number, number, number], low: number, high: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1), p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0, east = p.getX(i) > 0, south = p.getZ(i) > 0;
    p.setXYZ(i, east ? x1 + (top ? 0 : spread[1]) : x0 - (top ? 0 : spread[0]), top ? high : low, (south ? 1 : -1) * (z + (top ? 0 : spread[2])));
  }
  g.computeVertexNormals(); return g;
}

/** The raised concrete pad, from the ground at `low`. A wide one has a trench for the flames through it. */
export function mound(size: Size, low: number, concrete: THREE.Material): THREE.Object3D[] {
  const m = MOUNDS[size], high = low + m.high, g: THREE.BufferGeometry[] = [], trim = new Heap(), rnd = dice(7);
  if (size === 'big') {
    g.push(slope(11, m.x, m.z, [0, m.spread, m.spread], low, high), slope(-m.x, -11, m.z, [m.spread, 0, m.spread], low, high));
    // Walls and lip of the flame trench.
    for (const s of [-1, 1]) { g.push(new THREE.BoxGeometry(1.2, 0.7, m.z * 2).translate(s * 11.6, high + 0.35, 0)); trim.box(0.3, m.high - 1, m.z * 2 - 6, s * 10.85, low + (m.high - 1) / 2, 0, DARK); }
    trim.box(21.5, 0.15, m.z * 2 + 40, 0, low + 0.45, 0, DARK);
  } else g.push(slope(-m.x, m.x, m.z, [m.spread, m.spread, m.spread], low, high));
  // A ramp up from the road, rails at the edge, poles with lamps, cabinets.
  const run = m.high * 6, wide = Math.min(12, m.x * 0.5), ramp = slope(-m.x * 0.7 - wide / 2, -m.x * 0.7 + wide / 2, 0.5, [0, 0, 0], low, high);
  const p = ramp.attributes.position!; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) > 0 ? m.z + (p.getY(i) > low + 0.01 ? 0 : run) : m.z - 1);
  ramp.computeVertexNormals(); g.push(ramp);
  const tall = 9 + m.high * 4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const x = sx * (m.x - 1.5), z = sz * (m.z - 1.5); trim.pole(0.14 + m.high * 0.03, tall, x, high, z, GREY); trim.box(1.2 + m.high * 0.25, 0.3, 0.9, x, high + tall, z, GREY); for (const d of [-1, 0, 1]) trim.box(0.3 + m.high * 0.05, 0.5, 1, x + d * (0.45 + m.high * 0.08), high + tall + 0.35, z, WHITE); }
  for (let i = 0; i < 7; i++) { const x = (rnd() < 0.5 ? -1 : 1) * m.x * (0.55 + rnd() * 0.36), z = (rnd() - 0.5) * m.z * 1.7; trim.box(1 + rnd() * 2, 0.7 + rnd(), 0.9 + rnd(), x, high + 0.6, z, i % 3 ? WHITE : GREY); }
  for (let i = 0; i <= 12; i++) for (const s of [-1, 1]) { const at = (i / 6 - 1) * (m.x - 0.3); if (size !== 'big' || Math.abs(at) > 13) trim.pole(0.04, 1.1, at, high, s * (m.z - 0.3), GREY); }
  // Water left standing and stains.
  const puddles = Array.from({ length: 22 }, () => {
    const r = m.x * (0.03 + rnd() * 0.08), x = (rnd() - 0.5) * 1.7 * m.x, z = (rnd() - 0.5) * 1.7 * m.z;
    const blot = new THREE.CircleGeometry(r, 18), b = blot.attributes.position!; for (let k = 1; k < b.count; k++) { const w = 0.55 + 0.9 * wave(k % 18 * 0.9, x); b.setXY(k, b.getX(k) * w, b.getY(k) * w); }
    return blot.rotateX(-Math.PI / 2).scale(1, 1, 0.45 + rnd() * 0.6).rotateY(rnd() * 3).translate(size === 'big' ? Math.sign(x || 1) * Math.max(Math.abs(x), 12 + r) : x, high + 0.03 + rnd() * 0.02, z);
  });
  const pad = new THREE.Mesh(mergeGeometries(g), concrete); pad.castShadow = pad.receiveShadow = true;
  return [pad, trim.mesh(painted), new THREE.Mesh(mergeGeometries(puddles), wet)];
}

/** Buildings, roads and what else is on the headland, and which spots they take up. */
export function camp(size: Size): { group: THREE.Group; taken: Keep } {
  const s = CAMP[size], m = MOUNDS[size], near = new Heap(), roads = new Heap(), rnd = dice(19), used: [number, number, number][] = [];
  const claim = (x: number, z: number, r: number) => used.push([x, z, r]);
  const lawn = (x: number, z: number, r: number) => { roads.add(new THREE.CircleGeometry(r, 32).rotateX(-Math.PI / 2).translate(x, 0.07, z), GRASS); };
  /** A road along a smooth line, with a paler verge under it. */
  const road = (wide: number, points: [number, number][]) => {
    const line = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z))), n = Math.ceil(line.getLength() / 5), p = line.getSpacedPoints(n);
    for (const [w, y, color] of [[wide + 2.4, 0.04, VERGE], [wide, 0.09, ROAD], [0.35, 0.11, VERGE]] as [number, number, Color][]) {
      const pos: number[] = [], ix: number[] = [];
      p.forEach((q, i) => { const t = line.getTangentAt(i / n); pos.push(q.x - t.z * w / 2, y, q.z + t.x * w / 2, q.x + t.z * w / 2, y, q.z - t.x * w / 2); if (i < n) ix.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 2, i * 2 + 3, i * 2 + 1); });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals(); roads.add(g, color);
    }
    p.forEach(q => claim(q.x, q.z, wide));
    return p;
  };
  /** An arched hangar: a low vault with a door in its near end. */
  const hangar = (x: number, z: number, turn: number, half: number, long: number, roof: Color, green = false) => {
    const high = half * 0.52, put = (g: THREE.BufferGeometry, color: Color) => near.add(g.rotateY(turn).translate(x, 0, z), color), vault = (r: number, deep: number) => new THREE.CylinderGeometry(r, r, deep, 22, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, high / half, 1);
    put(vault(half, long), roof);
    /** A band over the roof, this far along it. */
    const rib = (dz: number, wide: number, thick: number, color: Color) => put(new THREE.TorusGeometry(half + thick * 0.3, thick, 4, 22, Math.PI).scale(1, high / half, wide / thick).translate(0, 0, dz), color);
    if (green) {
      // Turf: uneven sods over the whole vault.
      for (let i = 0; i < 260; i++) {
        const a = 0.08 + rnd() * 2.98, dz = (rnd() - 0.5) * (long - 2), r = 0.7 + rnd() * 1.3, l = 0.7 + rnd() * 0.8;
        put(new THREE.OctahedronGeometry(r).scale(1, 0.4, 1).rotateZ(a - Math.PI / 2).translate(Math.cos(a) * half, Math.sin(a) * high, dz), [GRASS[0] * l * (0.8 + rnd() * 0.7), GRASS[1] * l, GRASS[2] * l]);
      }
    } else for (let i = 1; i < 8; i++) rib((i / 8 - 0.5) * long, 0.5, 0.35, GREY);
    for (const e of [-1, 1]) {
      rib(e * long / 2, 1.3, 0.9, WHITE);
      // A glass front with its frame, and the great door.
      const face = e * (long / 2 - 0.4);
      put(new THREE.CircleGeometry(half, 22, 0, Math.PI).rotateY(e < 0 ? Math.PI : 0).scale(1, high / half, 1).translate(0, 0, face), GLASS);
      for (let i = -4; i <= 4; i++) { const dx = i * half / 4.6, top = high * Math.sqrt(1 - (dx / half) ** 2); put(new THREE.BoxGeometry(0.3, top, 0.2).translate(dx, top / 2, face + e * 0.15), WHITE); }
      put(new THREE.BoxGeometry(half * 1.8, 0.45, 0.3).translate(0, high * 0.6, face + e * 0.15), WHITE);
      put(new THREE.BoxGeometry(half * 0.95, high * 0.56, 0.5).translate(0, high * 0.28, face + e * 0.2), DARK);
      for (const dx of [-1, 1]) put(new THREE.BoxGeometry(half * 0.32, high * 0.55, 0.3).translate(dx * half * 0.63, high * 0.27, face + e * 0.25), GREY);
    }
    for (const e of [-1, 1]) put(new THREE.BoxGeometry(1.6, high * 0.3, long + 2).translate(e * half, high * 0.15, 0), WHITE);
    near.add(new THREE.BoxGeometry(half * 2.6, 0.1, long + 26).rotateY(turn).translate(x, 0.06, z), VERGE);
    claim(x, z, Math.max(half, long / 2) + 14);
  };
  const block = (x: number, z: number, turn: number, w: number, h: number, d: number) => {
    near.box(w, h, d, x, h / 2, z, WHITE, turn); near.box(w + 0.6, 0.35, d + 0.6, x, h + 0.17, z, GREY, turn); near.box(w + 0.1, h * 0.22, d + 0.1, x, h * 0.6, z, GLASS, turn);
    for (let i = 0; i < 3; i++) near.box(1.2, 0.8, 1.2, x + (rnd() - 0.5) * w * 0.6, h + 0.75, z + (rnd() - 0.5) * d * 0.5, GREY, turn);
    claim(x, z, Math.max(w, d) / 2 + 6);
  };
  const truck = (x: number, z: number, turn: number, body: Color) => {
    const put = (w: number, h: number, d: number, dx: number, y: number, dz: number, c: Color) => near.add(new THREE.BoxGeometry(w, h, d).translate(dx, y, dz).rotateY(turn).translate(x, 0, z), c);
    put(2.4, 1.9, 2, 0, 1.6, 2.6, body); put(2.45, 0.7, 0.1, 0, 2, 3.62, GLASS); put(2.5, 2.2, 4.6, 0, 1.9, -0.9, WHITE); put(2.2, 0.5, 7, 0, 0.75, 0, DARK);
    for (const wz of [-2.4, -0.9, 2.5]) put(2.7, 0.95, 0.95, 0, 0.48, wz, DARK);
  };
  const at = (x: number, z: number): [number, number] => [x * s, z * s];

  // Roads: a loop behind the pad, round two lawns to the hangars, and off into the hills.
  const gate = m.z + m.high * 6;
  road(7, [[-m.x * 0.7, gate - 2], [-m.x * 0.8, gate + 14 * s + 5], at(-130, 165), at(-165, 128), at(-150, 82), at(-140, 46), at(-150, 8), at(-240, 10), at(-380, -40), at(-520, -30)]);
  road(6, [[-m.x * 0.8, gate + 14 * s + 5], at(0, 168), at(70, 150), at(112, 96), at(100, 20), [m.x + m.spread + 10, -8]]);
  road(6, [at(-130, 165), at(-105, 235), at(-140, 330), at(-260, 390), at(-350, 540)]);
  for (const [x, z, r] of [[-58, 132, 24], [42, 128, 17]] as const) { lawn(x * s, z * s, r * s); road(5 * Math.max(s, 0.7), Array.from({ length: 13 }, (_, i) => [x * s + Math.cos(i / 12 * 6.2832) * (r * s + 3), z * s + Math.sin(i / 12 * 6.2832) * (r * s + 3)] as [number, number])); }
  hangar(...at(-188, 112), 1.85, 24 * (0.5 + s * 0.5), 46 * (0.5 + s * 0.5), [0.5, 0.53, 0.55]);
  hangar(...at(-122, 222), 2.5, 22 * (0.5 + s * 0.5), 42 * (0.5 + s * 0.5), GRASS, true);
  hangar(...at(48, 215), 3.3, 13 * (0.5 + s * 0.5), 26 * (0.5 + s * 0.5), WHITE);

  // Two tanks lying on saddles in a railed yard beside the tower, and standing ones by the hangars.
  const tx = -(m.x + m.spread + 22), tz = 14;
  for (let i = 0; i < 2; i++) {
    const z = tz + (i - 0.5) * 8;
    near.add(new THREE.CapsuleGeometry(2.7, 15, 5, 14).rotateZ(Math.PI / 2).translate(tx, 3.5, z), WHITE);
    for (const e of [-6, 0, 6]) near.box(1, 1.8, 4.4, tx + e, 0.9, z, GREY);
    for (const e of [-5, 5]) near.add(new THREE.TorusGeometry(2.75, 0.12, 4, 14).rotateY(Math.PI / 2).translate(tx + e, 3.5, z), GREY);
    near.box(m.spread + 14, 0.35, 0.35, tx + 11 + (m.spread + 14) / 2, 1.2, z, GREY);
  }
  near.box(30, 0.12, 22, tx, 0.1, tz, VERGE);
  for (const e of [-1, 1]) {
    for (const y of [0.6, 1.15]) { near.box(30, 0.08, 0.08, tx, y, tz + e * 11, WHITE); near.box(0.08, 0.08, 22, tx + e * 15, y, tz, WHITE); }
    for (let i = -5; i <= 5; i++) near.box(0.14, 1.2, 0.14, tx + i * 3, 0.6, tz + e * 11, WHITE);
    for (let i = -3; i <= 3; i++) near.box(0.14, 1.2, 0.14, tx + e * 15, 0.6, tz + i * 3.6, WHITE);
  }
  claim(tx, tz, 21);
  // The tunnel into the hill to the south-west, its road and wing walls.
  {
    const hx = -640, hz = 400, away = Math.hypot(hx, hz), dx = -hx / away, dz = -hz / away;
    let d = 0; while (d < 260 && landAt(hx + dx * d, hz + dz * d) > 1) d += 3;
    const x = hx + dx * d, z = hz + dz * d, turn = Math.atan2(dx, dz), put = (w: number, h: number, deep: number, side: number, y: number, ahead: number, c: Color) => near.add(new THREE.BoxGeometry(w, h, deep).translate(side, y, ahead).rotateY(turn).translate(x, 0, z), c);
    put(24, 3.4, 9, 0, 11.7, -3, VERGE); put(5, 10, 9, -9.5, 5, -3, VERGE); put(5, 10, 9, 9.5, 5, -3, VERGE); put(14, 10, 1, 0, 5, -6, DARK); put(25, 0.7, 10, 0, 13.7, -3, WHITE);
    // Earth heaped over the tunnel, so that it goes into a hill.
    near.add(slope(-13, 13, 8, [20, 20, 4], 0, 14).translate(0, 0, -20).rotateY(turn).translate(x, 0, z), [GRASS[0] * 0.8, GRASS[1] * 0.85, GRASS[2]]);
    for (let i = 0; i < 46; i++) { const side = (rnd() - 0.5) * 40, deep = -12 - rnd() * 18, r = 1.6 + rnd() * 2.2, l = 0.55 + rnd() * 0.5; near.add(new THREE.IcosahedronGeometry(r, 0).translate(side, 14 - Math.max(0, Math.abs(side) - 13) * 0.7, deep).rotateY(turn).translate(x, 0, z), [0.03 * l, 0.07 * l, 0.02 * l]); }
    for (const e of [-1, 1]) for (let i = 0; i < 3; i++) put(1.4, 8 - i * 2.3, 6, e * (12.4 + i * 1.4), (8 - i * 2.3) / 2, 1 + i * 6, VERGE);
    road(8, [at(-240, 10), [x + dx * 90, z + dz * 90], [x + dx * 30, z + dz * 30], [x - dx * 2, z - dz * 2]]);
  }
  for (let i = 0; i < 2; i++) { const [x, z] = at(-205 - i * 4, 165 + i * 20); near.add(new THREE.CylinderGeometry(6, 6, 11, 18).translate(x, 5.5, z), WHITE); near.add(new THREE.SphereGeometry(6, 18, 5, 0, 7, 0, Math.PI / 2).scale(1, 0.3, 1).translate(x, 11, z), WHITE); claim(x, z, 9); }
  block(...at(108, 138), 0.4, 18, 5, 9); block(...at(-188, 40), 0.1, 14, 4.5, 10); block(...at(10, 265), 1.9, 22, 4, 8); block(...at(130, -62), -0.3, 9, 3.6, 7);
  truck(...at(-152, 112), 1.8, WHITE); truck(...at(-96, 190), -0.6, ORANGE); truck(...at(36, 154), 1.6, WHITE); truck(-m.x * 0.7 - 2, gate + 8, 0.15, ORANGE);
  // Lamps along the near road.
  for (const [x, z] of [[-142, 152], [-176, 105], [-108, 38], [-86, 172], [18, 176], [88, 138], [122, 58], [-190, -6]] as const) { const [a, b] = at(x, z); near.pole(0.14, 9, a, 0, b, GREY); near.box(1.1, 0.25, 0.4, a, 9, b, WHITE); }

  const group = new THREE.Group(), built = near.mesh(painted); still(built);
  group.add(built, roads.mesh(flat, false));
  const taken: Keep = (x, z) => used.some(([ux, uz, r]) => Math.hypot(x - ux, z - uz) < r) || Math.abs(x) < m.x + m.spread + 8 && z > -m.z - m.spread - 8 && z < gate + 8;
  return { group, taken };
}

/** How far things this far out have sunk below the flat, m. */
const sunk = (x: number, z: number) => (x * x + z * z) / (2 * EARTH_R);

/** What stands far off: dishes and panels on the hills, the ship and the platform. */
export function farThings(): THREE.Mesh {
  const h = new Heap(), stand = (x: number, z: number) => landAt(x, z) - sunk(x, z);
  for (const [x, z, r] of [[412, 712, 12], [462, 756, 8], [392, 764, 5]] as const) {
    const y = stand(x, z);
    h.box(r * 1.5, r * 0.55, r * 1.2, x, y + r * 0.2, z, WHITE); h.pole(r * 0.16, r * 0.9, x, y + r * 0.4, z, GREY);
    // The dish, tipped up towards the south.
    const tip = (g: THREE.BufferGeometry) => g.rotateX(0.75).rotateY(-0.35).translate(x, y + r * 1.5, z);
    h.add(tip(new THREE.SphereGeometry(r * 1.25, 22, 5, 0, 7, Math.PI - 0.88, 0.88).translate(0, r * 1.05, 0)), WHITE);
    h.add(tip(new THREE.CylinderGeometry(r * 0.04, r * 0.04, r, 5).translate(0, r * 0.3, 0)), GREY);
    h.add(tip(new THREE.SphereGeometry(r * 0.11, 8, 6).translate(0, r * 0.82, 0)), DARK);
  }
  // Rows of solar panels on terraces.
  for (let row = 0; row < 9; row++) for (let i = 0; i < 14; i++) {
    const x = -430 + i * 14.5 + row * 3, z = 800 + row * 13, y = stand(x, z);
    h.add(new THREE.BoxGeometry(13.5, 0.2, 6).rotateX(-0.55).translate(x, y + 2.4, z), CELL);
    h.box(0.25, 2.2, 0.25, x, y + 1.1, z + 0.6, GREY);
    h.box(14.5, 1.2, 1, x, y - 0.3, z - 4.5, VERGE);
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
