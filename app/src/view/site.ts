// What stands around the rocket: pad, tower, buildings and plants, life size. The ground itself is drawn by the sky.
import { GROUND } from './outline.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Layout, Site, Wind } from '../contract.ts';
import { model } from './models.ts';

/** NASA's mobile launcher: its deck is this high, and the hole for the flames is this far west of its middle. */
const DECK_M = 14.6, HOLE_M = 10.3;

const paint = (color: number, metalness = 0, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
const concrete = paint(0x9b978e), dark = paint(0x55524c), red = paint(0xb5341c, 0.2, 0.55), grey = paint(0x7d868c, 0.5, 0.5);

function box(w: number, h: number, d: number, x: number, y: number, z: number) { return new THREE.BoxGeometry(w, h, d).translate(x, y, z); }
function bar(a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const d = b.clone().sub(a), g = new THREE.BoxGeometry(t, d.length(), t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
const mesh = (g: THREE.BufferGeometry[], m: THREE.Material) => { const o = new THREE.Mesh(mergeGeometries(g), m); o.castShadow = o.receiveShadow = true; return o; };

/** A square steel tower of crossed bars, with a floor and an arm at the top. */
function tower(height: number, half: number, reach: number, low: number): THREE.Group {
  const bars: THREE.BufferGeometry[] = [], floors: THREE.BufferGeometry[] = [], n = Math.max(3, Math.round(height / (half * 2.4))), t = half * 0.13;
  const at = (c: number, y: number) => new THREE.Vector3([-half, half, half, -half][c % 4]!, y, [-half, -half, half, half][c % 4]!);
  for (let i = 0; i < n; i++) {
    const y0 = low + height * i / n, y1 = low + height * (i + 1) / n;
    for (let c = 0; c < 4; c++) {
      bars.push(bar(at(c, y0), at(c, y1), t), bar(at(c, y1), at(c + 1, y1), t * 0.7), bar(at(c + (i % 2), y0), at(c + 1 - (i % 2), y1), t * 0.55));
    }
    floors.push(box(half * 2, t * 0.6, half * 2, 0, y1, 0));
  }
  for (const f of [0.55, 0.86]) {
    const y = low + height * f;
    for (const s of [-1, 1]) { bars.push(bar(new THREE.Vector3(-half, y, s * half * 0.35), new THREE.Vector3(-reach, y, s * half * 0.35), t * 0.6), bar(new THREE.Vector3(-half, y - half, s * half * 0.35), new THREE.Vector3(-reach, y, s * half * 0.35), t * 0.5)); }
    floors.push(box(reach - half, t * 0.5, half * 0.8, -(reach + half) / 2, y, 0));
  }
  const g = new THREE.Group();
  g.add(mesh(bars, red), mesh(floors, grey));
  return g;
}

/** Cut the walkway to the capsule loose from the launcher's model, so that it can swing out of the way. */
function freeArm(g: THREE.Group): THREE.Group {
  const arm = new THREE.Group(), pivot = new THREE.Vector3(16.5, 0, 8), v = new THREE.Vector3();
  arm.position.copy(pivot); g.updateMatrixWorld(true);
  const inverse = g.matrixWorld.clone().invert();
  for (const m of g.children.flatMap(c => c.type === 'Group' ? c.children : []) as THREE.Mesh[]) {
    if (!m.isMesh || !m.geometry.index) continue;
    const at = inverse.clone().multiply(m.matrixWorld), p = m.geometry.attributes.position!, ix = m.geometry.index.array, stay: number[] = [], go: number[] = [];
    for (let i = 0; i < ix.length; i += 3) {
      let x = 1e9, low = 1e9, high = -1e9;
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(p, ix[i + k]!).applyMatrix4(at); x = Math.min(x, v.x); low = Math.min(low, v.y); high = Math.max(high, v.y); }
      (x < 14.9 && x > -8 && low > 85 && high < 102 ? go : stay).push(ix[i]!, ix[i + 1]!, ix[i + 2]!);
    }
    if (!go.length) continue;
    const part = m.geometry.clone(), rest = m.geometry.clone(); part.setIndex(go); rest.setIndex(stay); m.geometry = rest;
    const a = new THREE.Mesh(part.applyMatrix4(at).translate(-pivot.x, 0, -pivot.z), m.material); a.castShadow = a.receiveShadow = true; arm.add(a);
  }
  g.add(arm);
  return arm;
}

/** Few flat faces in the size and place of the kit's shrub. */
function shrub(): THREE.BufferGeometry {
  const lump = (r: number, x: number, y: number, z: number, turn: number) => new THREE.IcosahedronGeometry(r, 0).scale(1, 0.8, 1).rotateY(turn).translate(x, y, z);
  return mergeGeometries([lump(0.56, -0.1, 0.26, 0, 0.4), lump(0.4, 0.42, 0.14, 0.2, 1.3)]);
}

/** Soft dark spots under the plants, in place of real shadows. They lean away from the sun, longer for taller things. */
function patches(spots: THREE.Matrix4[], wide: number, tall: number, low: number, sun: { x: number; y: number; z: number }): THREE.InstancedMesh {
  const n = 32, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d[(y * n + x) * 4 + 3] = 255 * Math.max(0, 1 - Math.hypot(x - 15.5, y - 15.5) / 15.5) ** 0.8;
  const map = new THREE.DataTexture(d, n, n); map.magFilter = map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
  const flat = Math.hypot(sun.x, sun.z) || 1, long = Math.min(3, tall * flat / Math.max(sun.y, 0.2)), turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-sun.x, -sun.z));
  const g = new THREE.PlaneGeometry(wide * 2.5, wide * 2.5 + long).rotateX(-Math.PI / 2).translate(0, 0, long / 2);
  const many = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.5, depthWrite: false }), spots.length);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  spots.forEach((m, i) => { m.decompose(p, q, s); p.y = low + 0.05; many.setMatrixAt(i, new THREE.Matrix4().compose(p, turn, s)); });
  many.frustumCulled = false; many.renderOrder = 1;
  return many;
}

