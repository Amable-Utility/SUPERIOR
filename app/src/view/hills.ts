// The hills around a site. Their heights come from the flight core, so what flies into one hits it.
import * as THREE from 'three';
import type { Site } from '../contract.ts';
import { smooth } from './math.ts';
import { EARTH_R, groundGlsl, type Sky } from './sky.ts';

/** Asks the core how high the land is at places so far east and south of the site. */
export type Survey = (site: Site, at: [number, number][]) => Promise<number[]>;
const ROUND = 224, RINGS = 52, FROM = 1450, TO = 15_200;
const far = (i: number) => FROM * (TO / FROM) ** (i / (RINGS - 1));

export class Hills {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  survey: Survey | null = null;
  onReady = () => {};
  private high: Float32Array | null = null; private key = '';
  /** Height of the ground at the pad, from the rocket's tail. Further away the ground is at zero, as in the core. */
  private deep = { value: 0 };

  constructor(sky: Sky) {
    const m = new THREE.ShaderMaterial({
      uniforms: { ...sky.u, uDeep: this.deep },
      vertexShader: `uniform float uDeep; varying vec3 vAt, vN; void main() { float d = length(position.xz); vN = normal; vAt = vec3(position.x, position.y - d * d / ${2 * EARTH_R}.0 + uDeep * (1.0 - smoothstep(1500.0, 6000.0, d)), position.z); gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0); }`,
      fragmentShader: groundGlsl + `varying vec3 vAt, vN; uniform float uDeep;
void main() {
  vec3 at = vAt - vec3(0.0, uDeep, 0.0), way = at - uPad, up = normalize(vec3(at.x, R, at.z)), n = normalize(vN); float t = length(way), w; vec3 d = way / t;
  // Gullies and ridges too small for the mesh.
  if (uOct > 3) { vec3 q = vec3(at.xz / 170.0, 5.0); float a = fbm(q, 3); tilt_ = vec3(a - fbm(q + vec3(.12, 0, 0), 3), 0.0, a - fbm(q + vec3(0, .12, 0), 3)) * min(1.0, at.y * .02) * 4.0; }
  tilt_ += n / max(n.y, .2) - up;
  gl_FragColor = vec4(haze_(ground(at, uPlanet * up, up, d, t, w), way), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}` });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), m); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.layers.set(0);
  }

  async set(site: Site) {
    const key = site.id; if (key === this.key || !this.survey) return; this.key = key; this.high = null; this.mesh.visible = false;
    if (site.terrain || site.surface !== 'desert_soil' && site.surface !== 'dry_lakebed') return;
    const at: [number, number][] = []; for (let i = 0; i < RINGS; i++) for (let k = 0; k < ROUND; k++) { const a = k / ROUND * Math.PI * 2, d = far(i); at.push([Math.cos(a) * d, Math.sin(a) * d]); }
    const high = await this.survey(site, at); if (key !== this.key) return;
    this.high = Float32Array.from(high);
    const pos = new Float32Array(at.length * 3), ix: number[] = []; at.forEach(([x, z], i) => pos.set([x, high[i]!, z], i * 3));
    for (let i = 0; i < RINGS - 1; i++) for (let k = 0; k < ROUND; k++) { const a = i * ROUND + k, b = i * ROUND + (k + 1) % ROUND; ix.push(a, b, a + ROUND, b, b + ROUND, a + ROUND); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
    this.mesh.geometry.dispose(); this.mesh.geometry = g; this.mesh.visible = true; this.onReady();
  }
  sink(ground_y: number) { this.deep.value = ground_y; }

  /** Height of the drawn land above the level of the site, m. */
  at(x: number, z: number): number {
    const d = Math.hypot(x, z); if (!this.high || d <= FROM || d >= TO) return 0;
    const r = Math.log(d / FROM) / Math.log(TO / FROM) * (RINGS - 1), a = ((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * ROUND, i = Math.min(Math.floor(r), RINGS - 2), k = Math.floor(a) % ROUND, u = r - i, w = a - Math.floor(a), h = this.high;
    const row = (i: number) => h[i * ROUND + k]! * (1 - w) + h[i * ROUND + (k + 1) % ROUND]! * w;
    return row(i) * (1 - u) + row(i + 1) * u;
  }
  /** The same, seen from a rocket whose pad stands above the land. */
  floor(x: number, z: number, ground_y: number) { return this.at(x, z) + ground_y * (1 - smooth(1500, 6000, Math.hypot(x, z))); }
}
