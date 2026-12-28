// Folds in the wall of a part that hit the ground. The flight core says where, how deep and how wide.
import * as THREE from 'three';

/** [height above the foot of the part, angle round it from x towards z, depth, width] */
export type Fold = [number, number, number, number];
/** A crushed part never gets more triangles than this. */
const MOST = 9_000;

/** How far the wall is pushed in, and how that changes round the part and along it, per metre. */
function push(folds: Fold[], y: number, a: number, r: number): [number, number, number] {
  let d = 0, ds = 0, dy = 0;
  for (const [fy, fa, deep, wide] of folds) {
    const w = wide * 0.55, py = (y - fy) / w; if (py > 2.6 || py < -2.6) continue;
    let da = a - fa; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2; const ps = da * r / w; if (ps > 2.6 || ps < -2.6) continue;
    // In at the middle, and bulging out a little all round, as sheet metal does.
    const q = py * py + ps * ps, e = Math.exp(-q) * deep; d += e * (1 - 0.55 * q); const slope = e * (-2 * (1 - 0.55 * q) - 1.1) / w; ds += slope * ps; dy += slope * py;
  }
  return [d, ds, dy];
}

/** The same shape with the folds in it. `into` leads from the mesh to the part standing on its foot. */
export function dented(g: THREE.BufferGeometry, into: THREE.Matrix4, folds: Fold[]): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g, names = Object.keys(flat.attributes).filter(n => flat.attributes[n]!.array.length === flat.attributes[n]!.itemSize * flat.attributes.position!.count), size = names.map(n => flat.attributes[n]!.itemSize);
  const at = names.indexOf('position'), nor = names.indexOf('normal'), reach = Math.max(...folds.map(f => f[3])) * 1.6;
  const low = Math.min(...folds.map(f => f[0])) - reach, high = Math.max(...folds.map(f => f[0])) + reach, p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3();
  const turn = new THREE.Matrix3().getNormalMatrix(into), back = into.clone().invert(), unturn = new THREE.Matrix3().getNormalMatrix(back);
  type Point = number[][];
  const read = (i: number): Point => names.map((name, k) => { const a = flat.attributes[name]!; return Array.from({ length: size[k]! }, (_, c) => a.getComponent(i, c)); });
  const middle = (a: Point, b: Point): Point => a.map((x, k) => x.map((v, c) => (v + b[k]![c]!) / 2)), place = (x: Point, to: THREE.Vector3) => to.fromArray(x[at]!).applyMatrix4(into);
  const long = (a: Point, b: Point) => place(a, p).distanceToSquared(place(b, q)), out: Point[] = [];
  // Only what lies near a fold needs to be fine.
  const near = (t: Point[]) => {
    const v = t.map(x => { place(x, p); return [p.x, p.y, p.z] as const; }), mid = [0, 1, 2].map(k => v.reduce((m, x) => m + x[k]!, 0) / 3), size2 = Math.max(...v.map(x => Math.hypot(x[0] - mid[0]!, x[1] - mid[1]!, x[2] - mid[2]!)));
    return folds.some(([y, a, , w]) => { const r = Math.hypot(mid[0]!, mid[2]!), far = size2 + 1.5 * w; return Math.abs(mid[1]! - y) < far && Math.hypot(mid[0]! - r * Math.cos(a), mid[2]! - r * Math.sin(a)) < far; });
  };
  // Cut the longest side in half until it is fine enough to bend. Neighbours share that side, so no gaps open.
  let fine = Math.min(...folds.map(f => f[3])) * 0.5;
  // Too many triangles: start again a little coarser, so that all folds stay equally good.
  for (let tries = 0; ; tries++, fine *= 1.45) {
    const todo: Point[] = []; out.length = 0; for (let i = flat.attributes.position!.count - 1; i >= 0; i--) todo.push(read(i));
    const own = todo.length, full = () => (out.length + todo.length - own) / 3 > MOST;
    while (todo.length && (tries > 7 || !full())) {
      const a = todo.pop()!, b = todo.pop()!, c = todo.pop()!, ab = long(a, b), bc = long(b, c), ca = long(c, a), most = Math.max(ab, bc, ca);
      if (most < fine * fine || full() || !near([a, b, c])) { out.push(a, b, c); continue; }
      if (most === ab) { const m = middle(a, b); todo.push(c, m, a, c, b, m); } else if (most === bc) { const m = middle(b, c); todo.push(m, b, a, c, m, a); } else { const m = middle(c, a); todo.push(m, b, a, c, b, m); }
    }
    if (!todo.length) break;
  }
  const made = new THREE.BufferGeometry(), data = size.map(s => new Float32Array(out.length * s));
  out.forEach((x, i) => {
    place(x, p); const r = Math.hypot(p.x, p.z), a = Math.atan2(p.z, p.x);
    if (r > 1e-4 && p.y > low && p.y < high) {
      const [d, ds, dy] = push(folds, p.y, a, r), k = Math.max(0.1, 1 - d / r), rx = p.x / r, rz = p.z / r;
      p.x *= k; p.z *= k; x[at] = p.applyMatrix4(back).toArray();
      if (nor >= 0) { n.fromArray(x[nor]!).applyMatrix3(turn).normalize(); const face = n.x * rx + n.z * rz; n.x += -rz * ds * face; n.z += rx * ds * face; n.y += dy * face; x[nor] = n.applyMatrix3(unturn).normalize().toArray(); }
    }
    x.forEach((v, k) => data[k]!.set(v, i * size[k]!));
  });
  names.forEach((name, k) => made.setAttribute(name, new THREE.BufferAttribute(data[k]!, size[k]!)));
  return made;
}
