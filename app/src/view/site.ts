// What stands around the rocket: pad, tower, buildings and plants, life size. The ground itself is drawn by the sky.
import { GROUND } from './outline.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Layout, Site, Weather, Wind } from '../contract.ts';
import { FIELD, type Spot } from '../field.ts';
import { coastLand, landAt, padFoot } from './coast.ts';
import { SEA, coastAt } from './coastline.ts';
import { model } from './models.ts';
import { Grove } from './plants.ts';
import { MOUNDS, birds, camp, farThings, mist, mound, vapour, waterfall, type Air, type Size } from './scenery.ts';
import type { Sky } from './sky.ts';
import { GroundShade, STILL, still } from './shade.ts';
import { Coat, blowing, dress } from './surface.ts';

/** Our launch tower: its deck is this high, and the hole for the flames is this far west of its middle. */
const DECK_M = 14.6, HOLE_M = 10.3;

const paint = (color: number, metalness = 0, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
const concrete = paint(0x9b978e), dark = paint(0x55524c), red = paint(0xb5341c, 0.2, 0.55), grey = paint(0x7d868c, 0.5, 0.5);
const cone = paint(0xe24a0c); dress(cone);
dress(concrete, { look: [Coat.concrete, 4, 0.8] }); dress(dark, { look: [Coat.concrete, 4, 0.8] }); dress(red, { look: [Coat.steel, 1.4, 0.5] }); dress(grey, { look: [Coat.steel, 2.2, 0.4] });

function box(w: number, h: number, d: number, x: number, y: number, z: number) { return new THREE.BoxGeometry(w, h, d).translate(x, y, z); }
function bar(a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const d = b.clone().sub(a), g = new THREE.BoxGeometry(t, d.length(), t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
const mesh = (g: THREE.BufferGeometry[], m: THREE.Material) => { const o = new THREE.Mesh(mergeGeometries(g), m); o.castShadow = o.receiveShadow = true; return o; };

/** Marks where a slab lies, so that the ground around it is worn. Never seen itself. */
function footprint(w: number, d: number, y: number, turn = 0) { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).rotateY(turn).translate(0, y, 0), dark); o.layers.set(STILL); return o; }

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

/** The cloth disc a drone starts from, 1.5 m across. */
function mat(): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d')!;
  x.fillStyle = '#e24a0c'; x.beginPath(); x.arc(256, 256, 256, 0, 7); x.fill();
  x.strokeStyle = '#f4f2ee'; x.lineWidth = 16; x.beginPath(); x.arc(256, 256, 222, 0, 7); x.stroke();
  x.lineWidth = 34; x.beginPath(); x.moveTo(190, 160); x.lineTo(190, 352); x.moveTo(322, 160); x.lineTo(322, 352); x.moveTo(190, 256); x.lineTo(322, 256); x.stroke();
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const cloth = new THREE.MeshStandardMaterial({ map, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }); dress(cloth);
  const m = new THREE.Mesh(new THREE.CircleGeometry(0.75, 48).rotateX(-Math.PI / 2), cloth); m.position.y = 0.004; m.receiveShadow = true;
  return m;
}

/** Which way the wind blows near the ground, degrees clockwise from north, and how far the windsock hangs down (as in assets/environment/wind.json). */
const SOCK: Record<Wind, [number, number]> = { calm: [45, 1.4], light: [45, 0.75], jet_stream: [70, 0.1] };

/** How hard it blows near the ground, 0 to 1. */
export const WIND: Record<Wind, number> = { calm: 0.12, light: 0.45, jet_stream: 1 };
/** Lean plants with the wind at the pad. */
export const blow = (wind: Wind, pad: { to: number; hard: number } | null = null) => blowing(pad?.to ?? SOCK[wind][0], pad?.hard ?? WIND[wind]);
/** Measured wind near the ground: where it goes, and how hard it blows. */
export function padWind(w: Weather | null, ground_m: number) { const low = w?.winds.find(r => r[0] >= ground_m); return low ? { to: (low[2] + 180) % 360, hard: Math.min(1, 0.05 + low[1] / 12) } : null; }