/** Plants and rocks from `from` metres outwards, denser near the middle. */
function plant(g: THREE.Group, surface: string, low: number, sun: { x: number; y: number; z: number }, from: number, reach: number, more: number, shrubs = true): Promise<unknown>[] {
  const plants: [string, number][] = surface === 'coast' ? [['tree', 150], ['shrub', 700]] : surface === 'desert_soil' ? [['shrub', 380], ['rock', 160]] : surface === 'dry_lakebed' ? [['rock', 60]] : [];
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  return plants.filter(([name]) => shrubs || name !== 'shrub').map(([name, count]) => model(`models/scenery/${name}.glb`).then(m => {
    // The kit's plants are bright. Coastal scrub is dull.
    const dull = (c: THREE.Mesh) => { const x = (c.material as THREE.MeshStandardMaterial).clone(); if (name !== 'rock') x.color.multiplyScalar(0.5).lerp(new THREE.Color(0x3a3a20), 0.45); return x; };
    const spots = Array.from({ length: Math.round(count * more) }, () => {
      const a = rnd() * Math.PI * 2, d = from + (name === 'tree' && from < 40 ? from : 0) + rnd() ** 1.6 * reach;
      return new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * d, low, Math.sin(a) * d), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3().setScalar(0.6 + rnd() * 0.9));
    }).filter(q => !(q.elements[12]! < 0 && Math.abs(q.elements[14]!) < 34 && from > 40));
    for (const c of m.children as THREE.Mesh[]) {
      const many = new THREE.InstancedMesh(name === 'shrub' ? shrub() : c.geometry, dull(c), spots.length);
      spots.forEach((q, i) => many.setMatrixAt(i, q));
      many.frustumCulled = false; g.add(many);
    }
    g.add(patches(spots, name === 'tree' ? 1.2 : 0.75, name === 'tree' ? 5 : 0.7, low, sun));
  }));
}

