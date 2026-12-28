// The rocket, assembled from its parts: one moving group per stage, a cutaway, and parachutes.
import * as THREE from 'three';
import type { BodyPose, Layout, PieceView, V3 } from '../contract.ts';
import { dented, type Fold } from './dents.ts';
import { withBoosters, withSides } from '../kit.ts';
import { model } from './models.ts';
import { open, swing } from './own.ts';
import { SHADOW, bells, castAll, outline } from './outline.ts';
import { dress, skin, type Dress } from './surface.ts';
import { add, len, scale, sub, turn, unit, v } from './math.ts';

const whole = /engine_metal|nozzle|copper/;

/** Move every fin of a set away from the middle, or towards it, for a body of another width. */
function moveOut(root: THREE.Object3D, f: { count: number; planar?: boolean }, by: number) {
  const step = Math.PI * 2 / f.count, first = f.planar ? 0 : step / 2, a = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = (o.geometry as THREE.BufferGeometry).clone(), p = g.attributes.position!, to = o.matrixWorld, back = to.clone().invert();
    for (let i = 0; i < p.count; i++) {
      a.fromBufferAttribute(p, i).applyMatrix4(to); const way = first + Math.round((Math.atan2(a.z, a.x) - first) / step) * step;
      a.x += Math.cos(way) * by; a.z += Math.sin(way) * by; a.applyMatrix4(back); p.setXYZ(i, a.x, a.y, a.z);
    }
    g.computeBoundingSphere(); g.computeBoundingBox(); o.geometry = g;
  });
}

/** A streamer: a ribbon that flutters above what it slows down. */
function ribbon(long: number, wide: number): THREE.Mesh {
  const n = 48, g = new THREE.PlaneGeometry(wide, long, 1, n), m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xe2571e, roughness: 0.8, side: THREE.DoubleSide })), p = g.attributes.position as THREE.BufferAttribute;
  m.castShadow = true; m.frustumCulled = false; let phase = 0, last = 0;
  m.userData.wave = (speed: number) => {
    const now = performance.now() / 1000, dt = Math.min(0.05, now - last); last = now; phase += dt * Math.min(30, 4 + speed * 1.2);
    // The wave grows towards the loose end and runs along with the air.
    for (let i = 0; i <= n; i++) for (let j = 0; j < 2; j++) {
      const s = i / n, k = i * 2 + j, a = Math.sin(s * long / Math.max(wide * 5, long / 5) * Math.PI * 2 - phase) * wide * (0.1 + 0.7 * s) , t = Math.sin(s * 5 - phase * 0.6) * 0.7 * s, side = (j ? 0.5 : -0.5) * wide;
      p.setXYZ(k, side * Math.cos(t), s * long, a + side * Math.sin(t));
    }
    p.needsUpdate = true; g.computeVertexNormals();
  };
  (m.userData.wave as (v: number) => void)(5);
  return m;
}

/** Blades that spin by themselves in the air from below. */
function rotor([n, long, wide]: [number, number, number]): THREE.Group {
  const g = new THREE.Group(), spun = new THREE.Group(), skin = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.45, side: THREE.DoubleSide }), tip = new THREE.MeshStandardMaterial({ color: 0xe2571e, roughness: 0.6, side: THREE.DoubleSide });
  const piece = (from: number, to: number) => new THREE.SphereGeometry(0.5, 12, 8).scale(wide, wide * 0.18, 1).translate(0, 0, 0).scale(1, 1, to - from).translate(0, 0, (from + to) / 2);
  const slab = (from: number, to: number) => new THREE.CylinderGeometry(wide / 2, wide / 2, to - from, 16).rotateX(Math.PI / 2).scale(1, 0.12, 1).translate(0, 0, (from + to) / 2);
  for (let i = 0; i < n; i++) {
    const arm = new THREE.Group(); arm.rotation.order = 'YXZ'; arm.rotation.y = i * Math.PI * 2 / n; arm.rotation.x = -0.09; arm.rotation.z = 0.05;
    arm.add(new THREE.Mesh(slab(wide * 0.8, long * 0.86), skin), new THREE.Mesh(slab(long * 0.86, long * 0.97), tip), new THREE.Mesh(piece(long * 0.93, long), tip), new THREE.Mesh(new THREE.CylinderGeometry(wide * 0.12, wide * 0.12, wide, 10).rotateX(Math.PI / 2).translate(0, 0, wide * 0.5), skin)); spun.add(arm);
  }
  spun.add(new THREE.Mesh(new THREE.CylinderGeometry(wide * 0.35, wide * 0.4, wide * 0.5, 20), skin)); spun.position.y = wide * 0.6;
  g.add(spun, new THREE.Mesh(new THREE.CylinderGeometry(wide * 0.14, wide * 0.14, wide * 0.8, 12).translate(0, wide * 0.3, 0), skin)); g.traverse(o => { o.castShadow = true; });
  // Turns at the speed the flight core's formula gives, up to what a screen can show.
  const full = n * wide / (Math.PI * long), tips = Math.sqrt(12 / (full * 0.6)), falls = 1.75 + 0.0375 * tips; let last = 0;
  g.userData.wave = (speed: number) => { const now = performance.now() / 1000, dt = Math.min(0.05, now - last); last = now; spun.rotation.y += dt * Math.min(22, speed / falls * tips / long); };
  return g;
}

