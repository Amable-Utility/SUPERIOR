// Water thrown up where something strikes the sea, and the foam and ripples round what floats. Two draws: the spray
// (flat flecks facing the camera) and the rings on the water. Everything moves on the graphics card; each frame only
// says where the few splashes are and how old. Places are in pad axes, m, as for everything else on the Earth.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { dice } from '../spots.ts';
import { EARTH_R } from './sky.ts';

/** Splashes and floating things at once, and flecks to a splash. 2 * 4 * 450 + 2 * 8 = 3,616 triangles at most. */
const HITS = 4, RESTS = 4, FLECKS = 450, G = 9.81;

const common = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
float fleck_(float n) { return fract(sin(n * 91.3458) * 47453.5453); }`;
const spray = common + /* glsl */`
uniform vec3 uAt[${HITS}], uUp[${HITS}]; uniform vec4 uShape[${HITS}];  // half width, height of the column (under zero: a slow hit), age 0..1, turn of its pattern
attribute float aFleck; varying vec2 vAt; varying float vShow, vOwn;
void main() {
  int k = int(aFleck) / ${FLECKS}; float i = mod(aFleck, ${FLECKS}.0), n = aFleck + uShape[k].w;
  float a = fleck_(n) * 6.2832, b = fleck_(n + 7.1), c = fleck_(n + 13.7), wide = uShape[k].x, tall = abs(uShape[k].y), age = uShape[k].z;
  // A slow hit only throws a low ring and a few drops.
  bool slow = uShape[k].y < 0.0, column = !slow && i < ${FLECKS}.0 * .35;
  // The crown leaps at once and spreads; the column follows from the hollow, climbs higher and falls back into it.
  float t = column ? clamp((age - .14 - .12 * b) / (.62 + .2 * c), 0.0, 1.0) : clamp(age / (.45 + .3 * c), 0.0, 1.0);
  float out_ = column ? wide * .16 * sqrt(b) * (.5 + t) : wide * (.92 + .1 * b + (slow ? .9 : 1.1 + .7 * b) * pow(t, .7));
  float high = 4.0 * t * (1.0 - t) * tall * (column ? .25 + .75 * c * (1.0 - .5 * b) : (.3 + .3 * c * c) * (1.0 - .2 * b));
  vec3 up = uUp[k], east = normalize(cross(up, vec3(0.0, 0.0, 1.0))), north = cross(east, up);
  vec3 p = uAt[k] + (east * cos(a) + north * sin(a)) * out_ + up * high;
  vShow = t <= 0.0 || t >= 1.0 || age >= 1.0 ? 0.0 : smoothstep(0.0, .06, t) * (1.0 - smoothstep(.55, 1.0, t)) * (column ? .55 : .5) * (slow && mod(i, 5.0) > 0.0 ? 0.0 : 1.0);
  // Drops: small, so that one sees through the sheet of them.
  float size = wide * (column ? .17 : .11) * (.35 + .9 * fleck_(n + 29.0)) * (.7 + .8 * t) * step(.001, vShow);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  // Drawn out along its way up or down.
  vec2 along = (viewMatrix * vec4(up, 0.0)).xy; float steep = length(along); along = steep > .01 ? along / steep : vec2(0.0, 1.0);
  float long_ = 1.0 + 1.1 * abs(1.0 - 2.0 * t) * min(steep, 1.0);
  mv.xy += (vec2(along.y, -along.x) * position.x + along * position.y * long_) * size;
  vAt = position.xy; vOwn = n; gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const paint = /* glsl */`
uniform vec3 uLight; varying vec2 vAt; varying float vShow, vOwn;
#include <logdepthbuf_pars_fragment>
float speck(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
void main() {
  #include <logdepthbuf_fragment>
  float soft = 1.0 - dot(vAt, vAt); if (soft <= 0.0) discard;
  // Torn into drops, not a round blot.
  float a = soft * vShow * smoothstep(.2, .66, speck(vAt * 2.5 + vOwn) * .65 + speck(vAt * 7.0 - vOwn) * .35 + soft * .35);
  if (a < .01) discard;
  gl_FragColor = vec4(uLight * (.9 + .1 * vAt.y), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const rings = common + /* glsl */`
uniform vec3 uAt[${HITS + RESTS}], uUp[${HITS + RESTS}]; uniform vec4 uShape[${HITS + RESTS}];  // half length, half width, turn, age (splash) or -1 (floating)
attribute float aRing; varying vec2 vAt; varying vec3 vHalf; varying float vOwn, vSlow;
void main() {
  int k = int(aRing); vec4 s = uShape[k];
  float reach = s.w < 0.0 ? s.x + max(s.y * 3.0, 3.0) : s.x * 6.0;
  vSlow = s.w < 0.0 ? 0.0 : s.z;
  vec3 up = uUp[k], east = normalize(cross(up, vec3(0.0, 0.0, 1.0))), north = cross(east, up);
  vec3 ahead = east * cos(s.z) - north * sin(s.z), side = east * sin(s.z) + north * cos(s.z);
  float on = step(.001, s.x);
  vec3 p = uAt[k] + (ahead * position.x + side * position.y) * reach * on + up * .08;
  vAt = position.xy * reach; vHalf = vec3(s.x, s.y, s.w); vOwn = aRing; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}`;
const water = /* glsl */`
uniform vec3 uLight; uniform float uTime; varying vec2 vAt; varying vec3 vHalf; varying float vOwn, vSlow;
#include <logdepthbuf_pars_fragment>
float speck(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
void main() {
  #include <logdepthbuf_fragment>
  float len = vHalf.x, wide = vHalf.y, age = vHalf.z, a, grain = max(wide * .22, .3);
  vec2 q = vAt / grain + vOwn * 7.0; float lace = 1.0 - abs(speck(q + speck(q * .5 + uTime * .2) * 1.5) * 2.0 - 1.0), torn = speck(q * 2.7 - uTime * .35);
  if (age < 0.0) {
    // Distance from the side of what floats: foam washing against it, and rings running off and dying away.
    float d = max(length(vec2(max(abs(vAt.x) - max(len - wide, 0.0), 0.0), vAt.y)) - wide, 0.0), far = max(wide, 1.0);
    float foam = exp(-d / (far * .45)) * smoothstep(.45, .95, lace * .7 + torn * .5);
    float ripple = smoothstep(.72, 1.0, sin(d / far * 5.0 - uTime * 2.4 + speck(vAt / far) * 2.0)) * exp(-d / (far * 1.4)) * .35 * smoothstep(.1, far * .5, d);
    a = (foam * .85 + ripple) * (1.0 - smoothstep(far * 2.0, max(wide * 3.0, 3.0), d));
  } else {
    // A churned patch where it struck, and a ring running out from it.
    // Never a true circle.
    float r = length(vAt), front = len * (1.2 + 4.4 * sqrt(age)) * (.88 + .24 * speck(vAt / max(r, .001) * 4.0 + vOwn * 3.0));
    float patch_ = (1.0 - smoothstep(len * .7, len * (1.6 + 1.6 * age), r)) * smoothstep(.3, .8, lace * .5 + torn * .7);
    float ring = exp(-pow((r - front) / (len * (.18 + .3 * age)), 2.0)) * smoothstep(.2, .8, lace * .4 + torn * .6 + .2);
    // A slow hit leaves hardly any churned water, only its ring.
    a = max(patch_ * (1.0 - .85 * vSlow), ring * (.8 - .3 * vSlow)) * smoothstep(0.0, .06, age) * (1.0 - smoothstep(.45, 1.0, age));
  }
  if (a < .01) discard;
  gl_FragColor = vec4(uLight * .92, min(a, .92));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function quads(count: number, name: string): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => i), 1)); g.instanceCount = count;
  return g;
}

