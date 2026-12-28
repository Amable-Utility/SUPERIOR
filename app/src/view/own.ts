// The look of parts the player makes: turned bodies, engine bells and flat fins, made from the sketch.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Part, Sketch } from '../contract.ts';

const ROUND = 48;
/** [name, colour, metal, roughness]. The name also picks the surface in surface.ts. */
const finishes: Record<string, [string, number[], number, number]> = {
  white: ['tank_white', [0.8, 0.81, 0.8], 0, 0.42], black: ['tank_black', [0.018, 0.018, 0.02], 0, 0.45], orange: ['painted_orange', [0.86, 0.17, 0.02], 0, 0.4],
  foam: ['foam_orange', [0.48, 0.145, 0.032], 0, 0.92], green: ['primer_green', [0.22, 0.27, 0.09], 0.1, 0.6],
};
const bare: [RegExp, [string, number[], number, number]][] = [
  [/carbon_sandwich|carbon_fibre/, ['carbon_sandwich', [0.022, 0.024, 0.028], 0.1, 0.42]], [/fiberglass/, ['fiberglass_panel', [0.78, 0.77, 0.7], 0, 0.5]], [/balsa|basswood/, ['wood', [0.62, 0.45, 0.27], 0, 0.8]], [/birch/, ['birch', [0.55, 0.36, 0.19], 0, 0.7]], [/cardboard/, ['cardboard', [0.4, 0.26, 0.14], 0, 0.9]], [/abs_plastic/, ['plastic', [0.8, 0.8, 0.78], 0, 0.45]], [/titanium/, ['titanium_grey', [0.34, 0.33, 0.32], 0.9, 0.4]],
  [/copper/, ['copper', [0.72, 0.29, 0.14], 1, 0.35]], [/nickel/, ['nickel_alloy', [0.2, 0.16, 0.13], 0.9, 0.45]], [/steel|stainless/, ['stainless_304', [0.5, 0.49, 0.47], 1, 0.3]], [/./, ['aluminum_6061_t6', [0.62, 0.64, 0.66], 0.95, 0.38]],
];
const made = new Map<string, THREE.MeshStandardMaterial>();
function stuff([name, c, metalness, roughness]: [string, number[], number, number], side: THREE.Side = THREE.FrontSide) {
  const key = name + side; let m = made.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: new THREE.Color(c[0], c[1], c[2]), metalness, roughness, side }); m.name = name; made.set(key, m); }
  return m;
}
const outside = (s: Sketch) => stuff(finishes[s.finish] ?? bare.find(([r]) => r.test(s.material))![1]);

/** A turned body from [radius, height] points, bottom to top. Sharp corners stay sharp, gentle bends are smooth. */
function turned(pts: [number, number][]): THREE.BufferGeometry[] {
  const runs: THREE.Vector2[][] = []; let last = NaN;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!], way = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) continue;
    if (!(Math.abs(way - last) < 0.45)) runs.push([new THREE.Vector2(...a)]);
    runs.at(-1)!.push(new THREE.Vector2(...b)); last = way;
  }
  return runs.map(r => new THREE.LatheGeometry(r, ROUND));
}

/** [radius, height], from the tail up. */
const rising = (p: Part): [number, number][] => [...p.outline_m!].reverse().map(([x, r]) => [r, p.length_m - x]);

/** Landing legs between folded up (0) and standing out (1). */
export function swing(root: THREE.Object3D, k: number) {
  root.traverse(leg => {
    if (leg.name !== 'leg') return;
    const u = leg.userData as { r: number; reach: number; drop: number; brace: number; turn: number; wide: number }, a = (1 - k) * u.turn, [pivot, brace] = leg.children, r = u.r + u.wide * 0.4;
    pivot!.position.set(r, 0, 0); pivot!.rotation.z = a;
    const x = u.reach * Math.cos(a) + u.drop * Math.sin(a), y = u.reach * Math.sin(a) - u.drop * Math.cos(a) - u.brace, long = Math.hypot(x, y);
    brace!.position.set(r + x / 2, u.brace + y / 2, 0); brace!.rotation.z = Math.atan2(y, x) + Math.PI / 2; brace!.scale.y = Math.max(long, 1e-3);
  });
}