/** A cloth wing of open cells on lines. It flies towards +z, and what hangs from it is at the middle. */
function clothWing([span, chord]: [number, number]): THREE.Group {
  const g = new THREE.Group(), far = span * 0.75, half = span / 2 / far, cells = Math.max(7, Math.min(31, Math.round(span / chord * 4) | 1)), fine = 4, across = cells * fine;
  // One round of the section: from the trailing edge over the top to the open nose, and back below.
  const top = [1, 0.85, 0.65, 0.45, 0.28, 0.14, 0.05, 0.01], ring: [number, number][] = [...top.map((x): [number, number] => [x, thick(x)]), ...[0.05, 0.14, 0.3, 0.5, 0.75, 1].map((x): [number, number] => [x, -0.35 * thick(x)])];
  function thick(x: number) { return 0.9 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4); }
  const at: number[] = [], paint: number[] = [], id: number[] = [], on = (a: number, r: number, z: number) => [Math.sin(a) * (far + r), Math.cos(a) * (far + r), z];
  const shades = [new THREE.Color(0xe2571e), new THREE.Color(0xf1efe8)];
  for (let i = 0; i <= across; i++) {
    const a = (i / across * 2 - 1) * half, puff = Math.sin(Math.PI * (i % fine) / fine), tip = Math.sqrt(Math.max(0.1, 1 - Math.pow(Math.abs(i / across * 2 - 1), 6))), c = shades[(Math.abs(i / fine - cells / 2) > cells * 0.3) ? 0 : 1]!;
    for (const [x, y] of ring) { at.push(...on(a, y * chord * tip * (0.86 + 0.3 * puff), (0.35 - x * (0.97 + 0.03 * puff)) * chord * (0.75 + 0.25 * tip))); paint.push(c.r, c.g, c.b); }
  }
  const n = ring.length;
  for (let i = 0; i < across; i++) for (let k = 0; k < n; k++) { if (k === 7) continue; const a = i * n + k, b = i * n + (k + 1) % n; id.push(a, a + n, b, b, a + n, b + n); }
  const shape = new THREE.BufferGeometry(); shape.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); shape.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3)); shape.setIndex(id); shape.computeVertexNormals();
  const cloth = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide })); cloth.castShadow = true;
  const lines: number[] = [], knot = far * 0.12;
  for (let i = 0; i <= cells; i += 2) { const a = (i / cells * 2 - 1) * half, x = Math.sign(a) * span * 0.03; for (const c of [0.1, 0.38, 0.68, 0.98]) lines.push(...on(a, -0.35 * thick(c) * chord, (0.35 - c) * chord), x, knot, 0); }
  for (const x of [-1, 1]) lines.push(x * span * 0.03, knot, 0, 0, 0, 0);
  const cords = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)), new THREE.LineBasicMaterial({ color: 0xd9d5c8, transparent: true, opacity: 0.7 }));
  g.add(cloth, cords); return g;
}