/** Leaves or grass painted on a small picture with holes. */
function leaves(kind: 'bush' | 'grass', dry: boolean): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!;
  let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, tint = (l: number) => dry ? `hsl(${46 + rnd() * 14} ${24 + rnd() * 12}% ${l + 12}%)` : `hsl(${72 + rnd() * 26} ${34 + rnd() * 16}% ${l}%)`;
  if (kind === 'grass') for (let i = 0; i < 70; i++) {
    const at = 20 + rnd() * 216, tall = 90 + rnd() * 150, lean = (rnd() - 0.5) * 110;
    x.strokeStyle = tint(24 + rnd() * 12); x.lineWidth = 3 + rnd() * 4; x.beginPath(); x.moveTo(at, 256); x.quadraticCurveTo(at, 256 - tall * 0.6, at + lean, 256 - tall); x.stroke();
  } else {
    x.strokeStyle = '#3d3324'; for (let i = 0; i < 16; i++) { x.lineWidth = 2 + rnd() * 4; x.beginPath(); x.moveTo(128, 256); x.quadraticCurveTo(128 + (rnd() - 0.5) * 80, 190, 128 + (rnd() - 0.5) * 190, 70 + rnd() * 110); x.stroke(); }
    for (let i = 0; i < 1500; i++) {
      const a = Math.PI * (1 + rnd()), r = Math.sqrt(rnd()) * (96 + 26 * Math.sin(a * 7)), px = 128 + Math.cos(a) * r, py = 206 + Math.sin(a) * r * 1.35 + rnd() * 34;
      // Lighter towards the top, where the sun is.
      x.fillStyle = tint(10 + (1 - py / 256) * 22 + rnd() * 9); x.save(); x.translate(px, py); x.rotate(rnd() * 7); x.beginPath(); x.ellipse(0, 0, 3 + rnd() * 6, 2 + rnd() * 2.4, 0, 0, 7); x.fill(); x.restore();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
/** Many bunches of crossed pictures, a few faces each. */
function bunches(kind: 'bush' | 'grass', dry: boolean, count: number, from: number, reach: number, sun: { x: number; y: number; z: number }): THREE.Object3D[] {
  const sheets = kind === 'bush' ? 4 : 2, wide = kind === 'bush' ? 1.5 : 0.3, tall = kind === 'bush' ? 1.15 : 0.1;
  const g = mergeGeometries(Array.from({ length: sheets * 2 }, (_, i) => new THREE.PlaneGeometry(wide, tall).translate(0, tall / 2 - tall * 0.03, 0).rotateY(i * Math.PI / sheets)));
  // Each sheet has two faces, and all are lit from above like the ground, not like upright boards.
  const n = g.attributes.normal!; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map: leaves(kind, dry), alphaTest: 0.45, roughness: 1 }), count);
  let seed = 23; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const spots = Array.from({ length: count }, () => { const a = rnd() * 7, d = from + rnd() ** 1.5 * reach, k = 0.6 + rnd() * 0.8; return new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(k, k * (0.75 + rnd() * 0.5), k)); });
  spots.forEach((q, i) => m.setMatrixAt(i, q)); m.frustumCulled = false;
  return kind === 'bush' ? [m, patches(spots, 0.8, 0.9, 0, sun)] : [m];
}

/** The cloth disc a drone starts from, 1.5 m across. */
function mat(): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d')!;
  x.fillStyle = '#e24a0c'; x.beginPath(); x.arc(256, 256, 256, 0, 7); x.fill();
  x.strokeStyle = '#f4f2ee'; x.lineWidth = 16; x.beginPath(); x.arc(256, 256, 222, 0, 7); x.stroke();
  x.lineWidth = 34; x.beginPath(); x.moveTo(190, 160); x.lineTo(190, 352); x.moveTo(322, 160); x.lineTo(322, 352); x.moveTo(190, 256); x.lineTo(322, 256); x.stroke();
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.CircleGeometry(0.75, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 })); m.position.y = 0.004; m.receiveShadow = true;
  return m;
}

/** Which way the wind blows near the ground, degrees clockwise from north, and how far the windsock hangs down (as in assets/environment/wind.json). */
const SOCK: Record<Wind, [number, number]> = { calm: [45, 1.4], light: [45, 0.75], jet_stream: [70, 0.1] };

/** An open field to fly the drone in. Heights are from the ground. */
export class Field {
  readonly group = new THREE.Group();
  private key = ''; private turnNo = 0; private sock: THREE.Object3D | null = null; private wind: Wind = 'light';
  private shadow = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.5 }));
  constructor() { this.shadow.receiveShadow = true; this.shadow.position.y = 0.002; }
  /** Turns the windsock with the wind and lets it hang when there is little. */
  blow(wind: Wind) {
    this.wind = wind; if (!this.sock) return;
    const [to, droop] = SOCK[wind], c = Math.cos(droop), n = Math.sin(droop), y = 5.64;
    this.sock.rotation.y = Math.PI / 2 - to * Math.PI / 180;
    // Everything but the pole turns about the top of the pole.
    this.sock.traverse(o => { if (!(o instanceof THREE.Mesh)) return; o.geometry.computeBoundingBox(); if (o.geometry.boundingBox!.min.y > 1) { o.rotation.z = -droop; o.position.set(-n * y, y - c * y, 0); } });
  }
  async set(site: Site, sun: { x: number; y: number; z: number }) {
    if (site.surface === this.key) return; this.key = site.surface;
    const mine = ++this.turnNo, g = new THREE.Group(), jobs: Promise<unknown>[] = plant(g, site.surface, 0, sun, 11, 420, 1.3, false), dry = site.surface !== 'coast';
    if (site.surface !== 'dry_lakebed') g.add(...bunches('bush', dry, dry ? 420 : 760, 9, 400, sun), ...bunches('grass', dry, dry ? 900 : 5200, 1.1, 85, sun));
    const put = async (path: string, x: number, z: number, turn = 0) => { const m = await model(path); m.position.set(x, 0, z); m.rotation.y = turn; g.add(m); return m; };
    jobs.push(put('models/scenery/windsock.glb', 7, -8).then(m => { if (mine === this.turnNo) { this.sock = m; this.blow(this.wind); } }), put('models/scenery/hangar.glb', -46, -66, 0.6), put('models/scenery/ground_station.glb', 38, -52, 0.4));
    // Pairs of cones every so far to the north, to judge distance by.
    const cones = [10, 20, 40, 80, 160].flatMap(d => [-2.5, 2.5].map(x => new THREE.ConeGeometry(0.15, 0.5, 16).translate(x, 0.25, -d)));
    g.add(new THREE.Mesh(mergeGeometries(cones), paint(0xe24a0c)), mat());
    try { await Promise.all(jobs); } catch (e) { this.key = ''; throw e; }
    if (mine !== this.turnNo) return;
    this.group.clear(); this.group.add(g, this.shadow);
  }
}

