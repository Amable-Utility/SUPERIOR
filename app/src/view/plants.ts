// Trees, bushes, rocks and grass, all grown from numbers: a few shapes of each, three levels of detail, and wind.
// The crowns of leaves are in canopy.ts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Site } from '../contract.ts';
import { TREES, dice, spotsAt, type Spot, type Tree } from '../field.ts';
import { chart, meadow, type Floor } from './grass.ts';
import { undergrowth } from './herbs.ts';
import { canopy, glow, lobed, round, spire } from './canopy.ts';
import { STILL } from './shade.ts';
import { Coat, dress, skin } from './surface.ts';

type Picture = 'leaf' | 'frond';
/** Leaves or grass painted on a small picture with holes. The strip on the left is bark. */
function paint(kind: Picture, dry: boolean): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!, rnd = dice(11);
  // Fronds are painted as dark as real ones are; the sprigs are darkened by their material.
  const green = kind === 'frond' ? 0.9 : 1.35, tint = (l: number) => dry ? `hsl(${36 + rnd() * 16} ${22 + rnd() * 10}% ${l * 0.9 + (kind === 'frond' ? 3 : 10)}%)` : `hsl(${72 + rnd() * 26} ${34 + rnd() * 16}% ${l * green + 3}%)`;
  const leaf = (px: number, py: number, a: number, b: number, l: number) => { x.fillStyle = tint(l); x.save(); x.translate(px, py); x.rotate(rnd() * 7); x.beginPath(); x.ellipse(0, 0, a, b, 0, 0, 7); x.fill(); x.restore(); };
  const line = (l: number, w: number, ...p: [number, number][]) => { x.strokeStyle = tint(l); x.lineWidth = w; x.beginPath(); x.moveTo(...p[0]!); if (p.length > 2) x.quadraticCurveTo(...p[1]!, ...p[2]!); else x.lineTo(...p[1]!); x.stroke(); };
  if (kind === 'leaf') for (let i = 0; i < 900; i++) { const a = rnd() * 7, r = Math.sqrt(rnd()) * (86 + 18 * Math.sin(a * 5)); leaf(146 + Math.cos(a) * r, 128 + Math.sin(a) * r, 4 + rnd() * 6, 2.5 + rnd() * 2.5, 13 + rnd() * 16); }
  else { line(30, 5, [146, 256], [146, 0]); for (let i = 0; i < 150; i++) { const y = 246 - i / 150 * 236, w = 98 * Math.sin(Math.PI * Math.min(1, 0.22 + i / 150 * 0.72)); for (const s of [-1, 1]) line(18 + rnd() * 14, 3.4, [146, y], [146 + s * w * 0.6, y - 16], [146 + s * w, y + 4 + rnd() * 14]); } }
  x.fillStyle = '#5a4a3a'; x.fillRect(0, 0, 28, 256); for (let i = 0; i < 260; i++) { x.fillStyle = `hsl(28 ${12 + rnd() * 12}% ${14 + rnd() * 26}%)`; x.fillRect(rnd() * 26, rnd() * 256, 1 + rnd() * 3, 6 + rnd() * 26); }
  x.fillStyle = '#5a4a3a'; x.clearRect(28, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const kept = new Map<string, THREE.MeshStandardMaterial>();
export function material(kind: Picture, dry: boolean, extra: { sway?: number }) {
  const key = kind + dry; let m = kept.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ map: paint(kind, dry), alphaTest: kind === 'frond' ? 0.55 : 0.4, roughness: 0.95, side: THREE.DoubleSide }); dress(m, extra); kept.set(key, m); }
  return m;
}