/** Air brakes between shut (0) and as wide as they go (1). */
export function open(root: THREE.Object3D, k: number) { root.traverse(o => { if (o.name === 'flap') { o.position.x = o.userData.r; o.rotation.z = k * 80 * Math.PI / 180; } }); }

/** Corners of a fin, [from the front, outwards], front to back. For tubes, the outline of one from the side. */
export function finPoints(s: Sketch): [number, number][] {
  const f = s.fins!, root = f.root_chord_m;
  if (f.tube) return [[0, 0], [0, f.span_m], [root, f.span_m], [root, 0]];
  if (s.fin_outline_m?.length) return s.fin_outline_m;
  if (s.fin_round) return Array.from({ length: 33 }, (_, i) => [root / 2 * (1 - Math.cos(Math.PI * i / 32)), f.span_m * Math.sin(Math.PI * i / 32)]);
  return [[0, 0], [f.sweep_length_m, f.span_m], [f.sweep_length_m + f.tip_chord_m, f.span_m], [root, 0]];
}

export function shapeOf(s: Sketch, p: Part): THREE.Group {
  const g = new THREE.Group(), put = (geo: THREE.BufferGeometry | THREE.BufferGeometry[], m: THREE.Material) => { for (const x of [geo].flat()) g.add(new THREE.Mesh(x, m)); };
  if (s.fins && p.fins) {
    const { count, span_m: span } = s.fins, r = (s.fits_m ?? 1) / 2, step = Math.PI * 2 / count, root = p.length_m, wings = s.kind === 'wings', lean = -(s.fins.cant_deg ?? 0) * Math.PI / 180;
    // Each stands on the +x side first, leans about the middle of its foot, then goes to its place.
    const stand = (geo: THREE.BufferGeometry, i: number) => geo.translate(0, -root / 2, 0).rotateX(lean).translate(0, root / 2, 0).rotateY(-((wings ? 0 : step / 2) + i * step));
    if (s.fins.tube) {
      const o = span / 2, w = s.wall_m;
      for (let i = 0; i < count; i++) for (const b of turned([[o - w, 0], [o, 0], [o, root], [o - w, root], [o - w, 0]])) put(stand(b.translate(r + o, 0, 0), i), outside(s));
      return g;
    }
    if (wings) { for (let i = 0; i < 2; i++) put(stand(wing(finPoints(s), r, root, s.thick_m ?? 0.1), i), outside(s)); return g; }
    // The foot reaches a little into the round body, so that no gap shows.
    const deep = r - Math.sqrt(Math.max(r * r - s.wall_m * s.wall_m / 4, 0)) + s.wall_m * 0.2;
    const plate = new THREE.Shape([new THREE.Vector2(r - deep, root), new THREE.Vector2(r - deep, 0), ...[...finPoints(s)].reverse().map(([x, y]) => new THREE.Vector2(r + y, root - x))]);
    for (let i = 0; i < count; i++) put(stand(new THREE.ExtrudeGeometry(plate, { depth: s.wall_m, bevelEnabled: false }).translate(0, 0, -s.wall_m / 2), i), outside(s));
    return g;
  }
  if (s.brakes) {
    const b = s.brakes, r = (s.fits_m ?? 1) / 2, t = Math.max(s.wall_m, r * 0.012), step = Math.PI * 2 / b.count, half = b.wide_m / 2 / r, deep = b.tall_m / 12, m = outside(s);
    // A piece of the round body, its middle on the +x side.
    const sheet = (from: number, to: number, low: number, high: number) => { const a = new THREE.Shape(); a.absarc(0, 0, to, -half, half, false); a.absarc(0, 0, from, half, -half, true); return new THREE.ExtrudeGeometry(a, { depth: high - low, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2).translate(0, low, 0); };
    const plate = mergeGeometries([sheet(r + 0.3 * t, r + 1.3 * t, 0, b.tall_m), ...[-1, 1].map(k => new THREE.BoxGeometry(deep, b.tall_m * 0.92, t).toNonIndexed().translate(r - deep / 2 + 0.2 * t, b.tall_m * 0.5, k * b.wide_m * 0.3))].map(x => x.index ? x.toNonIndexed() : x)).translate(-r, -b.tall_m, 0), well = sheet(r - 0.5 * t, r + 0.25 * t, b.tall_m * 0.02, b.tall_m * 0.98), dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9 });
    for (let i = 0; i < b.count; i++) {
      const side = new THREE.Group(), flap = new THREE.Mesh(plate, m); side.rotation.y = -(step / 2 + i * step); side.name = 'flapside';
      flap.name = 'flap'; flap.userData.r = r; flap.position.set(r, b.tall_m, 0); side.add(flap, new THREE.Mesh(well, dark)); g.add(side);
    }
    return g;
  }
  if (s.legs) {
    const l = s.legs, r = (s.fits_m ?? 1) / 2, apart = Math.min(0.3 * (l.reach_m + l.drop_m), 0.6 * r), step = Math.PI * 2 / l.count, m = outside(s);
    const rod = (a: THREE.Vector3, b: THREE.Vector3, wide: number) => new THREE.CylinderGeometry(wide / 2, wide / 2, a.distanceTo(b), 14).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const foot = new THREE.Vector3(l.reach_m, -l.drop_m, 0), t = Math.max(3 * s.wall_m, l.pad_m * 0.05), ankle = foot.clone().add(new THREE.Vector3(0, l.tube_m / 2 + t, 0));
    // Everything below the hinge turns as one. The brace slides out by itself.
    const low = mergeGeometries([...[-1, 1].map(k => rod(new THREE.Vector3(0, 0, k * apart), ankle, l.tube_m)), rod(new THREE.Vector3(0, 0, -apart), new THREE.Vector3(0, 0, apart), l.tube_m * 0.8), new THREE.CylinderGeometry(l.pad_m * 0.32, l.pad_m / 2, t * 2, 28).translate(foot.x, foot.y + t, 0), new THREE.SphereGeometry(l.tube_m * 0.62, 14, 10).translate(ankle.x, ankle.y, 0)]);
    for (let i = 0; i < l.count; i++) {
      const leg = new THREE.Group(), pivot = new THREE.Mesh(low, m), brace = new THREE.Mesh(new THREE.CylinderGeometry(l.tube_m * 0.42, l.tube_m / 2, 1, 14), m);
      leg.name = 'leg'; leg.rotation.y = -(step / 2 + i * step); leg.userData = { r, reach: ankle.x, drop: -ankle.y, brace: l.brace_m, turn: Math.PI / 2 - Math.atan2(ankle.y, ankle.x), wide: l.tube_m };
      leg.add(pivot, brace); g.add(leg);
    }
    swing(g, 1);
    return g;
  }
  const up = rising(p), low = up[0]!, high = up.at(-1)!;
  put(turned([[0, low[1]], ...up, ...(high[0] > 1e-6 ? [[0, high[1]] as [number, number]] : [])]), outside(s));
  if (s.engine) {
    const e = (p.mouth_m ?? s.engine.exit_diameter_m) / 2, below = p.overhang_m ?? 0;
    // A bell: narrow at the throat, wide at the mouth.
    const bell = Array.from({ length: 13 }, (_, i): [number, number] => { const u = i / 12; return [e * (0.26 + 0.74 * Math.pow(1 - u, 0.62)), -below + u * (below + 0.02)]; });
    for (const [x, z] of p.nozzles_m ?? [[0, 0]]) {
      for (const b of turned(bell)) put(b.translate(x, 0, z), stuff(['engine_metal', [0.33, 0.31, 0.29], 0.95, 0.36]));
      for (const b of turned(bell.map(([r, y]): [number, number] => [r * 0.985, y]))) put(b.translate(x, 0, z), stuff(['nozzle_inside', [0.05, 0.045, 0.042], 0.5, 0.65], THREE.DoubleSide));
      put(new THREE.TorusGeometry(e, e * 0.025, 6, ROUND).rotateX(Math.PI / 2).translate(x, -below, z), stuff(['engine_metal', [0.33, 0.31, 0.29], 0.95, 0.36]));
    }
  }
  const wide = (y: number) => { for (let i = 1; i < up.length; i++) { const [a, b] = [up[i - 1]!, up[i]!]; if (y <= b[1] && b[1] > a[1]) return a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]); } return high[0]; };
  const dark = stuff(['nozzle_inside', [0.05, 0.045, 0.042], 0.5, 0.65], THREE.DoubleSide), long = p.length_m, most = p.diameter_m / 2;
  if (s.kind === 'capsule') {
    // Heat shield, and a window for each of the crew.
    const t = Math.max(s.shield_m ?? 0, most * 0.03); put(turned([[0, -t], [low[0] * 0.8, -t * 0.8], [low[0], 0], [0, 0]]), dark);
    const y = long * 0.55, r = wide(y), tilt = Math.atan2(wide(y - long * 0.05) - wide(y + long * 0.05), long * 0.1), n = Math.min(s.crew ?? 0, 6), size = Math.min(r * 0.3, long * 0.16);
    for (let i = 0; i < n; i++) put(new THREE.CylinderGeometry(size / 2, size / 2, r * 0.05, 20).rotateZ(-Math.PI / 2 + tilt).translate(r, y, 0).rotateY((i - (n - 1) / 2) * 0.55), dark);
  }
  if (s.kind === 'escape') for (let i = 0; i < 4; i++) { const y = long * 0.45, r = wide(y), e = Math.max(r * 0.35, most * 0.08); put(new THREE.CylinderGeometry(e * 0.45, e, e * 2.2, 16, 1, true).rotateZ(0.5).translate(r + e * 0.7, y, 0).rotateY(i * Math.PI / 2), dark); }
  if (s.kind === 'rcs') for (let i = 0; i < 4; i++) for (const k of [-1, 1]) { const y = long / 2, r = wide(y), e = Math.min(r * 0.09, long * 0.2); put(new THREE.CylinderGeometry(e * 0.4, e, e * 1.8, 14, 1, true).rotateX(k * -Math.PI / 2).translate(r + e * 0.5, y, k * e * 1.1).rotateY((i + 0.5) * Math.PI / 2), dark); }
  return g;
}