/** An open field to fly the drone in. Heights are from the ground. */
export class Field {
  readonly group = new THREE.Group();
  private key = ''; private turnNo = 0; private sock: THREE.Object3D | null = null; private wind: Wind = 'light';
  readonly shade = new GroundShade(110, 960); grove: Grove | null = null;
  constructor() { this.shade.mesh.position.y = 0.002; }
  /** Turns the windsock with the wind and lets it hang when there is little. */
  blow(wind: Wind) {
    this.wind = wind; blowing(SOCK[wind][0], WIND[wind]); if (!this.sock) return;
    this.shade.stale();
    const [to, droop] = SOCK[wind], c = Math.cos(droop), n = Math.sin(droop), y = 5.64;
    this.sock.rotation.y = Math.PI / 2 - to * Math.PI / 180;
    // Everything but the pole turns about the top of the pole.
    this.sock.traverse(o => { if (!(o instanceof THREE.Mesh)) return; o.geometry.computeBoundingBox(); if (o.geometry.boundingBox!.min.y > 1) { o.rotation.z = -droop; o.position.set(-n * y, y - c * y, 0); } });
  }
  async set(site: Site) {
    if (site.id === this.key) return; this.key = site.id;
    const mine = ++this.turnNo, g = new THREE.Group(), jobs: Promise<unknown>[] = [], grove = new Grove(site, 0, FIELD.from, FIELD.reach, FIELD.more, !site.terrain || site.surface === 'coast'); g.add(grove.group);
    const put = async (path: string, x: number, z: number, turn = 0) => { const m = await model(path); m.position.set(x, 0, z); m.rotation.y = turn; still(m); g.add(m); return m; };
    jobs.push(put('models/scenery/windsock.glb', FIELD.sock.x, FIELD.sock.z).then(m => { if (mine === this.turnNo) { this.sock = m; this.blow(this.wind); } }), put('models/scenery/hangar.glb', FIELD.hangar.x, FIELD.hangar.z, FIELD.hangar.turn), put('models/scenery/ground_station.glb', FIELD.station.x, FIELD.station.z, FIELD.station.turn));
    // Pairs of cones every so far to the north, to judge distance by.
    const cones = FIELD.cones.flatMap(d => [-FIELD.conesApart, FIELD.conesApart].map(x => new THREE.ConeGeometry(0.15, 0.5, 16).translate(x, 0.25, -d)));
    const row = new THREE.Mesh(mergeGeometries(cones), cone); still(row); g.add(row, mat());
    try { await Promise.all(jobs); } catch (e) { this.key = ''; throw e; }
    if (mine !== this.turnNo) return;
    this.grove = grove; this.group.clear(); this.group.add(g, this.shade.mesh); this.shade.stale();
  }
}

/** The invented cliff coast around a pad: land, woods, roads and buildings, and what moves. */
class Coast {
  private sky: Sky; private air: Air;
  private life: THREE.Object3D[] = []; private camps = new Map<Size, ReturnType<typeof camp>>(); private lands = new Map<Size, ReturnType<typeof coastLand>>();
  constructor(sky: Sky, air: Air) { this.sky = sky; this.air = air; }
  /** The woods keep clear of this camp, so each size of camp has its own. The land is the same. */
  around(size: Size, long: number): { group: THREE.Group; taken: (x: number, z: number) => boolean; near: Spot[] } {
    let c = this.camps.get(size); if (!c) this.camps.set(size, c = camp(size));
    // Trees stay out of the camp, and out of the line from the ground camera to the pad.
    const far = Math.max(90, long * 4.6), taken = c.taken, clear = (x: number, z: number) => !taken(x, z) && !(z < 0 && x < -z * 0.2 && x > z * 1.1 && Math.hypot(x, z) < far);
    let l = this.lands.get(size); if (!l) this.lands.set(size, l = coastLand(this.sky, clear));
    if (!this.life.length) { this.life = [farThings(), birds(this.air), ...waterfall(this.air), mist(this.air)]; }
    const group = new THREE.Group(); group.add(l.group, c.group, ...this.life);
    return { group, taken, near: l.near };
  }
}