export class Rocket {
  readonly group = new THREE.Group();
  layout: Layout | null = null;
  stages: THREE.Group[] = [];
  private shells: THREE.Mesh[] = [];
  /** One for each part of the layout. In a crash they leave their stage and go their own ways. */
  private holders: THREE.Group[] = [];
  /** Fins of a set, one by one. Made when the first one breaks off. */
  private fins = new Map<number, THREE.Group[]>();
  private scattered = false;
  private cutters: THREE.Material[] = [];
  private caps: THREE.Object3D[] = [];
  private tower: THREE.Object3D[] = [];
  private insides: THREE.Group[] = [];
  private outsides: THREE.Object3D[] = [];
  private chutes: { stage: number; index: number; group: THREE.Group }[] = [];
  /** Things hidden inside a closed part: only drawn when the part is open. */
  private hidden: { stage: number; m: THREE.Object3D }[] = [];
  private legs: { i: number; m: THREE.Object3D; stage: number; folds: boolean; k: number }[] = [];
  private plates: { i: number; m: THREE.Object3D; stage: number; k: number }[] = [];
  private swungAt = 0;
  /** Counts up whenever the shadow has to be made again. */
  version = 0;
  private shade = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private mark = new THREE.Group();
  private marked = new THREE.Vector3();
  private turnNo = 0;
  private open = false;
  /** Height of the parachute above the nose piece, or 0. */
  canopy_m = 0;
  /** Everything on the camera's side of this is not drawn in the cutaway. */
  readonly cut = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