/** A thick wing on the +x side: rounded in front, thin at the back, thinner towards its tip. */
function wing(pts: [number, number][], r: number, root: number, thick: number): THREE.BufferGeometry {
  const M = 10, N = 12, span = Math.max(...pts.map(q => q[1])), at = (y: number) => {
    const xs: number[] = []; for (let i = 0; i < pts.length; i++) { const [a, b] = [pts[i]!, pts[(i + 1) % pts.length]!]; if (a[1] === b[1]) { if (Math.abs(a[1] - y) < 1e-9) xs.push(a[0], b[0]); } else if (y >= Math.min(a[1], b[1]) - 1e-9 && y <= Math.max(a[1], b[1]) + 1e-9) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); }
    return [Math.min(...xs), Math.max(...xs)] as const;
  };
  const pos: number[] = [], ix: number[] = [], foot = at(0)[1] - at(0)[0];
  for (let j = 0; j <= M; j++) {
    const y = span * j / M, [a, b] = at(y), t = thick / 2 * Math.min(1, Math.max(0.12, (b - a) / foot));
    for (let i = 0; i < 2 * N; i++) { const u = i <= N ? i / N : (2 * N - i) / N, half = t * 2.6 * Math.sqrt(u) * (1 - u); pos.push(r - (j ? 0 : thick * 0.3) + y, root - (a + (b - a) * u), (i <= N ? 1 : -1) * half); }
  }
  for (let j = 0; j < M; j++) for (let i = 0; i < 2 * N; i++) { const a = j * 2 * N + i, b = j * 2 * N + (i + 1) % (2 * N); ix.push(a, b, a + 2 * N, b, b + 2 * N, a + 2 * N); }
  for (let i = 1; i < 2 * N - 1; i++) ix.push(M * 2 * N, M * 2 * N + i, M * 2 * N + i + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}

