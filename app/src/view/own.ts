// The look of parts the player makes: turned bodies, engine bells and flat fins, made from the sketch.
import * as THREE from 'three';
import type { Part, Sketch } from '../contract.ts';

const ROUND = 48;
/** [name, colour, metal, roughness]. The name also picks the surface in surface.ts. */
const finishes: Record<string, [string, number[], number, number]> = {
  white: ['tank_white', [0.8, 0.81, 0.8], 0, 0.42], black: ['tank_black', [0.018, 0.018, 0.02], 0, 0.45], orange: ['painted_orange', [0.86, 0.17, 0.02], 0, 0.4],
  foam: ['foam_orange', [0.48, 0.145, 0.032], 0, 0.92], green: ['primer_green', [0.22, 0.27, 0.09], 0.1, 0.6],
};
const bare: [RegExp, [string, number[], number, number]][] = [
  [/carbon_nomex/, ['carbon_nomex_panel', [0.022, 0.024, 0.028], 0.1, 0.42]], [/fiberglass/, ['fiberglass_panel', [0.78, 0.77, 0.7], 0, 0.5]], [/titanium/, ['titanium_grey', [0.34, 0.33, 0.32], 0.9, 0.4]],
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
    const { count, span_m: span } = s.fins, r = (s.fits_m ?? 1) / 2, step = Math.PI * 2 / count, root = p.length_m, lean = -(s.fins.cant_deg ?? 0) * Math.PI / 180;
    // Each stands on the +x side first, leans about the middle of its foot, then goes to its place.
    const stand = (geo: THREE.BufferGeometry, i: number) => geo.translate(0, -root / 2, 0).rotateX(lean).translate(0, root / 2, 0).rotateY(-(step / 2 + i * step));
    if (s.fins.tube) {
      const o = span / 2, w = s.wall_m;
      for (let i = 0; i < count; i++) for (const b of turned([[o - w, 0], [o, 0], [o, root], [o - w, root], [o - w, 0]])) put(stand(b.translate(r + o, 0, 0), i), outside(s));
      return g;
    }
    // The foot reaches a little into the round body, so that no gap shows.
    const deep = r - Math.sqrt(Math.max(r * r - s.wall_m * s.wall_m / 4, 0)) + s.wall_m * 0.2;
    const plate = new THREE.Shape([new THREE.Vector2(r - deep, root), new THREE.Vector2(r - deep, 0), ...[...finPoints(s)].reverse().map(([x, y]) => new THREE.Vector2(r + y, root - x))]);
    for (let i = 0; i < count; i++) put(stand(new THREE.ExtrudeGeometry(plate, { depth: s.wall_m, bevelEnabled: false }).translate(0, 0, -s.wall_m / 2), i), outside(s));
    return g;
  }
  const up = rising(p), low = up[0]!, high = up.at(-1)!;
  put(turned([[0, low[1]], ...up, ...(high[0] > 1e-6 ? [[0, high[1]] as [number, number]] : [])]), outside(s));
  if (s.engine) {
    const e = s.engine.exit_diameter_m / 2, below = p.overhang_m ?? 0;
    // A bell: narrow at the throat, wide at the mouth.
    const bell = Array.from({ length: 13 }, (_, i): [number, number] => { const u = i / 12; return [e * (0.26 + 0.74 * Math.pow(1 - u, 0.62)), -below + u * (below + 0.02)]; });
    for (const [x, z] of p.nozzles_m ?? [[0, 0]]) {
      for (const b of turned(bell)) put(b.translate(x, 0, z), stuff(['engine_metal', [0.33, 0.31, 0.29], 0.95, 0.36]));
      for (const b of turned(bell.map(([r, y]): [number, number] => [r * 0.985, y]))) put(b.translate(x, 0, z), stuff(['nozzle_inside', [0.05, 0.045, 0.042], 0.5, 0.65], THREE.DoubleSide));
      put(new THREE.TorusGeometry(e, e * 0.025, 6, ROUND).rotateX(Math.PI / 2).translate(x, -below, z), stuff(['engine_metal', [0.33, 0.31, 0.29], 0.95, 0.36]));
    }
  }
  return g;
}

const contents: Record<string, number[]> = { liquid_oxygen: [0.55, 0.72, 0.86], liquid_hydrogen: [0.8, 0.86, 0.9], kerosene: [0.62, 0.4, 0.2], alcohol: [0.7, 0.74, 0.7], nitrogen_tetroxide: [0.5, 0.2, 0.08], nitric_acid: [0.62, 0.42, 0.14] };
/** What shows in the cutaway. */
export function insideOf(s: Sketch, p: Part): THREE.Group {
  const g = new THREE.Group(), up = rising(p), thin = (r: number) => Math.max(r - s.wall_m - r * 0.01, 0);
  const add = (name: string, geo: THREE.BufferGeometry[], m: THREE.Material) => { const all = new THREE.Group(); all.name = name; for (const x of geo) all.add(new THREE.Mesh(x, m)); g.add(all); };
  if (p.tanks) {
    // Rounded at both ends, like the tank's domes.
    const long = p.length_m, at = (y: number) => { for (let i = 1; i < up.length; i++) { const [a, b] = [up[i - 1]!, up[i]!]; if (y <= b[1] && b[1] > a[1]) return a[0] + (b[0] - a[0]) * Math.max(0, (y - a[1]) / (b[1] - a[1])); } return up.at(-1)![0]; };
    const r0 = thin(up[0]![0]), r1 = thin(up.at(-1)![0]), d0 = Math.min(r0 * 0.707, long * 0.45), d1 = Math.min(r1 * 0.707, long * 0.45), pts: [number, number][] = [];
    for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; pts.push([Math.min(r0 * Math.sin(a), thin(at(d0 * (1 - Math.cos(a))))), s.wall_m + d0 * (1 - Math.cos(a))]); }
    for (const [r, y] of up) if (y > d0 * 1.02 + s.wall_m && y < long - d1 * 1.02) pts.push([thin(r), y]);
    for (let i = 8; i >= 0; i--) { const a = i / 8 * Math.PI / 2; pts.push([Math.min(r1 * Math.sin(a), thin(at(long - d1 * (1 - Math.cos(a))))), long - s.wall_m - d1 * (1 - Math.cos(a))]); }
    add(s.holds!, turned(pts), new THREE.MeshStandardMaterial({ color: new THREE.Color(...(contents[s.holds!] ?? [0.6, 0.6, 0.6]) as [number, number, number]), roughness: 0.3 }));
  }
  if (p.recovery) {
    const cloth = p.made_of.filter(m => m.what === 'parachutes' || m.what === 'lines').reduce((a, m) => a + m.volume_m3 * 2.5, 0), r = thin(Math.min(...up.map(q => q[0]))) * 0.95, tall = Math.min(cloth / (Math.PI * r * r), p.length_m * 0.98), y = (p.length_m - tall) / 2;
    add('packed parachutes', turned([[0, y], [r, y], [r, y + tall], [0, y + tall]]), stuff(['ripstop_nylon', [0.86, 0.17, 0.02], 0, 0.85]));
  }
  return g;
}