/** A flat picture. `out` is where light should think it faces, `up` the way its top points. */
export class Cards {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private ix: number[] = [];
  quad(a: THREE.Vector3[], n: THREE.Vector3[], uv: [number, number][]) { const k = this.pos.length / 3; a.forEach((p, i) => { this.pos.push(p.x, p.y, p.z); this.nor.push(n[i]!.x, n[i]!.y, n[i]!.z); this.uv.push(...uv[i]!); }); this.ix.push(k, k + 1, k + 2, k, k + 2, k + 3); }
  leaf(at: THREE.Vector3, size: number, middle: THREE.Vector3, rnd: () => number) {
    const side = new THREE.Vector3(rnd() - 0.5, (rnd() - 0.5) * 0.7, rnd() - 0.5).normalize(), up = new THREE.Vector3(rnd() - 0.5, rnd() + 0.2, rnd() - 0.5).cross(side).normalize(), h = size / 2;
    const a = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => at.clone().addScaledVector(side, x!).addScaledVector(up, y!));
    this.quad(a, a.map(p => p.clone().sub(middle).add(new THREE.Vector3(0, size * 0.5, 0)).normalize()), [[0.15, 0], [1, 0], [1, 1], [0.15, 1]]);
  }
  trunk(points: THREE.Vector3[], radii: number[], sides: number) {
    for (let s = 0; s < points.length - 1; s++) for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2, b = (i + 1) / sides * Math.PI * 2, n = [a, b, b, a].map(t => new THREE.Vector3(Math.cos(t), 0, Math.sin(t)));
      this.quad([0, 0, 1, 1].map((e, j) => points[s + e]!.clone().addScaledVector(n[j]!, radii[s + e]!)), n, [[i / sides * 0.09 + 0.005, s * 0.5], [(i + 1) / sides * 0.09 + 0.005, s * 0.5], [(i + 1) / sides * 0.09 + 0.005, s * 0.5 + 0.5], [i / sides * 0.09 + 0.005, s * 0.5 + 0.5]]);
    }
  }
  done() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setIndex(this.ix); return g; }
}
const p3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One tree of size 1. `level` 0 is for close up, 2 for far away. It stays inside the shape that the drone can hit. */
export function tree(kind: Tree, level: number, shape = 0): THREE.BufferGeometry {
  const c = new Cards(), rnd = dice(41 + kind.length * 7), [low, high, wide] = TREES[kind].crown, r = TREES[kind].trunk[2] * 0.75, sides = [7, 5, 3][level]!;
  if (kind === 'palm') {
    const bend = [0, 0.05, 0.16, 0.2]; c.trunk(bend.map((b, i) => p3(b, i / 3 * 3.95, 0)), [r * 1.15, r * 0.85, r * 0.8, r], sides);
    const n = [15, 11, 9][level]!, parts = [4, 2, 2][level]!, top = p3(0.2, 3.95, 0);
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996, lift = 1.35 - i / n * 2.0 + (rnd() - 0.5) * 0.7, long = wide * (0.72 + rnd() * 0.55), out = p3(Math.cos(a), 0, Math.sin(a)), side = p3(-Math.sin(a), 0, Math.cos(a)), half = 0.17 + 0.05 * level;
      const at = (t: number) => top.clone().addScaledVector(out, long * t * (1 - 0.12 * t)).add(p3(0, long * (lift * t - 1.05 * t * t), 0));
      for (let s = 0; s < parts; s++) { const t0 = s / parts, t1 = (s + 1) / parts, e = [at(t0), at(t0), at(t1), at(t1)].map((p, j) => p.addScaledVector(side, (j === 0 || j === 3 ? -1 : 1) * half * (0.45 + 0.75 * Math.sin(Math.PI * Math.min(0.92, 0.12 + (j < 2 ? t0 : t1) * 0.8))))); c.quad(e, e.map(p => p.clone().sub(top).add(p3(0, 0.6, 0)).normalize().addScaledVector(side, i % 2 ? 0.55 : -0.55).normalize()), [[0.15, t0], [1, t0], [1, t1], [0.15, t1]]); }
    }
    return c.done();
  }
  // Only the trunk: the crown is its own mesh.
  if (kind === 'pine') c.trunk([p3(0, 0, 0), p3(0.04, low, 0.03), p3(0, high * 0.6, 0)], [r * 1.2, r * 0.8, r * 0.4], sides);
  else {
    if (level === 2) c.trunk([p3(0, 0, 0), p3(0.05, 2.1, 0)], [r * 1.3, r * 0.8], sides); else c.trunk([p3(0, 0, 0), p3(0.08, 1, 0.05), p3(0.05, 2.1, 0)], [r * 1.3, r, r * 0.8], sides);
    if (level === 0) for (let i = 0; i < 4; i++) { const a = i * 1.7 + 0.4 + shape; c.trunk([p3(0.06, 1.4 + i * 0.12, 0), p3(Math.cos(a) * 0.9, 2.5 + i * 0.1, Math.sin(a) * 0.9)], [r * 0.5, 0.03], 4); }
  }
  return c.done();
}
/** The leaves of a broad tree or a fir of size 1: two shapes of each broad one. */
export function crown(kind: Tree, level: number, shape: number): THREE.BufferGeometry {
  const [low, high, wide] = TREES[kind].crown;
  if (kind === 'pine') return spire(low, high, wide, [6, 4, 3][level]!, [16, 12, 8][level]!, 0.8, 5);
  return round(low + (shape ? 0 : 0.15), high - (shape ? 0 : 0.3), wide * (shape ? 0.86 : 1), [6, 5, 3][level]!, level ? 0 : 1, 0.8, 3 + shape * 4, level === 2);
}