const contents: Record<string, number[]> = { liquid_oxygen: [0.55, 0.72, 0.86], liquid_hydrogen: [0.8, 0.86, 0.9], kerosene: [0.62, 0.4, 0.2], alcohol: [0.7, 0.74, 0.7], nitrogen_tetroxide: [0.5, 0.2, 0.08], nitric_acid: [0.62, 0.42, 0.14] };
/** What shows in the cutaway. */
export function insideOf(s: Sketch, p: Part): THREE.Group {
  const g = new THREE.Group(), up = rising(p), thin = (r: number) => Math.max(r - s.wall_m - r * 0.01, 0);
  const add = (name: string, geo: THREE.BufferGeometry[], m: THREE.Material) => { const all = new THREE.Group(); all.name = name; for (const x of geo) all.add(new THREE.Mesh(x, m)); g.add(all); };
  if (s.kind === 'tank' && p.tanks) {
    // Rounded at both ends, like the tank's domes.
    const long = p.length_m, at = (y: number) => { for (let i = 1; i < up.length; i++) { const [a, b] = [up[i - 1]!, up[i]!]; if (y <= b[1] && b[1] > a[1]) return a[0] + (b[0] - a[0]) * Math.max(0, (y - a[1]) / (b[1] - a[1])); } return up.at(-1)![0]; };
    const r0 = thin(up[0]![0]), r1 = thin(up.at(-1)![0]), d0 = Math.min(r0 * 0.707, long * 0.45), d1 = Math.min(r1 * 0.707, long * 0.45), pts: [number, number][] = [];
    for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; pts.push([Math.min(r0 * Math.sin(a), thin(at(d0 * (1 - Math.cos(a))))), s.wall_m + d0 * (1 - Math.cos(a))]); }
    for (const [r, y] of up) if (y > d0 * 1.02 + s.wall_m && y < long - d1 * 1.02) pts.push([thin(r), y]);
    for (let i = 8; i >= 0; i--) { const a = i / 8 * Math.PI / 2; pts.push([Math.min(r1 * Math.sin(a), thin(at(long - d1 * (1 - Math.cos(a))))), long - s.wall_m - d1 * (1 - Math.cos(a))]); }
    add(s.holds!, turned(pts), new THREE.MeshStandardMaterial({ color: new THREE.Color(...(contents[s.holds!] ?? [0.6, 0.6, 0.6]) as [number, number, number]), roughness: 0.3 }));
  }
  if (p.recovery) {
    const cloth = p.made_of.filter(m => m.what === 'parachutes' || m.what === 'lines').reduce((a, m) => a + m.volume_m3 * 2.5, 0), r = thin(Math.min(...up.map(q => q[0]))) * 0.95, tall = Math.min(cloth / (Math.PI * r * r), p.length_m * (s.kind === 'capsule' ? 0.4 : 0.98)), y = s.kind === 'capsule' ? p.length_m * 0.97 - tall : (p.length_m - tall) / 2;
    add('packed parachutes', turned([[0, y], [r, y], [r, y + tall], [0, y + tall]]), stuff(['ripstop_nylon', [0.86, 0.17, 0.02], 0, 0.85]));
  }
  const load = p.made_of.find(m => /^(flight computer|experiment|gas bottles|instruments)/.test(m.what));
  if (load && load.volume_m3 > 0) {
    const r = thin(Math.min(...up.map(q => q[0]).filter(q => q > 0.01))) * 0.8, tall = Math.min(load.volume_m3 / (Math.PI * r * r), p.length_m * 0.5);
    add(load.what, turned([[0, load.at_m - tall / 2], [r, load.at_m - tall / 2], [r, load.at_m + tall / 2], [0, load.at_m + tall / 2]]), stuff(load.material === 'titanium' ? ['titanium_grey', [0.34, 0.33, 0.32], 0.9, 0.4] : ['electronics', [0.05, 0.12, 0.09], 0.2, 0.6]));
  }
  return g;
}
