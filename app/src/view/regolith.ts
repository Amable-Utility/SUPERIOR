// The Moon's ground from close by: a disc of dust under the camera with small craters and grain, loose stones, the
// shadow of what stands on it, and the sunlight it throws back up. The ground is as round as the one the Moon is
// drawn with further off (moonAt in space.ts) and gives back light by the same law. Its craters and stones are made up.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { dice } from '../field.ts';
import { SUN } from './light.ts';
import { cross, len, scale, unit } from './math.ts';

const MOON_R = 1_737_400, WIDE = 3200, TOP = 2500;
/** Gentle hills, m: none within 150 m of the camera, so that what lands stands on flat ground, and none at the rim. */
const hills = /* glsl */`
float lump_(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
float hill_(vec2 p) { return (lump_(p / 620.0) - .38) * 72.0 + (lump_(p / 230.0 + 9.0) - .45) * 20.0; }
`;
const vertex = hills + /* glsl */`
uniform vec2 uAt; varying vec2 vUv; varying vec3 vWay, vNormal_;
#include <common>
void main() {
  vec3 p = position;
#ifdef USE_INSTANCING
  p = (instanceMatrix * vec4(p, 1.0)).xyz; vNormal_ = mat3(instanceMatrix) * normal;
#else
  float away_ = length(p.xz), rise_ = smoothstep(150.0, 700.0, away_) * smoothstep(${WIDE * 0.95}.0, ${WIDE * 0.45}.0, away_);
  vec2 q_ = uAt + p.xz; float h_ = hill_(q_); p.y = h_ * rise_ - dot(p.xz, p.xz) / ${2 * MOON_R}.0;
  vNormal_ = vec3((h_ - hill_(q_ + vec2(12.0, 0.0))) / 12.0 * rise_, 1.0, (h_ - hill_(q_ + vec2(0.0, 12.0))) / 12.0 * rise_);
#endif
  vec4 w = modelMatrix * vec4(p, 1.0); vUv = uAt + p.xz; vWay = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w;
}`;
/** The light of Moon dust: the same Lommel-Seeliger law and measured curve of brightness as for the whole Moon. */
const fragment = /* glsl */`
uniform vec2 uAt; uniform vec3 uSun, uE, uU, uF; uniform float uShow, uTone; varying vec2 vUv; varying vec3 vWay, vNormal_;
vec3 rnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rnd(i).x, rnd(i + vec2(1, 0)).x, f.x), mix(rnd(i + vec2(0, 1)).x, rnd(i + 1.0).x, f.x), f.y); }
// Craters, at most one to a cell, of every age: most are old and worn soft and wide, some sharp, a few fresh and pale.
// Gives their slopes, and in z what that does to the brightness of the dust.
vec3 craters(vec2 p) {
  vec2 cell = floor(p - .5); vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 c = cell + vec2(i & 1, i >> 1); vec3 h = rnd(c); vec2 q = p - c - .25 - .5 * h.xy;
    float age = fract(h.x * 13.0 + h.y * 7.0), size = .08 + .36 * h.z * h.z, r = length(q) / size;
    if (r < 1.8) {
      // No rim is a true circle.
      r *= 1.0 + (noise(q / size * 2.3 + h.xy * 40.0) - .5) * (.18 + .2 * age);
      float old = smoothstep(.3, .8, age), fresh = 1.0 - smoothstep(.05, .16, age);
      // Down into the bowl, up to the rim and gently down outside it. Old ones are only a shallow dish.
      float sharp = r < 1.0 ? r * r * r * 1.3 - r * .25 : -1.05 * max(1.8 - r, 0.0) / .8 * smoothstep(1.8, 1.0, r);
      float worn = r < 1.0 ? r * (1.0 - r * r) * 1.1 : 0.0;
      float deep = mix(.25 + .5 * fract(h.x * 7.0), .9, fresh);
      sum += vec3(q / max(length(q), 1e-4) * mix(sharp, worn, old) * smoothstep(0.0, .25, r) * deep, (1.8 - r) * mix((fract(h.y * 9.0) - .6) * .3 * (1.0 - old), .34, fresh) + .05 * old * step(r, .7));
    }
  }
  return sum;
}
// Young strikes: a sharp bowl, a pale collar, and rays of thrown out dust running far.
vec3 struck(vec2 p) {
  vec2 cell = floor(p - .5); vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 c = cell + vec2(i & 1, i >> 1); vec3 h = rnd(c + 31.0); if (h.z < .55) continue;
    vec2 q = p - c - .4 - .2 * h.xy; float big = .028 + .045 * fract(h.z * 17.0), d = length(q), r = d / big;
    if (d > .65) continue;
    float a = atan(q.y, q.x), ray = smoothstep(.52, .82, noise(vec2(a * 6.0 + h.x * 40.0, d * 3.0))) * .7 + smoothstep(.55, .85, noise(vec2(a * 17.0 + h.y * 40.0, d * 9.0))) * .45;
    // The angle jumps from one side to the other due west: fade the rays there.
    ray *= smoothstep(3.14159, 2.7, abs(a));
    sum.z += (exp(-r * r / 6.0) * .8 + ray * exp(-r / 6.0) * 1.7 * smoothstep(.65, .4, d)) * smoothstep(.8, 1.3, r);
    if (r < 1.8) sum.xy += q / max(d, 1e-4) * (r < 1.0 ? r * r * r * 1.3 - r * .25 : -1.05 * (1.8 - r) / .8) * smoothstep(0.0, .25, r) * .8;
  }
  return sum;
}
void main() {
  float foot = max(length(fwidth(vUv)), 1e-4), far = length(vWay); vec3 d = vWay / far, slope = vec3(0.0); float tone = uTone;
#ifndef STONE
  float cell = 70.0;
  for (int i = 0; i < 5; i++) { float seen = smoothstep(.22, .05, foot / cell); if (seen > 0.0) slope += craters(vUv / cell + float(i) * 37.1) * seen; cell *= .27; }
  for (int i = 0; i < 2; i++) { float big = i == 0 ? 190.0 : 1100.0, seen = smoothstep(.06, .012, foot / big); if (seen > 0.0) slope += struck(vUv / big + float(i) * 5.7) * seen; }
  // The ground rolls gently.
  for (int i = 0; i < 2; i++) { float wide = i == 0 ? 130.0 : 41.0; vec2 p = vUv / wide + float(i) * 3.3; float a = noise(p); slope.xy -= vec2(noise(p + vec2(.2, 0.0)) - a, noise(p + vec2(0.0, .2)) - a) * (i == 0 ? 1.1 : .55) * smoothstep(wide * .2, wide * .05, foot); }
  // Grain: clods and pebbles down to a finger's width.
  float size = .9;
  for (int i = 0; i < 4; i++) {
    float seen = smoothstep(.7, .2, foot / size); if (seen <= 0.0) break;
    vec2 p = vUv / size + float(i) * 11.7; float a = noise(p); slope.xy -= vec2(noise(p + vec2(.35, 0.0)) - a, noise(p + vec2(0.0, .35)) - a) * 1.3 * seen; tone *= 1.0 + (a - .5) * .28 * seen; size *= .33;
  }
  tone *= (.86 + .28 * noise(vUv / 23.0)) * clamp(1.0 + slope.z, .7, 1.75);
  vec3 n = normalize(uE * (vNormal_.x - slope.x) + uU + uF * (vNormal_.z - slope.y));
#else
  vec3 n = normalize(mat3(uE, uU, uF) * vNormal_); tone *= .8 + .5 * noise(vUv * 19.0);
#endif
  float mu0 = max(dot(n, uSun), 0.0) * smoothstep(-.02, .03, dot(uU, uSun)), mu = max(-dot(n, d), .05);
  float a = degrees(acos(clamp(-dot(d, uSun), -1.0, 1.0))), h = radians(a) * .5, whole = a < .5 ? 1.0 : max(1.0 - sin(h) * tan(h) * log(1.0 / tan(h * .5)), .004);
  float back = 2.0 * .12 * mu0 / (mu0 + mu) * min(pow(10.0, -.4 * (.026 * a + 4e-9 * a * a * a * a)) / whole, 1.0) * tone;
  // What the lit ground round about and the Earth give to its shaded sides.
  back += .004 * tone * max(dot(uU, uSun), 0.0);
  gl_FragColor = vec4(vec3(1.0, .96, .90) * back * ${(SUN / Math.PI).toFixed(3)}, uShow);
#ifndef STONE
  gl_FragColor.a *= smoothstep(${WIDE}.0, ${WIDE * 0.4}.0, length(vUv - uAt));
#endif
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

/** A disc with rings close together in the middle and far apart at the rim. */
function disc(): THREE.BufferGeometry {
  const rings = 30, round = 64, pos: number[] = [], ix: number[] = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < round; j++) { const r = WIDE * (i / rings) ** 3, a = j / round * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
  for (let i = 0; i < rings; i++) for (let j = 0; j < round; j++) { const a = i * round + j, b = i * round + (j + 1) % round; ix.push(a, b, a + round, b, b + round, a + round); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); return g;
}
function stoneShape(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position!, v = new THREE.Vector3();
  // The same push for every face that shares a corner.
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const h = Math.sin(v.x * 12.99 + v.y * 78.23 + v.z * 37.72) * 43758.5; v.multiplyScalar(0.65 + 0.7 * (h - Math.floor(h))); p.setXYZ(i, v.x, v.y * 0.62, v.z); }
  g.computeVertexNormals(); return g;
}

const STONES = 500, CELL = 6, AROUND = 14;
export class Regolith {
  readonly group = new THREE.Group();
  /** Sunlight off the ground, on whatever stands on it or flies low over it. */
  private glow = new THREE.HemisphereLight(0x000000, 0xfff2e2, 0);
  private lamp: THREE.DirectionalLight | null = null;
  private u; private ground: THREE.Mesh; private shade: THREE.Mesh; private stones: THREE.InstancedMesh;
  /** The landing place in the Moon's own axes, and the two ways along the ground there. */
  private site: { n: V3; e: V3; f: V3 } | null = null; private cell = '';
  constructor(sun: { value: THREE.Vector3 }) {
    this.u = { uSun: sun, uE: { value: new THREE.Vector3(1, 0, 0) }, uU: { value: new THREE.Vector3(0, 1, 0) }, uF: { value: new THREE.Vector3(0, 0, 1) }, uAt: { value: new THREE.Vector2() }, uShow: { value: 1 }, uTone: { value: 1 } };
    const look = (stone: boolean) => new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: vertex, fragmentShader: fragment, defines: stone ? { STONE: '' } : {}, transparent: true });
    this.ground = new THREE.Mesh(disc(), look(false)); this.stones = new THREE.InstancedMesh(stoneShape(), look(true), STONES);
    this.shade = new THREE.Mesh(this.ground.geometry, new THREE.ShadowMaterial({ opacity: 0.66, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
    this.shade.receiveShadow = true; this.stones.castShadow = true;
    for (const [i, m] of [this.ground, this.stones, this.shade].entries()) { m.frustumCulled = false; m.renderOrder = -97 + i; this.group.add(m); }
    this.group.visible = false;
  }
  /** Once a frame. `moon`: the way from the camera to the Moon's middle; `x, y, z`: the Moon's own axes; all in pad axes. */
  update(moon: V3, x: V3, y: V3, z: V3, scene: THREE.Object3D | null) {
    const d = len(moon), high = d - MOON_R, up = scale(moon, -1 / d), sun = this.u.uSun.value;
    if (scene && !this.glow.parent) { scene.add(this.glow); this.lamp = scene.children.find(o => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight ?? null; }
    // Half of what a down-facing side sees is lit ground, less as it climbs; nothing on the night side.
    const above = Math.max(up.x * sun.x + up.y * sun.y + up.z * sun.z, 0);
    this.glow.intensity = high < 4e6 ? (this.lamp?.intensity ?? 3) * 0.3 * above * (MOON_R / (MOON_R + Math.max(high, 0))) ** 2 : 0; this.glow.position.set(up.x, up.y, up.z);
    this.group.visible = high < TOP; if (!this.group.visible) return;
    const own = (v: V3) => ({ x: v.x * x.x + v.y * x.y + v.z * x.z, y: v.x * y.x + v.y * y.y + v.z * y.z, z: v.x * z.x + v.y * z.y + v.z * z.z });
    const world = (v: V3) => ({ x: v.x * x.x + v.y * y.x + v.z * z.x, y: v.x * x.y + v.y * y.y + v.z * z.y, z: v.x * x.z + v.y * y.z + v.z * z.z });
    const n = own(up);
    if (!this.site || Math.hypot(n.x - this.site.n.x, n.y - this.site.n.y, n.z - this.site.n.z) * MOON_R > 30_000) { const e = unit(cross(n, Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 })); this.site = { n, e, f: cross(e, n) }; this.cell = ''; }
    const s = this.site, off = { x: n.x - s.n.x, y: n.y - s.n.y, z: n.z - s.n.z }, au = (off.x * s.e.x + off.y * s.e.y + off.z * s.e.z) * MOON_R, av = (off.x * s.f.x + off.y * s.f.y + off.z * s.f.z) * MOON_R;
    // The ways along the ground, kept square to the up of this spot.
    const e0 = world(s.e), k = e0.x * up.x + e0.y * up.y + e0.z * up.z, e = unit({ x: e0.x - up.x * k, y: e0.y - up.y * k, z: e0.z - up.z * k }), f = cross(e, up);
    this.u.uE.value.set(e.x, e.y, e.z); this.u.uU.value.set(up.x, up.y, up.z); this.u.uF.value.set(f.x, f.y, f.z); this.u.uAt.value.set(au, av);
    this.u.uShow.value = Math.min(1, (TOP - high) / (TOP * 0.4));
    this.stones.visible = high < 400;
    const ci = Math.round(au / CELL), cj = Math.round(av / CELL); if (this.stones.visible) this.strew(ci, cj);
    // Under the camera wherever it stands. The stones are laid about their own square, which keeps them in place.
    const basis = new THREE.Matrix4().makeBasis(this.u.uE.value, this.u.uU.value, this.u.uF.value), du = ci * CELL - au, dv = cj * CELL - av;
    this.ground.onBeforeRender = this.shade.onBeforeRender = this.stones.onBeforeRender = (_r, _s, camera) => {
      for (const m of [this.ground, this.shade, this.stones]) {
        const on = m === this.stones, at = m.position.copy(camera.position).addScaledVector(this.u.uU.value, -high);
        if (on) at.addScaledVector(this.u.uE.value, du).addScaledVector(this.u.uF.value, dv);
        m.matrixAutoUpdate = false; m.matrix.copy(basis).setPosition(at); m.matrixWorld.copy(m.matrix);
      }
    };
  }
  /** Stones round a square of the ground. Each square always holds the same ones. */
  private strew(ci: number, cj: number) {
    const key = `${ci},${cj}`; if (key === this.cell) return; this.cell = key;
    const q = new THREE.Quaternion(), m = new THREE.Matrix4(), at = new THREE.Vector3(), size = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0); let k = 0;
    for (let i = -AROUND; i <= AROUND && k < STONES; i++) for (let j = -AROUND; j <= AROUND && k < STONES; j++) {
      const rnd = dice(1 + (((ci + i) * 7919 + (cj + j) * 104729) % 100_003 + 100_003) % 100_003); rnd(); rnd(); if (rnd() > 0.55 || i * i + j * j > AROUND * AROUND) continue;
      const s = 0.04 + rnd() ** 4 * 0.55, u = (i + rnd() - 0.5) * CELL, v = (j + rnd() - 0.5) * CELL;
      m.compose(at.set(u, s * 0.2 - (u * u + v * v) / (2 * MOON_R), v), q.setFromAxisAngle(axis, rnd() * 6.3), size.set(s, s * (0.7 + rnd() * 0.6), s * (0.7 + rnd() * 0.6))); this.stones.setMatrixAt(k++, m);
    }
    this.stones.count = k; this.stones.instanceMatrix.needsUpdate = true;
  }
}