  constructor() {
    const soft = new THREE.MeshBasicMaterial({ color: 0x7ba3c6, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const line = new THREE.MeshBasicMaterial({ color: 0x3e6587, depthTest: false, transparent: true, toneMapped: false });
    const ring = new THREE.TorusGeometry(1, 0.012, 6, 64).rotateX(Math.PI / 2);
    this.mark.add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true), soft), new THREE.Mesh(ring, line), new THREE.Mesh(ring, line));
    this.mark.children.forEach(c => { c.renderOrder = 20; });
    this.mark.visible = false;
    this.group.add(this.mark);
  }

  async setLayout(bare: Layout, progress?: (done: number, all: number) => void): Promise<boolean> {
    const layout = withSides(bare);
    const mine = ++this.turnNo;
    let done = 0;
    const wanted = layout.parts.map(p => [p.part.model, ...(p.part.extra_models ?? [])]);
    const all = wanted.flat().length;
    const got = await Promise.all(wanted.map(list => Promise.all(list.map(async f => {
      const m = await model(f); progress?.(++done, all); return m;
    }))));
    if (mine !== this.turnNo) return false;
    this.smooth();
    for (const s of this.stages) { this.group.remove(s); s.traverse(o => { if (o instanceof THREE.Mesh && o.layers.mask === 1 << SHADOW) o.geometry.dispose(); }); }
    for (const m of this.cutters) m.dispose();
    this.layout = layout;
    this.stages = layout.stages.map(() => new THREE.Group());
    for (const all of this.fins.values()) for (const f of all) { this.group.remove(f); f.children.forEach(m => (m as THREE.Mesh).geometry.dispose()); }
    this.holders = []; this.fins.clear(); this.scattered = false;
    this.shells = []; this.cutters = []; this.caps = []; this.tower = []; this.chutes = []; this.insides = []; this.outsides = []; this.hidden = []; this.legs = []; this.plates = [];
    this.version++;
    const own = new Map<string, THREE.Material>();
    layout.parts.forEach((p, i) => {
      const g = new THREE.Group(), out = p.out_m ?? 0;
      g.position.y = p.base_m;
      if (Math.abs(out) > 1e-6 && p.part.fins) got[i]!.forEach(m => moveOut(m, p.part.fins!, out));
      if (p.part.legs) { const m = got[i]![0]!; m.traverse(o => { if (o.name === 'leg') o.userData.r += out; }); this.legs.push({ i, m, stage: p.stage, folds: p.part.legs.folds, k: -1 }); }
      if (p.part.brakes) { const m = got[i]![0]!; m.traverse(o => { if (o.name === 'flapside') { o.position.set(Math.cos(o.rotation.y) * out, 0, -Math.sin(o.rotation.y) * out); } }); this.plates.push({ i, m, stage: p.stage, k: 0 }); }
      got[i]!.forEach((m, k) => {
        if (!k) { m.position.y = p.part.model_base_m ?? 0; m.scale.setScalar(p.part.model_scale ?? 1); }
        const stays = k > 0;
        // Oxygen this cold turns the damp air around the tank to frost. Smoke darkens what stands around the engines.
        const last = p.stage >= bare.stages.length - 1, look: Dress = { cold: /tank_oxidizer/.test(p.part.id), ...(last && (p.part.category === 'engine' || p.part.fins) ? { hot_m: Math.max(p.part.diameter_m * 0.7, 0.3) } : {}) };
        if (!stays) m.traverse(o => this.sliceable(o, own, look));
        g.add(m);
        if (stays) this.hidden.push({ stage: p.stage, m });
        if (!stays) this.outsides.push(m);
      });
      // What throws the shadow: thin things themselves, everything else a plain outline.
      if (['escape', 'fins', 'wings', 'legs', 'brakes'].includes(p.part.category)) got[i]!.forEach(castAll);
      else { const o = outline(got[i]![0]!, p.part.length_m, this.shade); if (o) g.add(o); }
      if (p.part.category === 'escape') this.tower.push(g);
      const s = p.part.fins ? p.part.diameter_m / 2 + out + p.part.fins.span_m : p.part.diameter_m / 2;
      const shell = new THREE.Mesh(new THREE.CylinderGeometry(s, s, p.part.length_m, 12), new THREE.MeshBasicMaterial({ visible: false }));
      shell.position.y = p.part.length_m / 2; shell.userData.part = i;
      g.add(shell); this.shells.push(shell);
      this.stages[p.stage]!.add(g); this.holders.push(g);
      (p.part.recovery ?? []).forEach((r, index) => {
        const group = new THREE.Group(); group.visible = false;
        this.chutes.push({ stage: p.stage, index, group });
        this.group.add(group);
        if (r.wing_m) { group.add(clothWing(r.wing_m)); return; }
        if (r.rotor_m) { group.add(rotor(r.rotor_m)); return; }
        if (r.strip_m) { group.add(ribbon(...r.strip_m)); return; }
        const n = r.count ?? 1;
        void model(`models/recovery/parachute_${index ? 'main' : 'drogue'}.glb`).then(m => {
          for (let c = 0; c < n; c++) {
            const one = c ? m.clone(true) : m, k = index ? r.diameter_m / 2 : r.diameter_m;
            one.scale.setScalar(k); castAll(one);
            const lean = n > 1 ? 0.2 : 0, a = c / n * Math.PI * 2;
            one.rotation.set(Math.cos(a) * lean, a, Math.sin(a) * lean);
            group.add(one);
          }
        });
      });
    });
    for (const e of layout.engines) {
      const i = layout.parts.findIndex(p => p.part === e.part && p.stage === e.stage), all = new THREE.Group();
      all.position.y = -layout.parts[i]!.base_m; all.add(...bells(e.mouths, e.mouth_radius_m, layout.stages[e.stage]!.bottom_m + 0.3, this.shade));
      this.holders[i]!.add(all);
    }
    if (this.stages.length) this.group.add(...this.stages);
    if (this.open) { this.open = false; await this.setCut(true); }
    this.select(null);
    return true;
  }

  private sliceable(o: THREE.Object3D, own: Map<string, THREE.Material>, look: Dress = {}) {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.Material;
    if (m.name === 'end_cap') this.caps.push(o);
    if (whole.test(m.name)) return;
    const key = m.uuid + (look.cold ? 'cold' : '') + (look.hot_m ?? ''); let c = own.get(key);
    if (!c) { c = m.clone(); c.name = m.name; own.set(key, c); dress(c, look); this.cutters.push(c); c.userData.side = c.side; }
    o.material = c;
  }

  /** Cut the rocket open. The insides load the first time. */
  async setCut(on: boolean) {
    this.open = on; this.version++;
    this.shade.clippingPlanes = on ? [this.cut] : null; this.shade.clipShadows = true;
    if (on && !this.insides.length && this.layout) {
      const mine = this.turnNo, own = new Map<string, THREE.Material>();
      const got = await Promise.all(this.layout.parts.map(p => p.part.interior ? model(p.part.interior, true) : null));
      if (mine !== this.turnNo) return;
      got.forEach((g, i) => {
        if (!g) return;
        g.traverse(o => {
          if (!(o instanceof THREE.Mesh)) return;
          o.receiveShadow = true;
          for (let n: THREE.Object3D | null = o; n; n = n.parent) {
            if (n.userData.cut) { this.sliceable(o, own); break; }
          }
        });
        this.holders[i]!.add(g); this.insides.push(g);
      });
    }
    for (const g of this.insides) g.visible = this.open;
    for (const c of this.caps) c.visible = !this.open;
    for (const m of this.cutters) {
      m.clippingPlanes = this.open ? [this.cut] : null;
      m.side = this.open ? THREE.DoubleSide : m.userData.side as THREE.Side;
      m.needsUpdate = true;
    }
  }
  get isOpen() { return this.open; }

  select(index: number | null) {
    const p = index === null ? undefined : this.layout?.parts[index];
    this.mark.visible = !!p;
    if (!p) return;
    const beside = this.layout!.stages[p.stage]!.side?.at; this.marked.set(beside?.x ?? 0, beside?.y ?? 0, beside?.z ?? 0);
    const r = (p.part.diameter_m / 2 + (p.out_m ?? 0) + (p.part.fins?.span_m ?? 0)) * 1.04, [tube, low, high] = this.mark.children;
    tube!.scale.set(r, p.part.length_m, r); tube!.position.y = p.base_m + p.part.length_m / 2;
    low!.scale.setScalar(r); low!.position.y = p.base_m;
    high!.scale.setScalar(r); high!.position.y = p.base_m + p.part.length_m;
  }

  pick(ray: THREE.Raycaster): number | null {
    const hits = ray.intersectObjects(this.shells, false);
    return (hits[0]?.object.userData.part as number | undefined) ?? null;
  }
  /** Name of the thing inside the rocket under this ray. */
  inside(ray: THREE.Raycaster): string | null {
    if (!this.open) return null;
    for (const h of ray.intersectObjects(this.insides, true)) {
      const m = (h.object as THREE.Mesh).material as THREE.Material;
      if (m.clippingPlanes?.length && this.cut.distanceToPoint(h.point) < 0) continue;
      let n: THREE.Object3D = h.object;
      while (n.parent && !n.parent.name && n.parent.parent) n = n.parent;
      const name = (n.name || n.parent?.name || '').replace(/_/g, ' ').replace(/ \d+$/, '').trim();
      if (name) return name;
    }
    return null;
  }

  /** Stand still on the pad, or follow the bodies of a flight. */
  pose(flying: BodyPose[] | null, origin: { x: number; y: number; z: number }) {
    this.weather(flying);
    const bodies = flying && this.layout ? withBoosters(flying, this.layout) : flying;
    this.canopy_m = 0;
    for (const c of this.chutes) c.group.visible = false;
    this.stages.forEach((s, i) => {
      const b = bodies?.find(x => i >= x.stages[0] && i < x.stages[1]);
      s.visible = !bodies || !!b;
      if (b) { s.position.set(b.position.x - origin.x, b.position.y - origin.y, b.position.z - origin.z); s.quaternion.set(b.attitude.x, b.attitude.y, b.attitude.z, b.attitude.w); }
      else { const p = this.layout?.stages[i]?.side, a = p?.at, q = p?.turn; s.position.set((a?.x ?? 0) - origin.x, (a?.y ?? 0) - origin.y, (a?.z ?? 0) - origin.z); if (q) s.quaternion.set(q.x, q.y, q.z, q.w); else s.quaternion.identity(); }
    });
    this.swingLegs(bodies); this.openPlates(bodies);
    this.spread(bodies, origin);
    // The top of a stage is in the open once what stood on it has gone.
    for (const h of this.hidden) h.m.visible = this.open || !!bodies?.some(b => b.stages[0] === h.stage || b.landing);
    this.mark.position.set(this.marked.x - origin.x, this.marked.y - origin.y, this.marked.z - origin.z);
    for (const t of this.tower) t.visible = !bodies || (bodies[0]?.escape_tower ?? true);
    for (const b of bodies ?? []) {
      if (b.parachute === null || b.down || b.landing) continue;
      const c = this.chutes.find(c => c.stage >= b.stages[0] && c.stage < b.stages[1] && c.index === b.parachute) ?? this.chutes.find(c => c.stage >= b.stages[0] && c.stage < b.stages[1]);
      if (!c || !this.layout) continue;
      const top = this.layout.stages[b.stages[0]]!.top_m - (b.escape_tower ? 0 : this.tower.length && b.stages[0] === 0 ? this.towerLength() : 0);
      const at = sub(add(b.position, turn(b.attitude, v(0, top, 0))), origin), speed = len(b.velocity);
      const up = speed > 1 ? unit(scale(b.velocity, -1)) : v(0, 1, 0);
      if (b === bodies![0]) this.canopy_m = this.layout.parts.filter(p => p.stage === c.stage).reduce((a, p) => { const r = p.part.recovery?.[c.index]; return r ? r.wing_m ? r.wing_m[0] * 0.85 : r.rotor_m ? r.rotor_m[1] * 0.5 : r.strip_m ? r.strip_m[0] : r.diameter_m * (c.index ? 2.35 : 1.6) : a; }, 0);
      c.group.visible = true; for (const m of c.group.children) (m.userData.wave as ((speed: number) => void) | undefined)?.(speed);
      c.group.position.set(at.x, at.y, at.z);
      const wing = this.layout.parts.find(p => p.stage === c.stage && p.part.recovery?.[c.index]?.wing_m);
      if (!wing) { c.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(up.x, up.y, up.z)); continue; }
      // It hangs along its pull: lift, leaning into the turn, and a quarter as much drag.
      const back = new THREE.Vector3(up.x, up.y, up.z), lift = new THREE.Vector3(0, 1, 0).addScaledVector(back, -back.y); if (lift.lengthSq() < 1e-6) lift.set(1, 0, 0);
      lift.normalize().applyAxisAngle(back, -b.bank).addScaledVector(back, 0.27).normalize(); const right = lift.clone().cross(back.clone().negate()).normalize();
      c.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, lift, right.clone().cross(lift)));
    }
  }
  /** Legs take a moment to swing out. */
  private swingLegs(bodies: BodyPose[] | null) {
    const now = performance.now(), step = Math.min((now - this.swungAt) / 1200, 0.1); this.swungAt = now;
    for (const l of this.legs) {
      const b = bodies?.find(x => l.stage >= x.stages[0] && l.stage < x.stages[1]), out = !l.folds || !!b?.legs_out, k = l.k < 0 || !b || b.landing ? Number(out) : Math.min(1, Math.max(0, l.k + (out ? step : -step)));
      if (k !== l.k) { l.k = k; swing(l.m, k * k * (3 - 2 * k)); this.version++; if (!b?.landing) this.forget(l.i); }
    }
  }
  private openPlates(bodies: BodyPose[] | null) {
    for (const l of this.plates) {
      const k = bodies?.find(x => l.stage >= x.stages[0] && l.stage < x.stages[1])?.brakes ?? 0;
      if (Math.abs(k - l.k) > 0.004 || k !== l.k && (k === 0 || k === 1)) { l.k = k; open(l.m, k); this.version++; }
    }
  }
  /** A set that was cut apart is cut anew the next time. */
  private forget(i: number) { for (const f of this.fins.get(i) ?? []) { this.group.remove(f); f.children.forEach(m => (m as THREE.Mesh).geometry.dispose()); } this.fins.delete(i); }
  /** Frost shakes off after liftoff, soot settles while the engines burn. */
  private weather(bodies: BodyPose[] | null) {
    const b = bodies?.at(-1), high = b ? Math.max(b.position.y, 0) : 0;
    skin.uFrost.value = bodies ? Math.max(0.25, 1 - high / 6000) : 1;
    skin.uSoot.value = bodies ? Math.min(0.75, high / 4000) : 0;
  }
  /** Parts of bodies that hit the ground lie where the flight core says. All others stand in their stage. */
  private spread(bodies: BodyPose[] | null, origin: V3) {
    const down = (bodies ?? []).filter(b => b.landing);
    if (!down.length && !this.scattered) return;
    if (!down.length) this.smooth();
    this.scattered = down.length > 0;
    this.holders.forEach((g, i) => { g.position.set(0, this.layout!.parts[i]!.base_m, 0); g.quaternion.identity(); g.scale.setScalar(1); });
    for (const [i, all] of this.fins) { this.outer(i).visible = true; for (const f of all) f.visible = false; }
    for (const b of down) {
      for (let s = b.stages[0]; s < b.stages[1]; s++) { this.stages[s]!.position.set(0, 0, 0); this.stages[s]!.quaternion.identity(); }
      for (const p of b.landing!.pieces) {
        const i = this.layout!.parts.findIndex(x => x.stage === p.stage && x.index === p.index && x.surface === p.surface); if (i < 0) continue;
        const { base_m, part } = this.layout!.parts[i]!, fin = p.surface ? this.oneFin(i, p.fin) : null;
        // Crushed ends make the part shorter.
        const [low, high] = p.crushed_m, k = part.legs ? 1 : Math.max(0.1, 1 - (low + high) / part.length_m), at = sub(add(p.position, turn(p.attitude, v(0, base_m + (part.legs ? 0 : low), 0))), origin), g = fin ?? this.holders[i]!;
        g.position.set(at.x, at.y, at.z); g.quaternion.set(p.attitude.x, p.attitude.y, p.attitude.z, p.attitude.w); g.scale.set(1, k, 1); g.visible = true;
        if (fin) this.outer(i).visible = false; else if (p.folds?.length) this.dent(i, p.folds, base_m);
      }
      // Air brakes stay on the part they are screwed to.
      for (const l of this.plates) if (l.stage >= b.stages[0] && l.stage < b.stages[1]) {
        const all = this.layout!.parts, mine = all[l.i]!, on = all.findIndex(x => x.stage === mine.stage && !x.surface && x.base_m <= mine.base_m + 1e-6 && x.base_m + x.part.length_m > mine.base_m + 1e-6); if (on < 0) continue;
        const host = this.holders[on]!, g = this.holders[l.i]!; g.quaternion.copy(host.quaternion); g.position.set(0, (mine.base_m - all[on]!.base_m) * host.scale.y, 0).applyQuaternion(host.quaternion).add(host.position);
      }
    }
  }
  /** Folds in a part's wall, made once for every new set of them. */
  private bent = new Map<THREE.Mesh, { was: THREE.BufferGeometry; key: string }>();
  private dent(i: number, folds: Fold[], base_m: number) {
    const key = folds.join(), outer = this.outer(i), home = this.holders[i]!; let back: THREE.Matrix4 | null = null;
    outer.traverse(o => {
      if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || this.bent.get(o)?.key === key) return;
      if (!back) { home.updateWorldMatrix(true, true); back = home.matrixWorld.clone().invert(); }
      const old = this.bent.get(o), was = old?.was ?? o.geometry as THREE.BufferGeometry; if (old) o.geometry.dispose();
      o.geometry = dented(was, back.clone().multiply(o.matrixWorld), folds.map(([y, ...f]) => [y - base_m, ...f])); this.bent.set(o, { was, key });
    });
  }
  private smooth() { for (const [m, b] of this.bent) { m.geometry.dispose(); m.geometry = b.was; } this.bent.clear(); }
  /** The outer shapes of all parts, as they stand on the pad. */
  bodies(): THREE.Object3D[] { return this.outsides; }
  private outer(i: number) { return this.holders[i]!.children[0]!; }
  /** One fin cut out of the model of the whole set. */
  private oneFin(i: number, k: number): THREE.Group {
    let all = this.fins.get(i);
    if (!all) {
      const p = this.layout!.parts[i]!, n = (p.part.fins ?? p.part.legs)!.count, home = this.holders[i]!, step = Math.PI * 2 / n, first = p.part.fins?.planar ? 0 : step / 2;
      all = Array.from({ length: n }, () => new THREE.Group()); this.fins.set(i, all);
      home.updateWorldMatrix(true, true); const back = home.matrixWorld.clone().invert(), c = new THREE.Vector3(), a = new THREE.Vector3();
      this.outer(i).traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(back.clone().multiply(o.matrixWorld)) as THREE.BufferGeometry, pos = g.attributes.position!, mine: number[][] = all!.map(() => []);
        for (let t = 0; t < pos.count; t += 3) {
          c.set(0, 0, 0); for (let j = 0; j < 3; j++) c.add(a.fromBufferAttribute(pos, t + j));
          mine[(Math.round((Math.atan2(c.z, c.x) - first) / step) % n + n) % n]!.push(t, t + 1, t + 2);
        }
        mine.forEach((ix, f) => { if (!ix.length) return; const own = new THREE.BufferGeometry(); for (const [name, x] of Object.entries(g.attributes)) own.setAttribute(name, x); own.setIndex(ix); const m = new THREE.Mesh(own, o.material); castAll(m); m.receiveShadow = o.receiveShadow; all![f]!.add(m); });
      });
      this.group.add(...all);
    }
    return all[k]!;
  }
  /** Middle of a part that hit the ground. */
  middle(p: PieceView): V3 | null {
    const x = this.layout?.parts.find(x => x.stage === p.stage && x.index === p.index && x.surface === p.surface);
    return x ? add(p.position, turn(p.attitude, v(0, x.base_m + x.part.length_m / 2, 0))) : null;
  }
  private towerLength() { return this.layout!.parts.filter(p => p.part.category === 'escape').reduce((a, p) => a + p.part.length_m, 0); }
}
