// What grows at the real places, set by the colour, the slope and the shore of the measured map.
import * as THREE from 'three';
import { dice, type Spot } from '../field.ts';
import { bud, canopy, lobed } from './canopy.ts';
import { chart, meadow } from './grass.ts';
import { Cards, Crowd, crown, material, rock, sprigMaterial, sprigs, tree } from './plants.ts';
import { RING_M, casting, kit } from './base.ts';
import type { Terra } from './terra.ts';
import { MOUNDS } from '../ground.ts';
import { Coat, dress, skin } from './surface.ts';

const p3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Ironwood: a slim tree with a soft, hanging, grey-green crown. */
function ironwood(level: number): THREE.BufferGeometry {
  const c = new Cards(), rnd = dice(307), n = [46, 18, 7][level]!;
  c.trunk([p3(0, 0, 0), p3(0.05, 1.6, 0.02), p3(0, 3.6, 0)], [0.12, 0.08, 0.03], [5, 4, 3][level]!);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, a = i * 2.39996 + rnd(), r = (0.35 + 0.75 * Math.sin(Math.PI * Math.min(0.9, t * 0.8 + 0.1))) * (0.6 + 0.6 * rnd());
    c.leaf(p3(Math.cos(a) * r, 1.3 + t * 3.6 + rnd() * 0.3, Math.sin(a) * r), [0.85, 1.35, 2.1][level]! * (0.8 + 0.4 * rnd()), p3(0, 2.6, 0), rnd);
  }
  return c.done();
}

/** The pad and what is round it stay clear. */
const taken = (x: number, z: number) => Math.hypot(x, z) < RING_M || Math.hypot(x - 620, z - 260) < 75 || Math.hypot(x - 345, z + 232) < 85;
let fallen: THREE.MeshStandardMaterial | null = null;
/** Blocks broken from the red cliffs. */
const sandstone = () => { if (!fallen) { fallen = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.3, 0.14, 0.075), roughness: 0.95 }); dress(fallen, { look: [Coat.soil, 1.6, 1] }); } return fallen; };
const onMarks = ([road, earth, , low]: number[]) => road! > 0.2 || earth! > 0.35 || low! > 0.7;

export class Flora {
  readonly group = new THREE.Group();
  /** What stands there that is made: seen from much further off than plants are. */
  readonly base = new THREE.Group();
  /** How long the rocket on the pad is, m: the masts stand over it. */
  length = 30;
  private key = ''; private crowds: Crowd[] = []; private turf: THREE.Object3D[] = []; private last = p3(1e9, 0, 0); private lastZoom = 0; private detail = -1; private low = 0;