/** Loose bunches of leaves standing out of a broad crown: they break its outline close up. */
export function sprigs(level: number, shape: number): THREE.BufferGeometry {
  const c = new Cards(), rnd = dice(211 + shape * 31), [low, high, wide] = TREES.oak.crown, mid = p3(0, low + (high - low) * 0.45, 0), n = [44, 12][level]!;
  for (let i = 0; i < n; i++) {
    const h = 0.95 - (i + 0.5) / n * 1.45, a = i * 2.39996 + rnd(), side = Math.sqrt(1 - h * h), out = 0.84 + rnd() * 0.2;
    c.leaf(p3(Math.cos(a) * side * wide * out, mid.y + h * (high - low) * 0.52 * out, Math.sin(a) * side * wide * out), [0.75, 1.15][level]! * (0.75 + rnd() * 0.5), mid, rnd);
  }
  // A few boughs hang below the crown, down beside the trunk.
  if (level === 0) for (let i = 0; i < 6; i++) { const a = i * 2.39996 + rnd(), out = wide * (0.3 + rnd() * 0.4); c.leaf(p3(Math.cos(a) * out, low - 0.05 - rnd() * 0.45, Math.sin(a) * out), 0.5 + rnd() * 0.35, mid, rnd); }
  return c.done();
}
let sprigLeaves: THREE.MeshStandardMaterial[] = [];
export function sprigMaterial(dry: boolean): THREE.MeshStandardMaterial {
  let m = sprigLeaves[+dry];
  if (!m) {
    m = sprigLeaves[+dry] = new THREE.MeshStandardMaterial({ map: paint('leaf', dry), alphaTest: 0.4, roughness: 1, side: THREE.DoubleSide, color: 0x929e8a }); dress(m, { sway: 0.012, fuzz: 0.4 });
    const inner = m.onBeforeCompile, name = m.customProgramCacheKey(), mine = m;
    m.onBeforeCompile = (s, r) => { inner.call(mine, s, r); glow(s); }; m.customProgramCacheKey = () => name + ' sprig';
  }
  return m;
}

/** A weathered boulder of size 1, about 1.7 m wide and 0.9 m high. */
export function rock(shape: number, level: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, [3, 1, 0][level]!), p = g.attributes.position!, v = p3(0, 0, 0), rnd = dice(91 + shape * 13), cuts = Array.from({ length: 9 }, () => ({ n: p3(rnd() - 0.5, rnd() * 0.8 - 0.2, rnd() - 0.5).normalize(), d: 0.62 + rnd() * 0.3 }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Broken faces: cut off what sticks out beyond a few planes, then roughen.
    for (const c of cuts) { const over = v.dot(c.n) - c.d; if (over > 0) v.addScaledVector(c.n, -over * 0.92); }
    v.multiplyScalar(1 + 0.05 * Math.sin(v.x * 9 + shape) * Math.sin(v.y * 11 + 2) * Math.sin(v.z * 8 + 1));
    p.setXYZ(i, v.x * 0.92, Math.min(v.y * 0.66 + 0.24, 0.89), v.z * 0.86);
  }
  g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}
export const stone = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.24, 0.195, 0.155), roughness: 0.95 }); dress(stone, { look: [Coat.soil, 1.6, 1] });
/** Things with holes would throw square shadows, so plain lumps do it for them. */
const lump = new THREE.MeshBasicMaterial();
function shadow(kind: string): THREE.BufferGeometry {
  if (!(kind in TREES)) return new THREE.IcosahedronGeometry(1, 1).scale(0.85, 0.6, 0.8).translate(0, 0.2, 0);
  const { crown: [low, high, wide, narrow], trunk } = TREES[kind as Tree], plain = (g: THREE.BufferGeometry) => { const x = g.index ? g.toNonIndexed() : g; x.deleteAttribute('uv'); return x; };
  const leaves = kind === 'pine' ? new THREE.CylinderGeometry(narrow * 0.7, wide * 0.85, high - low, 9).translate(0, (low + high) / 2, 0) : new THREE.IcosahedronGeometry(1, 0).scale(wide * 0.95, (high - low) / 2, wide * 0.85).translate(0, (low + high) / 2, 0);
  return mergeGeometries([plain(leaves), plain(new THREE.CylinderGeometry(trunk[2], trunk[2], high * 0.7, 5).translate(0, high * 0.35, 0))]);
}

