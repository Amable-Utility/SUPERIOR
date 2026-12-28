// The holes that parts dig when they hit the ground fast: a dark pit with a rim of thrown earth.
import * as THREE from 'three';
import type { BodyPose, Layout, V3 } from '../contract.ts';
import { add, dot, scale, sub, turn, unit, v } from './math.ts';

const MOST = 8, AROUND = 28;
/** Profile of the pit: distance from the middle, height, shade, and how much it covers. */
const RINGS: [number, number, number, number][] = [[0, 0.05, 0.10, 1], [0.35, 0.055, 0.12, 1], [0.6, 0.11, 0.3, 1], [0.85, 0.24, 0.62, 1], [1.05, 0.19, 0.7, 1], [1.45, 0.07, 0.75, 0.8], [2.1, 0.03, 0.8, 0]];

function pit(): THREE.BufferGeometry {
  const at: number[] = [], tint: number[] = [], ix: number[] = [], g = new THREE.BufferGeometry();
  RINGS.forEach(([r, h, dark, cover], k) => {
    for (let i = 0; i < AROUND; i++) {
      const a = i / AROUND * Math.PI * 2, rough = Math.sin(a * 3 + k) * 0.5 + Math.sin(a * 7 + k * 2.3) * 0.3 + Math.sin(a * 13 + k * 5.1) * 0.35, out = r * (1 + 0.09 * rough), s = dark * (1 + 0.12 * Math.sin(a * 11 + k * 3));
      at.push(Math.cos(a) * out, Math.max(0.03, h * (1 + 0.45 * rough)), Math.sin(a) * out); tint.push(0.30 * s, 0.215 * s, 0.13 * s, cover);
      if (k) { const j = (i + 1) % AROUND, p = (k - 1) * AROUND, q = k * AROUND; ix.push(p + i, p + j, q + i, p + j, q + j, q + i); }
    }
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 4)); g.setIndex(ix); g.computeVertexNormals();
  return g;
}

export class Holes {
  readonly group = new THREE.Group();
  constructor() {
    const g = pit(), m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -40 });
    for (let i = 0; i < MOST; i++) { const x = new THREE.Mesh(g, m); x.receiveShadow = false; x.renderOrder = -1; x.visible = false; x.rotation.y = i * 2.4; this.group.add(x); }
  }
  set(bodies: BodyPose[] | null, layout: Layout | null, origin: V3) {
    const found: { at: V3; size: number; up: V3 }[] = [];
    for (const b of bodies ?? []) {
      if (!b.landing || !layout) continue;
      const { ground, pieces } = b.landing, up = unit(add(ground, v(0, 6.371e6, 0)));
      for (const p of pieces) {
        const x = p.surface ? null : layout.parts.find(x => x.stage === p.stage && x.index === p.index && !x.surface); if (!x) continue;
        const ends = [x.base_m + p.crushed_m[0], x.base_m + x.part.length_m - p.crushed_m[1]].map(y => add(p.position, turn(p.attitude, v(0, y, 0)))), high = ends.map(e => dot(sub(e, ground), up));
        const low = high[0]! < high[1]! ? 0 : 1, deep = -high[low]!, top = high[1 - low]!, r = x.part.diameter_m / 2; if (deep < 0.3 * r) continue;
        // Where its middle line passes the ground, or above it when it is all gone.
        const k = top > 0 ? deep / (deep + top) : 1, on = add(ends[low]!, scale(sub(ends[1 - low]!, ends[low]!), k)), at = sub(on, scale(up, dot(sub(on, ground), up))), size = r * (1.25 + Math.min(deep / r, 6) * 0.16);
        const beside = found.find(f => Math.hypot(f.at.x - at.x, f.at.z - at.z) < (f.size + size) * 0.7);
        if (!beside) found.push({ at, size, up }); else if (size > beside.size) Object.assign(beside, { at, size });
      }
    }
    this.group.children.forEach((m, i) => { const f = found[i]; m.visible = !!f; if (f) { m.position.set(f.at.x - origin.x, f.at.y - origin.y, f.at.z - origin.z); m.scale.setScalar(f.size); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(f.up.x, f.up.y, f.up.z)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 2.4)); } });
  }
}