  private build(terra: Terra, low: number) {
    this.group.clear(); this.base.clear(); this.crowds = []; this.turf = []; this.low = low; this.last.set(1e9, 0, 0);
    if (terra.heights!.mound) this.base.add(casting(kit(terra, terra.heights!.mound === MOUNDS.big ? 'big' : terra.heights!.mound === MOUNDS.mid ? 'mid' : 'small', this.length, low)));
    if (terra.place !== 0) { this.desert(terra, low); return; }
    const rnd = dice(907), g = this.group, pad = terra.heights!.mound ?? MOUNDS.big;
    const slope = (x: number, z: number) => Math.hypot(terra.at(x + 12, z) - terra.at(x - 12, z), terra.at(x, z + 12) - terra.at(x, z - 12)) / 24;
    const palms: Spot[] = [], broad: Spot[] = [], iron: Spot[] = [], scrub: Spot[] = [];
    const spot = (x: number, z: number, size: number): Spot => ({ x, z, turn: rnd() * 6.3, size, y: terra.at(x, z) });
    // Groups: a middle chosen by what the ground is like there, and a few plants about it.
    const groups = (count: number, reach: number, like: (x: number, z: number, look: ReturnType<Terra['look']>) => boolean, each: number, wide: number, put: (x: number, z: number) => void) => {
      for (let tries = 0, made = 0; tries < count * 40 && made < count; tries++) {
        const a = rnd() * 6.283, d = RING_M + rnd() ** 1.6 * reach, x = Math.cos(a) * d, z = Math.sin(a) * d, l = terra.look(x, z);
        if (taken(x, z) || onMarks(terra.marked(x, z)) || l.shore > -28 || !like(x, z, l)) continue;
        made++;
        for (let i = 0; i < each * (0.5 + rnd()); i++) { const px = x + (rnd() - 0.5) * wide, pz = z + (rnd() - 0.5) * wide; if (!taken(px, pz) && !onMarks(terra.marked(px, pz)) && terra.look(px, pz).shore < -28) put(px, pz); }
      }
    };
    // Palms and broad trees in groups on the plain, more of them along the beach.
    groups(48, 500, (x, z) => slope(x, z) < 0.12, 4, 14, (x, z) => palms.push(spot(x, z, 1.1 + rnd() * 0.9)));
    groups(30, 1500, (_x, _z, l) => l.shore > -150, 4, 30, (x, z) => (rnd() < 0.55 ? palms : iron).push(spot(x, z, 1.0 + rnd() * 0.6)));
    // Ironwood in belts behind the beach and here and there inland.
    groups(20, 1500, (_x, _z, l) => l.shore > -280 || l.g > l.r * 1.05, 9, 38, (x, z) => iron.push(spot(x, z, 1.3 + rnd() * 1.1)));
    // Taller trees at the foot of the ridge.
    groups(34, 2600, (x, z) => { const s = slope(x, z); return s > 0.1 && s < 0.6 && terra.at(x, z) < 160; }, 6, 45, (x, z) => broad.push(spot(x, z, 1.3 + rnd() * 0.8)));
    groups(75, 800, (x, z) => slope(x, z) < 0.5, 6, 22, (x, z) => scrub.push(spot(x, z, 0.8 + rnd() * 1.4)));
    for (const kind of ['palm', 'oak'] as const) {
      const all = kind === 'palm' ? palms : broad, wood = material(kind === 'palm' ? 'frond' : 'leaf', false, { sway: 0.012 });
      const mine = all.map(p => ({ ...p, kind }));
      this.crowds.push(new Crowd(g, kind, [0, 1, 2].map(k => tree(kind, k, 0)), wood, mine, low, [22, 70]));
      if (kind === 'oak') this.crowds.push(new Crowd(g, null, [0, 1, 2].map(k => crown(kind, k, 0)), canopy(false, 0.012), mine, low, [22, 70]), new Crowd(g, null, [0, 1].map(k => sprigs(k, 0)), sprigMaterial(false), mine, low, [22, 70], true));
    }
    this.crowds.push(new Crowd(g, 'oak', [0, 1, 2].map(ironwood), sprigMaterial(false), iron, low, [24, 80]));
    const bush = lobed([[0, 0.38, 0, 0.62, 0.5], [0.42, 0.28, 0.2, 0.4, 0.36], [-0.3, 0.26, -0.33, 0.42, 0.34]], 1.1, 9, true);
    this.crowds.push(new Crowd(g, null, [bush, bud(0, 0.75, 0.75, 1.1)], canopy(false, 0.03), scrub, low, [28, 420], true));
    // Tall grass about the camera, on flat ground that is neither beach nor pad.
    const floor = (x: number, z: number) => Math.abs(x) < pad.x + pad.spread + 3 && Math.abs(z) < pad.z + pad.spread + 3 || terra.look(x, z).shore > -40 || onMarks(terra.marked(x, z)) || terra.marked(x, z)[2] > 0.2 ? null : terra.at(x, z);
    this.turf = meadow(false, low, floor, .8, chart(floor, (x, z) => terra.marked(x, z)[3] > 0.3 ? 0.7 : 1), terra.colour); g.add(...this.turf);
    // The measured ground takes no shadows, so casting them would only cost.
    g.traverse(o => { o.castShadow = false; });
  }
  /** The deserts: little grows. Dry bushes where the picture is not bare, boulders at the feet of the cliffs. */
  private desert(terra: Terra, low: number) {
    const rnd = dice(911), g = this.group, red = terra.place === 2, scrub: Spot[] = [], rocks: Spot[] = [];
    const slope = (x: number, z: number) => Math.hypot(terra.at(x + 16, z) - terra.at(x - 16, z), terra.at(x, z + 16) - terra.at(x, z - 16)) / 32;
    const put = (list: Spot[], count: number, reach: number, size: () => number, like: (x: number, z: number) => boolean, each: number, wide: number) => {
      for (let tries = 0, made = 0; tries < count * 60 && made < count; tries++) {
        const a = rnd() * 6.283, d = 200 + rnd() ** 1.5 * reach, x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!like(x, z)) continue;
        made++;
        for (let i = 0; i < each * (0.5 + rnd()); i++) { const px = x + (rnd() - 0.5) * wide, pz = z + (rnd() - 0.5) * wide; if (Math.hypot(px, pz) > 260 && !onMarks(terra.marked(px, pz)) && (list !== rocks || slope(px, pz) > 0.08)) list.push({ x: px, z: pz, turn: rnd() * 6.3, size: size(), y: terra.at(px, pz) }); }
      }
    };
    // Nothing grows on the white bed of the lake.
    const pale = (x: number, z: number) => { const c = terra.look(x, z); return c.r * 0.21 + c.g * 0.72 + c.b * 0.07 > (red ? 0.4 : 0.16); };
    put(scrub, red ? 60 : 160, red ? 1500 : 2600, () => 0.5 + rnd() * (red ? 0.8 : 0.7), (x, z) => !pale(x, z) && slope(x, z) < 0.15, red ? 4 : 6, red ? 30 : 40);
    if (red) put(rocks, 90, 3200, () => 0.8 + rnd() ** 3 * 7, (x, z) => { const s = slope(x, z); return s > 0.12 && s < 0.6; }, 6, 40);
    const bush = lobed([[0, 0.3, 0, 0.55, 0.36], [0.38, 0.22, 0.2, 0.36, 0.28], [-0.3, 0.2, -0.3, 0.36, 0.26]], 1.1, 9, true);
    this.crowds.push(new Crowd(g, null, [bush, bud(0, 0.55, 0.65, 1.1)], canopy(true, 0.02), scrub, low, [30, 500], true));
    if (red) for (let s = 0; s < 2; s++) this.crowds.push(new Crowd(g, null, [rock(s, 1), rock(s, 2)], sandstone(), rocks.filter((_, i) => i % 2 === s), low, [90, 2400]));
    g.traverse(o => { o.castShadow = false; });
  }
  /** `x, y, z`: the camera from the pad. `ground`: the height of the ground at the pad. */
  update(terra: Terra, origin: { x: number; y: number; z: number }, ground: number, x: number, y: number, z: number, zoom: number) {
    const key = terra.heights ? `${terra.place} ${ground} ${Math.round(this.length / 5)}` : '';
    if (key !== this.key) { this.key = key; if (key) this.build(terra, ground); else { this.group.clear(); this.base.clear(); this.crowds = []; this.turf = []; } }
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    const high = y - this.low - terra.at(x, z);
    this.base.position.copy(this.group.position); this.base.visible = high < 9000;
    this.group.visible = high < 2500; for (const t of this.turf) t.visible = high < 40;
    const q = skin.uDetail.value;
    if (!this.group.visible || q === this.detail && Math.hypot(this.last.x - x, this.last.y - y, this.last.z - z) < 8 + Math.abs(y) * 0.04 && Math.abs(zoom / this.lastZoom - 1) < 0.2) return;
    this.detail = q; this.last.set(x, y, z); this.lastZoom = zoom;
    const near = Math.max(zoom, 0.6) * ([2.6, 1.6, 1][q] ?? 1);
    for (const c of this.crowds) c.sort(x, high, z, near);
  }
}
