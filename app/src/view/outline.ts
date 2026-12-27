// Plain shapes that cast the rocket's shadow, so that its pipes and rivets are not drawn a second time.
import * as THREE from 'three';

/** Things on this layer are drawn only from the sun, into the shadow map. */
export const SHADOW = 1;
/** The pad and its tower, left out once the rocket is high up. */
export const GROUND = 2;
/** Let everything in here cast its own shape. */
export function castAll(o: THREE.Object3D) { o.traverse(x => { if ((x as THREE.Mesh).isMesh) { x.castShadow = true; x.layers.enable(SHADOW); } }); }

const SLICES = 14, SIDES = 16;
const known = new WeakMap<THREE.BufferGeometry, Float32Array>();

/** For each height, how far the model reaches in each direction. */
function reach(meshes: THREE.Mesh[], heights: number[], into: THREE.Matrix4): number[][] {
  const out = heights.map(() => new Array<number>(SIDES).fill(0)), a = [0, 1, 2].map(() => new THREE.Vector3());
  for (const m of meshes) {
    const at = into.clone().multiply(m.matrixWorld), p = m.geometry.attributes.position!, ix = m.geometry.index!.array;
    for (let t = 0; t < ix.length; t += 3) {
      for (let k = 0; k < 3; k++) a[k]!.fromBufferAttribute(p, ix[t + k]!).applyMatrix4(at);
      const low = Math.min(a[0]!.y, a[1]!.y, a[2]!.y), high = Math.max(a[0]!.y, a[1]!.y, a[2]!.y);
      heights.forEach((h, i) => {
        if (h < low || h > high || high - low < 1e-6) return;
        const cross: [number, number][] = [];
        for (let k = 0; k < 3; k++) {
          const u = a[k]!, w = a[(k + 1) % 3]!;
          if ((u.y <= h) !== (w.y <= h)) { const f = (h - u.y) / (w.y - u.y); cross.push([u.x + (w.x - u.x) * f, u.z + (w.z - u.z) * f]); }
        }
        if (cross.length < 2) return;
        const [c, d] = cross as [[number, number], [number, number]];
        for (let s = 0; s <= 6; s++) {
          const x = c[0] + (d[0] - c[0]) * s / 6, z = c[1] + (d[1] - c[1]) * s / 6, n = Math.floor((Math.atan2(z, x) / Math.PI / 2 + 1) * SIDES) % SIDES;
          out[i]![n] = Math.max(out[i]![n]!, Math.hypot(x, z));
        }
      });
    }
  }
  return out;
}

/**
 * A turned shape that lies just inside the model from height 0 to `length`: just inside, so that it never darkens the
 * lit side of the real surface. Null where the model has no closed wall, like a lattice.
 */
export function outline(m: THREE.Object3D, length: number, material: THREE.Material): THREE.Mesh | null {
  m.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = []; m.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  if (!meshes.length) return null;
  const key = meshes[0]!.geometry; let r = known.get(key);
  const heights = Array.from({ length: SLICES }, (_, i) => length * (0.004 + 0.992 * i / (SLICES - 1)));
  if (!r) {
    const base = m.parent?.matrixWorld.clone().invert() ?? new THREE.Matrix4();
    r = Float32Array.from(reach(meshes, heights, base).map(d => Math.min(...d) * 0.985)); known.set(key, r);
  }
  if (Math.max(...r) <= 0) return null;
  // Straight stretches need only their two ends.
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < SLICES; i++) {
    const bend = i && i < SLICES - 1 ? Math.abs(r[i]! * 2 - r[i - 1]! - r[i + 1]!) : 1;
    if (bend > 0.004 * Math.max(...r)) pts.push(new THREE.Vector2(r[i]!, i === 0 ? 0 : i === SLICES - 1 ? length : heights[i]!));
  }
  const s = new THREE.Mesh(new THREE.LatheGeometry([new THREE.Vector2(0, 0), ...pts, new THREE.Vector2(0, length)], 20), material);
  s.castShadow = true; s.layers.set(SHADOW);
  return s;
}

/** A row of plain cones for the engine bells. */
export function bells(mouths: { x: number; y: number; z: number }[], radius: number, top_m: number, material: THREE.Material): THREE.Mesh[] {
  return mouths.map(p => {
    const h = Math.max(top_m - p.y, radius), g = new THREE.CylinderGeometry(radius * 0.4, radius * 0.93, h, 12).translate(p.x, p.y + h / 2, p.z), s = new THREE.Mesh(g, material);
    s.castShadow = true; s.layers.set(SHADOW);
    return s;
  });
}