/** Many of the same thing. Which level each one gets follows from its distance to the camera. */
export class Crowd {
  readonly levels: THREE.InstancedMesh[]; private at: THREE.Matrix4[]; private tint: THREE.Color[];
  private spots: Spot[]; private edges: [number, number]; private drop: boolean;
  /** `drop`: beyond the last shape there is nothing at all. */
  constructor(g: THREE.Group, kind: string | null, shapes: THREE.BufferGeometry[], m: THREE.Material, spots: Spot[], low: number, edges: [number, number], drop = false) {
    const rnd = dice(5 + spots.length), tall = dice(9 + spots.length); this.spots = spots; this.edges = edges; this.drop = drop;
    this.at = spots.map(p => new THREE.Matrix4().compose(p3(p.x, low + (p.y ?? 0), p.z), new THREE.Quaternion().setFromAxisAngle(p3(0, 1, 0), p.turn), p3(p.size, p.size * ('kind' in p && p.kind ? 0.76 + 0.24 * tall() : 1), p.size)));
    // Some young and yellow, some old and dark.
    this.tint = spots.map(() => { const l = 0.7 + rnd() * 0.55, warm = rnd(); return new THREE.Color(l * (0.8 + warm * 0.55), l, l * (1.15 - warm * 0.5)); });
    this.levels = shapes.map(s => { const x = new THREE.InstancedMesh(s, m, spots.length); x.frustumCulled = false; x.receiveShadow = true; x.count = 0; x.setColorAt(0, this.tint[0]!); return x; });
    g.add(...this.levels);
    if (kind !== null) { const dark = new THREE.InstancedMesh(shadow(kind), lump, spots.length); this.at.forEach((q, i) => dark.setMatrixAt(i, q)); dark.frustumCulled = false; dark.layers.set(STILL); g.add(dark); }
  }
  sort(x: number, y: number, z: number, zoom: number) {
    const n = this.levels.map(() => 0);
    this.spots.forEach((p, i) => { const d = Math.hypot(p.x - x, y, p.z - z) * zoom / p.size, far = d < this.edges[0] ? 0 : d < this.edges[1] ? 1 : 2; if (this.drop && far >= this.levels.length) return; const k = Math.min(far, this.levels.length - 1), m = this.levels[k]!, j = n[k]!++; m.setMatrixAt(j, this.at[i]!); m.setColorAt(j, this.tint[i]!); });
    this.levels.forEach((m, k) => { m.count = n[k]!; m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; });
  }
}