interface Hit { at: V3; wide: number; tall: number; age: number; lasts: number; seed: number; slow: boolean }
interface Rest { at: V3; length: number; width: number; turn: number }

export class Splash {
  readonly group = new THREE.Group();
  private hits: (Hit | null)[] = Array(HITS).fill(null); private rests: (Rest | null)[] = Array(RESTS).fill(null);
  private nextHit = 0; private nextRest = 0; private rnd = dice(907);
  private light = { value: new THREE.Color(1, 1, 1) }; private time = { value: 0 };
  private drops; private flat; private fleckMesh: THREE.Mesh; private ringMesh: THREE.Mesh;
  private lamp: THREE.DirectionalLight | null = null;

  constructor() {
    const vecs = (n: number) => Array.from({ length: n }, () => new THREE.Vector3(0, 1, 0)), fours = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
    this.drops = { uAt: { value: vecs(HITS) }, uUp: { value: vecs(HITS) }, uShape: { value: fours(HITS) }, uLight: this.light };
    this.flat = { uAt: { value: vecs(HITS + RESTS) }, uUp: { value: vecs(HITS + RESTS) }, uShape: { value: fours(HITS + RESTS) }, uLight: this.light, uTime: this.time };
    const look = (uniforms: Record<string, THREE.IUniform>, vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.ringMesh = new THREE.Mesh(quads(HITS + RESTS, 'aRing'), look(this.flat, rings, water));
    this.fleckMesh = new THREE.Mesh(quads(HITS * FLECKS, 'aFleck'), look(this.drops, spray, paint));
    for (const [i, m] of [this.ringMesh, this.fleckMesh].entries()) {
      m.frustumCulled = false;
      // Before the plane that takes the pad's shadows, which hides what is drawn after it and lies below it.
      m.renderOrder = -2 + i; m.visible = false; this.group.add(m);
      m.onBeforeRender = (_r, scene) => this.shine(scene);
    }
  }
  /** White water takes the light of the day: the Sun by its height, and some from the sky. */
  private shine(scene: THREE.Object3D) {
    this.lamp ??= scene.children.find(o => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight ?? null;
    const l = this.lamp; if (!l) { this.light.value.setRGB(.8, .84, .86); return; }
    const way = l.position.clone().sub(l.target.position).normalize(), high = Math.max(way.y, 0);
    this.light.value.copy(l.color).multiplyScalar(l.intensity * (.12 + .5 * high) / Math.PI);
    const sky = .03 + .3 * Math.min(high * 3, 1); this.light.value.r += sky * .8; this.light.value.g += sky * .9; this.light.value.b += sky;
  }
  /** Something strikes the water at `at`: how big it is, m, and how fast it came, m/s. */
  hit(at: V3, size_m: number, speed_m_s: number) {
    const size = Math.max(size_m, .3), speed = Math.max(speed_m_s, 0);
    const slow = speed < 10, tall = slow ? size * (.1 + speed * .03) : Math.min(size * (.4 + speed / 18) + speed * speed / 90, 140), wide = Math.min(size * (.55 + speed / 220), 40);
    this.hits[this.nextHit] = { at: { ...at }, wide, tall, slow, age: 0, lasts: Math.min(Math.max(2 * Math.sqrt(2 * tall / G), 1), slow || tall < 10 ? 2 : 3.2), seed: this.rnd() * 100 };
    this.nextHit = (this.nextHit + 1) % HITS;
  }
  /** Something floats there: its length and width on the water, m, and the way it points, radians from +x towards +z.
   *  Call it again for the same thing and the ring moves with it. It stays until `lift` or `clear`. */
  rest(at: V3, length_m: number, width_m: number, turn: number) {
    let k = this.rests.findIndex(r => r && Math.hypot(r.at.x - at.x, r.at.y - at.y, r.at.z - at.z) < Math.max(r.length * .5, 4));
    if (k < 0) { k = this.nextRest; this.nextRest = (k + 1) % RESTS; }
    this.rests[k] = { at: { ...at }, length: Math.max(length_m, width_m), width: width_m, turn };
  }
  /** Once a frame: `dt` seconds gone by, `origin` where the scene's zero is, pad axes, m. */
  frame(dt: number, origin: V3) {
    this.time.value = (this.time.value + dt) % 1000;
    const place = (u: { uAt: { value: THREE.Vector3[] }; uUp: { value: THREE.Vector3[] } }, k: number, at: V3) => {
      u.uAt.value[k]!.set(at.x - origin.x, at.y - origin.y, at.z - origin.z); u.uUp.value[k]!.set(at.x, at.y + EARTH_R, at.z).normalize();
    };
    let flying = false, lying = false;
    this.hits.forEach((h, k) => {
      if (h) { h.age += dt / h.lasts; if (h.age >= 1.35) this.hits[k] = h = null; }
      this.drops.uShape.value[k]!.set(h?.wide ?? 0, h ? h.slow ? -h.tall : h.tall : 0, h ? h.age : 1, h?.seed ?? 0); this.flat.uShape.value[k]!.set(h?.wide ?? 0, h?.wide ?? 0, h?.slow ? 1 : 0, h ? Math.min(h.age / 1.35, 1) : 0);
      if (!h) return; flying ||= h.age < 1; lying = true; place(this.drops, k, h.at); place(this.flat, k, h.at);
    });
    this.rests.forEach((r, k) => {
      this.flat.uShape.value[HITS + k]!.set(r ? r.length / 2 : 0, r ? r.width / 2 : 0, r?.turn ?? 0, -1);
      if (r) { lying = true; place(this.flat, HITS + k, r.at); }
    });
    this.fleckMesh.visible = flying; this.ringMesh.visible = lying;
  }
  /** Take away the rings round what floats, before saying anew where it floats. */
  lift() { this.rests.fill(null); this.nextRest = 0; }
  clear() { this.hits.fill(null); this.rests.fill(null); this.fleckMesh.visible = this.ringMesh.visible = false; }
}