/** On the cliff coast the steel is painted oxide red, so that its struts show against sky and sea. */
function reddened(o: THREE.Object3D) {
  const made = new Map<THREE.Material, THREE.Material>();
  o.traverse(x => {
    const mesh = x as THREE.Mesh, m = mesh.material as THREE.MeshStandardMaterial; if (!mesh.isMesh || m?.name !== 'launcher_steel') return;
    let red = made.get(m);
    if (!red) { const n = m.clone(); n.color.set(0x8f2c1a); made.set(m, red = n); }
    mesh.material = red;
  });
}

/** Moves vertices of a model so that it stands on a raised pad. The shapes are copied first: other places use them as made. */
function reshape(o: THREE.Object3D, to: (p: THREE.Vector3) => void) {
  // The walkway turns by itself and stays as it is.
  o.children.filter(c => c.name !== 'arm').forEach(c => c.traverse(x => {
    const m = x as THREE.Mesh; if (!m.isMesh) return;
    const g = m.geometry.clone(), at = g.attributes.position!, p = new THREE.Vector3();
    for (let i = 0; i < at.count; i++) { p.fromBufferAttribute(at, i); to(p); at.setXYZ(i, p.x, p.y, p.z); }
    g.computeBoundingBox(); g.computeBoundingSphere(); m.geometry = g;
  }));
}
/** The launch platform of a real place is set into the pad: what would hang below it is drawn up into a slab that
 * bridges the trench. */
const setIn = (p: THREE.Vector3) => { if (p.y < DECK_M - 1.5) p.y = DECK_M - 1.5; };
/** Over the cliff coast's pad the legs keep their length, but move out to either side of the trench, and the deck
 * grows to cover them. */
const astride = (p: THREE.Vector3) => { const leg = p.y < 8.3 || Math.abs(p.y - 8.6) < 0.05; if (leg && p.x < -15 || p.x < -22.5 && p.y < DECK_M + 1.5) p.x -= 5; else if (leg && Math.abs(p.x) < 5.5) p.x += 5; };
/** Concrete blocks under the four feet of a tower, their tops a little above the pad. */
function footings(x: number, y: number, half: number, size: number) { return mesh([-1, 1].flatMap(a => [-1, 1].map(b => box(size, size * 0.35, size, x + a * half, y + size * 0.175, b * half))), concrete); }

export class Place {
  version = 0;
  /** Vapour around a rocket that waits, where the scenery has it. */
  vapour: THREE.Object3D | null = null;
  private coast: Coast | null = null;
  /** The raised pad of the cliff coast, or null. */
  private raised: typeof MOUNDS.big | null = null;
  /** Colour of the light on white things in the air, and the clock they move by. */
  private puff: Air = { uTime: { value: 0 }, uLight: { value: new THREE.Vector3(1, 1, 1) } };
  private sky: Sky | null = null;
  setSky(sky: Sky) { this.sky = sky; this.puff.uTime = sky.u.uTime; }
  lit(white: [number, number, number]) { this.puff.uLight.value.set(...white); }
  /** Fine things that are left out once the rocket has gone and the eye goes with it. */
  private fine: THREE.Object3D[] = [];
  aloft(yes: boolean) { if (this.vapour) this.vapour.visible = !yes; for (const o of this.fine) o.visible = !yes; if (this.grove) this.grove.aloft = yes; }
  /** Height of what is drawn under a place, above the level of the pad's ground: the sea lies below it, the pad stands above. */
  floor(x: number, z: number): number {
    const m = this.raised; if (!m) return 0;
    const on = Math.min(1, Math.max(0, 1 - Math.max(Math.abs(x) - m.x, Math.abs(z) - m.z) / m.spread));
    return Math.max(landAt(x, z), -SEA) + on * m.high;
  }
  /** The walkway to the capsule, if this pad has one. */
  arm: THREE.Group | null = null;
  readonly group = new THREE.Group();
  /** Height of the ground, from the rocket's tail. */
  ground_y = 0;
  private key = '';
  private turnNo = 0;
  readonly shade = new GroundShade(300, 2100); grove: Grove | null = null;
  /** What stands close to the rocket. */
  around(): THREE.Object3D[] { const out: THREE.Object3D[] = []; this.group.traverse(o => { if (o instanceof THREE.Mesh && o.layers.isEnabled(GROUND)) out.push(o); }); return out; }

