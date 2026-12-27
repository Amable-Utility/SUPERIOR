// What stands around the rocket: pad, tower, buildings and plants, life size. The ground itself is drawn by the sky.
import { GROUND } from './outline.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Layout, Site } from '../contract.ts';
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
    const plants: [string, number][] = site.surface === 'coast' ? [['tree', 150], ['shrub', 700]] : site.surface === 'desert_soil' ? [['shrub', 380], ['rock', 160]] : site.surface === 'dry_lakebed' ? [['rock', 60]] : [];
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (const [name, count] of plants) {
      jobs.push(model(`models/scenery/${name}.glb`).then(m => {
        // The kit's plants are bright. Coastal scrub is dull.
        const dull = (c: THREE.Mesh) => { const x = (c.material as THREE.MeshStandardMaterial).clone(); if (name !== 'rock') x.color.multiplyScalar(0.5).lerp(new THREE.Color(0x3a3a20), 0.45); return x; };
        const spots = Array.from({ length: count }, () => {
          const a = rnd() * Math.PI * 2, d = (big ? 150 : 45) + rnd() ** 1.6 * 900;
          return new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * d, low, Math.sin(a) * d), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3().setScalar(0.6 + rnd() * 0.9));
        }).filter(q => !(q.elements[12]! < 0 && Math.abs(q.elements[14]!) < 34));
        for (const c of m.children as THREE.Mesh[]) {
          const many = new THREE.InstancedMesh(name === 'shrub' ? shrub() : c.geometry, dull(c), spots.length);
          spots.forEach((q, i) => many.setMatrixAt(i, q));
          many.frustumCulled = false; g.add(many);
        }
        g.add(patches(spots, name === 'tree' ? 1.2 : 0.75, name === 'tree' ? 5 : 0.7, low, sun));
      }));
    }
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
