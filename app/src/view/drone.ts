// The drone, life size, built from plain shapes in the places the flight core uses.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DroneLook, Loading, V3 } from '../contract.ts';
import { machine } from '../drone.ts';
import { castAll } from './outline.ts';
import { Coat, dress } from './surface.ts';

const paint = (color: number, metalness = 0.1, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
const carbon = paint(0x1b1c1e, 0.3, 0.42), shell = paint(0xf1efe9, 0.05, 0.38), steel = paint(0x9ea3a8, 0.9, 0.3), orange = paint(0xf2500c, 0.05, 0.45), rubber = paint(0x111111, 0, 0.9), pack = paint(0x2b2d31, 0.1, 0.6), card = paint(0xa9794a, 0, 0.9), lens = paint(0x0a0d14, 0.6, 0.08);
dress(carbon, { look: [Coat.carbon, 0.05, 0.4], clean: true }); dress(shell, { look: [Coat.paint, 0.12, 0.2], clean: true }); dress(steel, { look: [Coat.metal, 0.06, 0.25], clean: true }); dress(rubber, { look: [Coat.cloth, 0.05, 0.3], clean: true }); dress(pack, { look: [Coat.black, 0.1, 0.3], clean: true }); dress(card, { look: [Coat.concrete, 0.3, 0.2], clean: true });
const glow = (c: number) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: 16 });