  async set(site: Site, layout: Layout) {
    const wide = layout.diameter_m, big = wide > 5, mid = !big && wide > 1;
    const key = [site.id, big ? 'big' : mid ? Math.round(layout.length_m / 4) + '/' + wide : 'small'].join();
    if (key === this.key) return;
    this.key = key; this.arm = null;
    const mine = ++this.turnNo, g = new THREE.Group();
    const put = async (path: string, x: number, y: number, z: number, turn = 0) => {
      const m = await model(path); m.position.set(x, y, z); m.rotation.y = turn; g.add(m); return m;
    };
    const jobs: Promise<unknown>[] = [];
    const cliffs = site.scenery === 'cliffs', size: Size = big ? 'big' : mid ? 'mid' : 'small';
    this.raised = null; this.vapour = null; if (cliffs) padFoot.value.set(MOUNDS[size].x, MOUNDS[size].z, MOUNDS[size].spread);
    let low: number;
    if (big && cliffs) {
      low = -DECK_M - MOUNDS.big.high;
      jobs.push(put('models/scenery/launch_tower.glb', HOLE_M, -DECK_M, 0).then(m => { reddened(m); reshape(m, astride); if (mine === this.turnNo) this.arm = m.getObjectByName('arm') as THREE.Group ?? null; }));
      g.add(...mound(size, low));
    } else if (big) {
      low = -DECK_M - 2;
      // On a real place the platform's top lies just above the pad's.
      jobs.push(put('models/scenery/launch_tower.glb', HOLE_M, -DECK_M + (site.terrain ? 0.1 : 0), 0).then(m => { if (site.terrain) reshape(m, setIn); if (mine === this.turnNo) this.arm = m.getObjectByName('arm') as THREE.Group ?? null; }));
      // The concrete hill of the pad, with a trench for the flames running north to south.
      if (site.terrain) { low = -MOUNDS.big.high; g.add(...mound('big', low), footings(HOLE_M + 11, 0, 7.2, 3)); }
      const h = 2, side = (s: number) => box(62, h, 130, HOLE_M + s * 42 - 10.3, low + h / 2, 0);
      if (!site.terrain) g.add(mesh([side(-1), side(1), box(190, 0.3, 190, 0, low + 0.16, 0)], concrete), mesh([box(22, 0.1, 130, 0, low + 0.4, 0)], dark), footprint(190, 190, low));
    } else if (mid) {
      low = -Math.max(1.6, wide * 0.9) - layout.engines.reduce((a, e) => Math.max(a, e.stage === layout.stages.length - 1 ? e.part.overhang_m ?? 0 : 0), 0);
      // At a real place the pad's top is where the rocket rests; the legs stand down in the mound.
      if (site.terrain) low = 0;
      const r = wide * 0.62, legs = [0, 1, 2, 3].map(i => box(wide * 0.16, -low, wide * 0.16, Math.cos(i * Math.PI / 2 + Math.PI / 4) * r, low / 2, Math.sin(i * Math.PI / 2 + Math.PI / 4) * r));
      const ring = new THREE.TorusGeometry(r, wide * 0.08, 8, 40).rotateX(Math.PI / 2).translate(0, -wide * 0.1, 0);
      g.add(mesh(legs, grey), mesh([ring], grey), mesh([box(wide * 1.6, 0.05, wide * 8, 0, low + 0.34, 0)], dark));
      if (!cliffs && !site.terrain) g.add(mesh([box(60, 0.3, 60, 0, low + 0.16, 0)], concrete), footprint(60, 60, low));
      const half = Math.max(1.1, wide * 0.55), t = tower(layout.length_m * 0.98 - low, half, wide * 1.4 + half, low);
      t.position.x = wide * 2.1 + half; g.add(t);
      if (site.terrain) g.add(footings(t.position.x, 0, half, half * 0.7));
      // The ground lies lower than the pad's top.
      if (cliffs || site.terrain) { low -= MOUNDS.mid.high; g.add(...mound(size, low)); }
    } else {
      const base = -1;
      // On a real place the pad's top is at the rocket's foot: the stand is pressed flat on it instead of being buried.
      const top = site.terrain ? 0 : base;
      jobs.push(put('models/scenery/launch_pad.glb', 0, site.terrain ? -0.87 : base, 0, -Math.PI / 4).then(m => { if (site.terrain) reshape(m, p => { if (p.y < 1) p.y = 1 + (p.y - 1) * 0.1; }); }), put('models/scenery/windsock.glb', 9, top, 6));
      low = site.terrain ? -MOUNDS.small.high : cliffs ? base - MOUNDS.small.high : base;
      if (cliffs) {
        // A red mast beside the raised pad.
        const t = tower(20, 0.7, 1.2, base); t.position.set(-7.5, 0, 7.5); g.add(t, ...mound(size, low));
      } else if (site.terrain) g.add(...mound(size, low)); else g.add(footprint(14, 14, low, -Math.PI / 4));
    }
    // Buildings: on the coast at their real distance, elsewhere a small camp.
    let taken: ((x: number, z: number) => boolean) | undefined, near: Spot[] = [];
    if (cliffs) {
      this.coast ??= new Coast(this.sky!, this.puff);
      const c = this.coast.around(size, layout.length_m); c.group.position.y = low; g.add(c.group); taken = c.taken; near = c.near; this.raised = MOUNDS[size];
      this.vapour = vapour(this.puff, wide); g.add(this.vapour);
    } else if (site.terrain && site.surface === 'coast') jobs.push(put('models/scenery/assembly_hall.glb', 620, low, 260, Math.PI / 2).then(still));
    else if (site.surface === 'coast') jobs.push(put('models/scenery/assembly_hall.glb', -5000, low, 180, Math.PI / 2));
    else if (site.surface !== 'concrete' && !site.terrain) jobs.push(put('models/scenery/hangar.glb', -70, low, -50, 0.9).then(still), put('models/scenery/ground_station.glb', 46, low, -42, 0.4).then(still));
    // The real places grow their own plants (flora).
    const grove = site.terrain ? null : cliffs ? new Grove(site, low, big ? 90 : mid ? 45 : 22, 420, 0.25, true, (x, z) => !taken!(x, z) && x < coastAt(z) - 14 && !(z < 0 && x < 0 && x > z && Math.hypot(x, z) < 500), near, (x, z) => taken!(x, z) || x > coastAt(z) - 1 ? null : landAt(x, z)) : new Grove(site, low, big ? 150 : 45, 900, 1, false);
    if (grove) g.add(grove.group);
    await Promise.all(jobs);
    if (mine !== this.turnNo) return;
    this.ground_y = low; this.grove = grove;
    this.group.clear(); this.version++;
    // The tower and the pad cast real shadows, plants and far buildings do not.
    g.traverse(o => { if (o.castShadow && !(o instanceof THREE.InstancedMesh) && Math.abs(o.getWorldPosition(new THREE.Vector3()).x) < 300 && !o.layers.isEnabled(STILL)) o.layers.enable(GROUND); });
    this.shade.mesh.position.y = low + 0.02; this.shade.reach.value = site.terrain ? 300 : 1e6;
    this.group.add(g, this.shade.mesh); this.shade.stale();
    this.fine = []; g.traverse(o => { if (o.name === 'fine') this.fine.push(o); });
  }
}