export class Place {
  version = 0;
  /** The walkway to the capsule, if this pad has one. */
  arm: THREE.Group | null = null;
  readonly group = new THREE.Group();
  /** Height of the ground, from the rocket's tail. */
  ground_y = 0;
  private key = '';
  private turnNo = 0;
  private shadow: THREE.Mesh;

  constructor() {
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.55 }));
    this.shadow.receiveShadow = true;
  }

  async set(site: Site, layout: Layout, sun: { x: number; y: number; z: number }) {
    const wide = layout.diameter_m, big = wide > 5, mid = !big && wide > 1;
    const key = [site.id, big ? 'big' : mid ? Math.round(layout.length_m / 4) + '/' + wide : 'small'].join();
    if (key === this.key) return;
    this.key = key; this.arm = null;
    const mine = ++this.turnNo, g = new THREE.Group();
    const put = async (path: string, x: number, y: number, z: number, turn = 0) => {
      const m = await model(path); m.position.set(x, y, z); m.rotation.y = turn; g.add(m); return m;
    };
    const jobs: Promise<unknown>[] = [];
    let low: number;
    if (big) {
      low = -DECK_M - 2;
      jobs.push(put('nasa/mobile_launcher.glb', HOLE_M, -DECK_M, 0).then(() => { const a = freeArm(g); if (mine === this.turnNo) this.arm = a; }));
      // The concrete hill of the pad, with a trench for the flames running north to south.
      const h = 2, side = (s: number) => box(62, h, 130, HOLE_M + s * 42 - 10.3, low + h / 2, 0);
      g.add(mesh([side(-1), side(1), box(190, 0.3, 190, 0, low + 0.16, 0)], concrete), mesh([box(22, 0.1, 130, 0, low + 0.4, 0)], dark));
    } else if (mid) {
      low = -Math.max(1.6, wide * 0.9) - layout.engines.reduce((a, e) => Math.max(a, e.stage === layout.stages.length - 1 ? e.part.overhang_m ?? 0 : 0), 0);
      const r = wide * 0.62, legs = [0, 1, 2, 3].map(i => box(wide * 0.16, -low, wide * 0.16, Math.cos(i * Math.PI / 2 + Math.PI / 4) * r, low / 2, Math.sin(i * Math.PI / 2 + Math.PI / 4) * r));
      const ring = new THREE.TorusGeometry(r, wide * 0.08, 8, 40).rotateX(Math.PI / 2).translate(0, -wide * 0.1, 0);
      g.add(mesh(legs, grey), mesh([ring], grey), mesh([box(60, 0.3, 60, 0, low + 0.16, 0)], concrete), mesh([box(wide * 1.6, 0.05, wide * 8, 0, low + 0.34, 0)], dark));
      const half = Math.max(1.1, wide * 0.55), t = tower(layout.length_m * 0.98 - low, half, wide * 1.4 + half, low);
      t.position.x = wide * 2.1 + half; g.add(t);
    } else {
      low = -1;
      jobs.push(put('models/scenery/launch_pad.glb', 0, low, 0, -Math.PI / 4), put('models/scenery/windsock.glb', 9, low, 6));
    }
    // Buildings: on the coast at their real distance, elsewhere a small camp.
    if (site.surface === 'coast') jobs.push(put('nasa/vab.glb', -5000, low, 180, Math.PI / 2));
    else if (site.surface !== 'concrete') jobs.push(put('models/scenery/hangar.glb', -70, low, -50, 0.9), put('models/scenery/ground_station.glb', 46, low, -42, 0.4));
    jobs.push(...plant(g, site.surface, low, sun, big ? 150 : 45, 900, 1));
    await Promise.all(jobs);
    if (mine !== this.turnNo) return;
    this.ground_y = low;
    this.group.clear(); this.version++;
    // The tower and the pad cast real shadows, plants and far buildings do not.
    g.traverse(o => { if (o.castShadow && !(o instanceof THREE.InstancedMesh) && Math.abs(o.getWorldPosition(new THREE.Vector3()).x) < 300) o.layers.enable(GROUND); });
    this.shadow.position.y = low + 0.02;
    this.group.add(g, this.shadow);
  }
}