function slab(w: number, h: number, d: number, round: number): THREE.BufferGeometry {
  const s = new THREE.Shape(), x = w / 2, z = d / 2, r = round, b = Math.min(0.004, h / 4);
  s.moveTo(-x + r, -z); s.lineTo(x - r, -z); s.quadraticCurveTo(x, -z, x, -z + r); s.lineTo(x, z - r); s.quadraticCurveTo(x, z, x - r, z); s.lineTo(-x + r, z); s.quadraticCurveTo(-x, z, -x, z - r); s.lineTo(-x, -z + r); s.quadraticCurveTo(-x, -z, -x + r, -z);
  return new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 5 }).translate(0, 0, b - h / 2).rotateX(-Math.PI / 2);
}
function rod(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides = 12): THREE.BufferGeometry {
  const d = b.clone().sub(a);
  return new THREE.CylinderGeometry(rb, ra, d.length(), sides).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
const p3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Two twisted blades. `way` is 1 for one that turns anticlockwise. */
function blades(radius: number, way: number): THREE.BufferGeometry {
  const pos: number[] = [], ix: number[] = [], n = 12;
  for (const side of [1, -1]) for (let i = 0; i <= n; i++) {
    const f = i / n, r = 0.012 + f * (radius - 0.012), wide = radius * 0.21 * Math.sin(Math.PI * Math.min(1, 0.16 + f * 0.75)) * (f > 0.94 ? 0.6 : 1), a = Math.min(0.6, Math.atan(0.47 / (Math.PI * 2 * (r / radius)))) + 0.05;
    for (const e of [0.35, -0.65]) pos.push(side * r, Math.sin(a) * wide * e, -side * way * Math.cos(a) * wide * e);
  }
  for (let b = 0; b < 2; b++) for (let i = 0; i < n; i++) { const k = b * (n + 1) * 2 + i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
  return g;
}

export class DroneModel {
  readonly group = new THREE.Group();
  private props: { turn: THREE.Group; blur: THREE.Mesh; way: number; front: boolean }[] = [];
  private battery = new THREE.Mesh(undefined, pack); private strap = new THREE.Mesh(undefined, orange); private cargo = new THREE.Mesh(slab(...machine.cargo.size_m, 0.006), card); private tape = new THREE.Mesh(undefined, orange);
  private eye = new THREE.Group();
  private lights: THREE.MeshStandardMaterial[] = [];
  version = 0;
  /** Frame, 4 arms, 4 motors, 4 propellers, 4 legs, battery, camera, cargo, in the order of the flight core. */
  private pieces = Array.from({ length: 20 }, () => new THREE.Group());
  /** The fixed parts as few large meshes while it is whole, and piece by piece once it is not. */
  private whole = new THREE.Group(); private apart: THREE.Mesh[] = [];
  private fixed: [number, THREE.BufferGeometry, THREE.Material][] = [];

  constructor() {
    const { rotors, feet } = machine, g = this.group, put = (piece: number, m: THREE.Material, ...list: THREE.BufferGeometry[]) => { for (const x of list) this.fixed.push([piece, x, m]); };
    put(0, carbon, slab(0.14, 0.004, 0.2, 0.03).translate(0, 0.019, 0), slab(0.14, 0.004, 0.2, 0.03).translate(0, -0.019, 0)); put(0, shell, slab(0.128, 0.034, 0.19, 0.03));
    rotors.at.forEach(([x, y, z], i) => {
      const out = p3(x, 0, z).normalize(), hub = p3(x, 0, z), front = z < 0;
      put(1 + i, carbon, rod(p3(0, 0, 0).addScaledVector(out, 0.075), hub, 0.0115, 0.009));
      // Orange ends show which way is forward.
      if (front) put(1 + i, orange, rod(hub.clone().addScaledVector(out, -0.075), hub.clone().addScaledVector(out, -0.035), 0.0118, 0.0112));
      put(5 + i, steel, new THREE.CylinderGeometry(0.0175, 0.0175, 0.02, 24).translate(x, y - 0.02, z), new THREE.CylinderGeometry(0.004, 0.004, 0.016, 10).translate(x, y + 0.002, z));
      put(5 + i, rubber, new THREE.CylinderGeometry(0.0145, 0.019, 0.012, 24).translate(x, y - 0.036, z), new THREE.CylinderGeometry(0.0185, 0.0185, 0.006, 24).translate(x, y - 0.0125, z));
      const lamp = glow(front ? 0xff2a12 : 0x22ff55); this.lights.push(lamp);
      this.pieces[1 + i]!.add(new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8).translate(x + out.x * 0.012, y - 0.045, z + out.z * 0.012), lamp));
      const turn = new THREE.Group(), way = rotors.spin[i]!, m = (front ? orange : carbon).clone(); dress(m, { clean: true }); turn.position.set(x, y + 0.004, z); m.side = THREE.DoubleSide;
      const b = new THREE.Mesh(blades(rotors.radius_m, way), m); turn.add(b, new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.01, 16), carbon));
      const blur = new THREE.Mesh(new THREE.CircleGeometry(rotors.radius_m, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: front ? 0xe07040 : 0x35383c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      blur.position.copy(turn.position); this.pieces[9 + i]!.add(turn, blur); this.props.push({ turn, blur, way, front });
    });
    feet.forEach(([x, y, z], i) => { const foot = p3(x, y + 0.006, z); put(13 + i, carbon, rod(p3(x * 0.62, -0.012, z * 0.62), foot, 0.007, 0.005)); put(13 + i, rubber, new THREE.SphereGeometry(0.0085, 10, 8).translate(foot.x, foot.y + 0.002, foot.z)); });
    put(0, carbon, rod(p3(0.03, 0.02, 0.085), p3(0.05, 0.12, 0.11), 0.0025, 0.002, 6), rod(p3(-0.03, 0.02, 0.085), p3(-0.05, 0.12, 0.11), 0.0025, 0.002, 6));
    put(0, carbon, slab(0.03, 0.03, 0.02, 0.005).translate(0, -0.034, -0.105));
    this.fixed = this.fixed.map(([i, x, m]) => { const y = x.index ? x.toNonIndexed() : x; for (const k of Object.keys(y.attributes)) if (k !== 'position' && k !== 'normal') y.deleteAttribute(k); return [i, y, m]; });
    this.whole.add(...this.merged(this.fixed)); g.add(this.whole, ...this.pieces);
    this.eye.position.set(0, -0.055, -0.125);
    this.eye.add(new THREE.Mesh(slab(0.05, 0.044, 0.044, 0.01), shell), new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.014, 24).rotateX(Math.PI / 2).translate(0, 0, -0.027), rubber), new THREE.Mesh(new THREE.SphereGeometry(0.0135, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.4).rotateX(-Math.PI / 2).translate(0, 0, -0.024), lens));
    this.pieces[17]!.add(this.battery, this.strap); this.pieces[18]!.add(this.eye); this.pieces[19]!.add(this.cargo, this.tape);
    const [cw, ch, cd] = machine.cargo.size_m; this.tape.geometry = new THREE.BoxGeometry(0.018, ch + 0.0015, cd + 0.0015).translate(0, 0, 0); void cw;
    this.shadows(g);
    for (const p of this.props) { p.blur.castShadow = false; p.blur.layers.set(0); (p.turn.children[0] as THREE.Mesh).receiveShadow = false; }
  }
  private shadows(g: THREE.Object3D) {
    g.traverse(o => { if (o instanceof THREE.Mesh) o.receiveShadow = !(o.material as THREE.Material).transparent; });
    castAll(g);
  }
  /** One mesh for each material. */
  private merged(list: [number, THREE.BufferGeometry, THREE.Material][]): THREE.Mesh[] {
    return [...new Set(list.map(x => x[2]))].map(m => new THREE.Mesh(mergeGeometries(list.filter(x => x[2] === m).map(x => x[1])), m));
  }
  /** Whole again, or every piece where the flight core says it is. */
  private spread(l: DroneLook, origin: V3) {
    const broken = l.pieces;
    this.whole.visible = !broken; for (const m of this.apart) m.visible = !!broken;
    if (broken && !this.apart.length) this.pieces.forEach((g, i) => { const mine = this.fixed.filter(x => x[0] === i); if (!mine.length) return; const list = this.merged(mine); list.forEach(m => this.shadows(m)); g.add(...list); this.apart.push(...list); });
    this.pieces.forEach((g, i) => {
      const p = broken?.[i];
      if (p) { g.position.set(p.position.x - origin.x, p.position.y - origin.y, p.position.z - origin.z); g.quaternion.set(p.attitude.x, p.attitude.y, p.attitude.z, p.attitude.w); }
      else { g.position.set(0, 0, 0); g.quaternion.identity(); }
    });
  }

  load(l: Loading) {
    const b = machine.batteries.find(x => x.id === l.battery)!, [w, h, d] = b.size_m;
    this.battery.geometry.dispose(); this.strap.geometry.dispose();
    this.battery.geometry = slab(w, h, d, 0.008); this.strap.geometry = new THREE.BoxGeometry(w + 0.002, h + 0.002, 0.02);
    this.battery.position.set(l.battery_at[0], machine.battery_floor_m + h / 2, l.battery_at[1]); this.strap.position.copy(this.battery.position);
    this.cargo.visible = this.tape.visible = l.cargo_kg > 0;
    this.cargo.position.set(l.cargo_at[0], machine.cargo.top_m - machine.cargo.size_m[1] / 2, l.cargo_at[1]); this.tape.position.copy(this.cargo.position);
    this.version++;
  }

  /** Spinning blades are plain discs, so they are told how bright the day is. */
  lit(white: [number, number, number]) { for (const p of this.props) (p.blur.material as THREE.MeshBasicMaterial).color.setHex(p.front ? 0xe07040 : 0x35383c).multiply(new THREE.Color(white[0], white[1], white[2])); }

  pose(l: DroneLook, origin: V3, dt: number, time: number, tilt: number, onboard: boolean) {
    const g = this.group, a = l.attitude; if (l.pieces) { g.position.set(0, 0, 0); g.quaternion.identity(); } else { g.position.set(l.position.x - origin.x, l.position.y - origin.y, l.position.z - origin.z); g.quaternion.set(a.x, a.y, a.z, a.w); }
    this.spread(l, origin);
    this.props.forEach((p, i) => {
      const w = l.fans[i]!.rpm * Math.PI / 30;
      // Real speeds would seem to stand still or run backwards on a screen, so fast blades turn into a disc.
      p.turn.rotation.y += p.way * Math.min(w, 21) * dt;
      const fast = Math.min(1, Math.max(0, (w - 40) / 120));
      (p.blur.material as THREE.MeshBasicMaterial).opacity = fast * 0.17;
      // The camera's own picture leaves out the front fans, which would flicker through the top of it.
      p.turn.visible = p.blur.visible = !onboard;
    });
    const on = l.phase !== 'off' && l.phase !== 'crashed' && (l.battery.left > 0.2 || Math.sin(time * 9) > 0);
    for (const m of this.lights) m.emissiveIntensity = on ? 16 : 0.4;
    this.eye.rotation.x = tilt;
  }
}
