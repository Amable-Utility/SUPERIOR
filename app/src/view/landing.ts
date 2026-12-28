// The landing aid: a thin ring and a sparse grid on the ground straight below a rocket that comes down on its engine.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { add, clamp, scale, smooth } from './math.ts';

/** Squares across the grid, and points round the ring. */
const N = 8, ROUND = 64, COLOUR = new THREE.Color('#dde5ec');

export class LandingAid {
  readonly mesh: THREE.LineSegments;
  /** Where a label for it belongs, in pixels of the page, and how strongly it shows. Null while there is none. */
  label: { x: number; y: number; strength: number } | null = null;
  /** Metres below the rocket that the camera should take in too. */
  room = 0;
  private readonly flat: [number, number][] = []; private readonly high = new Float32Array((N + 1) ** 2); private asked = -1e9; private wide = 0;
  constructor() {
    const lines = this.flat, across = (i: number) => i / N * 2 - 1;
    for (let i = 0; i <= N; i++) for (let k = 0; k < N; k++) lines.push([across(i), across(k)], [across(i), across(k + 1)], [across(k), across(i)], [across(k + 1), across(i)]);
    const grid = lines.length, r = 0.5, on = (a: number, q = r): [number, number] => [Math.cos(a) * q, Math.sin(a) * q];
    for (let i = 0; i < ROUND; i++) lines.push(on(i / ROUND * Math.PI * 2), on((i + 1) / ROUND * Math.PI * 2));
    for (let i = 0; i < 4; i++) lines.push(on(i * Math.PI / 2, r * 0.9), on(i * Math.PI / 2, r * 1.1));
    // The grid fades towards its edge.
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lines.length * 3), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(lines.flatMap(([x, z], i) => [COLOUR.r, COLOUR.g, COLOUR.b, i < grid ? 0.3 * smooth(1, 0.35, Math.hypot(x, z)) : 0.85]), 4));
    this.mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 30;
  }
  /** `below`: the ground under the rocket. `ground`: how high it lies there at metres along `east` and `south`. All as the camera sees it. */
  show(below: V3, up: V3, east: V3, south: V3, height_m: number, long_m: number, clock: number, ground: (east_m: number, south_m: number) => number, cam: THREE.PerspectiveCamera, w: number, h: number) {
    const strength = smooth(1000, 650, height_m), wide = Math.max(long_m * 1.6, height_m * 0.3); this.label = null; this.room = height_m * smooth(long_m * 4.5, long_m * 2.5, height_m);
    this.mesh.visible = strength > 0.01; if (!this.mesh.visible) return;
    // The shape of the ground is asked for a few times a second.
    if (Math.abs(clock - this.asked) > 0.12 || Math.abs(wide / this.wide - 1) > 0.2) {
      this.asked = clock; this.wide = wide; const all = this.high, p = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i <= N; i++) for (let k = 0; k <= N; k++) all[i * (N + 1) + k] = ground((i / N * 2 - 1) * wide, (k / N * 2 - 1) * wide);
      const at = (x: number, z: number) => { const a = clamp((x + 1) / 2) * N, b = clamp((z + 1) / 2) * N, i = Math.min(Math.floor(a), N - 1), k = Math.min(Math.floor(b), N - 1), u = a - i, t = b - k, q = (m: number, n: number) => all[(i + m) * (N + 1) + k + n]!; return (q(0, 0) * (1 - t) + q(0, 1) * t) * (1 - u) + (q(1, 0) * (1 - t) + q(1, 1) * t) * u; };
      this.flat.forEach(([x, z], i) => p.setXYZ(i, x, at(x, z) / wide + 0.012, z)); p.needsUpdate = true;
    }
    const s = this.wide, X = (a: V3) => new THREE.Vector3(a.x, a.y, a.z);
    this.mesh.matrixAutoUpdate = false; this.mesh.matrix.makeBasis(X(scale(east, s)), X(scale(up, s)), X(scale(south, s))).setPosition(below.x, below.y, below.z); this.mesh.matrixWorldNeedsUpdate = true;
    (this.mesh.material as THREE.LineBasicMaterial).opacity = strength;
    // Beside the ring, on the right as seen from here.
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), a = Math.atan2(right.dot(X(south)), right.dot(X(east))), e = add(add(below, east, Math.cos(a) * s * 0.52), south, Math.sin(a) * s * 0.52), p = X(e).project(cam);
    if (p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1) this.label = { x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h, strength };
  }
  hide() { this.mesh.visible = false; this.label = null; this.room = 0; }
}