/** Everything that grows or lies around a site. */
export class Grove {
  readonly group = new THREE.Group();
  private crowds: Crowd[] = []; private thinned: [THREE.InstancedMesh, number][] = []; private last = p3(1e9, 0, 0); private lastZoom = 0; private low: number;
  /** The grass around the camera, and where the camera may be for it to lie on the ground. */
  private turf: THREE.Object3D[] = []; private herbs: THREE.Object3D[] = []; private floor: Floor | null; aloft = false; private keep: ((x: number, z: number) => boolean) | null;
  constructor(site: Pick<Site, 'id' | 'surface'>, low: number, from: number, reach: number, more: number, grass: boolean, keep: ((x: number, z: number) => boolean) | null = null, woods: Spot[] = [], floor: Floor | null = null) {
    this.low = low; this.keep = keep; this.floor = floor; const dry = site.surface !== 'coast', g = this.group, spots = spotsAt(site, from, reach, more).map(x => ({ ...x, spots: x.spots.filter(p => keep ? keep(p.x, p.z) : !(p.x < 0 && Math.abs(p.z) < 34 && from > 40)) }));
    // A temperate coast has no palms, and it has woods of its own.
    if (keep) for (const x of spots) if (x.name === 'tree') x.spots = [...x.spots.map(p => p.kind === 'palm' ? { ...p, kind: 'oak' as const } : p), ...woods];
    for (const { name, spots: all } of spots) {
      if (name === 'tree') for (const kind of Object.keys(TREES) as Tree[]) { const mine = all.filter(p => p.kind === kind); if (!mine.length) continue;
        const edges: [number, number] = this.keep ? [22, 70] : [32, 100], wood = material(kind === 'palm' ? 'frond' : 'leaf', dry, { sway: 0.012 });
        // Trunks or fronds, which also cast the shadow; then the crowns, in as many shapes as there are.
        for (let shape = 0; shape < (kind === 'oak' ? 2 : 1); shape++) {
          const some = kind === 'oak' ? mine.filter((_, i) => i % 2 === shape) : mine; if (!some.length) continue;
          this.crowds.push(new Crowd(g, kind, [0, 1, 2].map(k => tree(kind, k, shape)), wood, some, low, edges));
          if (kind !== 'palm') this.crowds.push(new Crowd(g, null, [0, 1, 2].map(k => crown(kind, k, shape)), canopy(dry, 0.012), some, low, edges));
          if (kind === 'oak') this.crowds.push(new Crowd(g, null, [0, 1].map(k => sprigs(k, shape)), sprigMaterial(dry), some, low, edges, true));
        } }
      if (name === 'rock') for (let s = 0; s < 3; s++) this.crowds.push(new Crowd(g, 'rock', [0, 1, 2].map(k => rock(s, k)), stone, all.filter((_, i) => i % 3 === s), low, [12, 34]));
      if (name === 'shrub') for (const m of bushes(dry, all, low)) { g.add(m); this.thinned.push([m as THREE.InstancedMesh, all.length]); }
    }
    if (grass && site.surface !== 'dry_lakebed') { const map = chart(floor); this.turf = meadow(dry, low, floor, 1, map); g.add(...this.turf); if (floor) { this.herbs = undergrowth(low, map); g.add(...this.herbs); } }
  }
  private detail = -1;
  /** `x, y, z`: the camera, in metres from the pad. `zoom`: how much closer things look than to the eye. */
  update(x: number, y: number, z: number, zoom: number) {
    // From high up neither can be told from the ground.
    const high = y - this.low - (this.floor?.(x, z) ?? 0); for (const t of this.turf) t.visible = high < 40; for (const t of this.herbs) t.visible = high < 90;
    const q = skin.uDetail.value;
    if (q === this.detail && Math.hypot(this.last.x - x, this.last.y - y, this.last.z - z) < 6 + Math.abs(y) * 0.04 && Math.abs(zoom / this.lastZoom - 1) < 0.2) return;
    this.detail = q; this.last.set(x, y, z); this.lastZoom = zoom;
    // At the lower quality steps the plainer shapes come closer, and there are fewer bushes.
    // A long lens does not bring all of the woods up to their finest shapes.
    zoom = Math.max(zoom, 0.6) * ([2.6, 1.6, 1][q] ?? 1); for (const [m, all] of this.thinned) m.count = Math.ceil(all * ([0.5, 0.75, 1][q] ?? 1)); for (const c of this.crowds) c.sort(x, y - this.low, z, this.aloft ? zoom * 2.5 : zoom);
  }
}
/** Bushes: a low heap of leaves. */
function bushes(dry: boolean, spots: Spot[], low: number): THREE.Object3D[] {
  const rnd = dice(23), g = lobed([[0, 0.38, 0, 0.62, 0.5], [0.42, 0.28, 0.2, 0.4, 0.36], [-0.3, 0.26, -0.33, 0.42, 0.34]], 1.1, 9, true);
  const m = new THREE.InstancedMesh(g, canopy(dry, 0.03), spots.length); m.frustumCulled = false; m.receiveShadow = true;
  spots.forEach((p, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(p3(p.x, low, p.z), new THREE.Quaternion().setFromAxisAngle(p3(0, 1, 0), p.turn), p3(p.size, p.size * (0.75 + rnd() * 0.5), p.size))); const l = 0.8 + rnd() * 0.6, warm = rnd(); m.setColorAt(i, new THREE.Color(l * (0.85 + warm * 0.5), l, l * (1.1 - warm * 0.4))); });
  const dark = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0).scale(0.6, 0.45, 0.6).translate(0, 0.35, 0), lump, spots.length); dark.instanceMatrix = m.instanceMatrix; dark.frustumCulled = false; dark.layers.set(STILL);
  return [m, dark];
}
