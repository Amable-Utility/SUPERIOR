// The Moon's ground, from 120 km up down to touchdown: a mesh of squares within squares round the camera, each ring
// twice as coarse as the one inside it, pushed up and down on the graphics card by one height function (see
// moonmaps.ts). It gives back light by the same law as the whole Moon seen from afar, casts its own shadows by
// looking towards the Sun, carries loose stones and takes the shadow of what stands on it. The flight core knows a
// smooth ball, so the land is shifted to lie at the ball's height right under the craft, and flattened round the spot
// in the last hundred metres. Its hills and large craters are the measured ones, its colour from the measured picture;
// what is smaller than a few kilometres is made up.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { dice } from '../field.ts';
import { SUN } from './light.ts';
import { cross, dot, len, scale, sub, unit } from './math.ts';
import { heightAt, measured, moonGlsl, moonMaps, type HeightMap } from './moonmaps.ts';
import { skin } from './surface.ts';

const MOON_R = 1_737_400, TOP = 120_000, CELLS = 48, HOLE = 10, RINGS = 13, FINEST = 0.75;
/** The sizes at which the two maps are laid down, m to a tile, and how strong each is. The last one only shades. */
export const SIZE = [16_000, 4_700, 1_400, 420, 99, 23, 5.2, 1.15, 0.27], GAIN = [0.5, 0.58, 0.55, 0.46, 0.36, 0.28, 1.0, 1.0, 0.8], CRATERED = 6, BANDS = SIZE.length;
/** Each size is turned its own way, so that no two repeats line up. Also used on the CPU. */
export const TURNS = SIZE.map((_, k) => new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.7 + k * 2.39996, 0.4 + k * 1.3, k * 0.9))));
const land = /* glsl */`
uniform sampler2D uCraters, uSoil; uniform mat3 uTurn[${BANDS}]; uniform vec3 uOff[${BANDS}]; uniform float uSize[${BANDS}], uGain[${BANDS}];
uniform vec3 uAnchor, uEast, uNorth; uniform float uShift, uFlat, uReach, uRise; uniform vec2 uSub; uniform int uMarch; uniform vec3 uSun;
${moonGlsl}
/** The way from the Moon's middle to the point this far along the ground from the anchor, and that point less the anchor. */
vec3 ball_(vec2 p, out vec3 from) {
  float far = length(p), a = min(far / ${MOON_R}.0, uReach), s = sin(a * .5); vec3 way = far > 1e-6 ? (uEast * p.x + uNorth * p.y) / far : uEast;
  from = (way * sin(a) - uAnchor * 2.0 * s * s) * ${MOON_R}.0;
  return uAnchor * cos(a) + way * sin(a);
}
float level_(vec2 p) { return 1.0 - uFlat * (1.0 - smoothstep(14.0, 42.0, length(p - uSub))); }
/** Planes of the three axes that a turned map is laid on, and how much each counts here. */
vec3 planes_(int k, vec3 dir) { vec3 w = abs(uTurn[k] * dir); w *= w; w *= w; w *= w; w = max(w / (w.x + w.y + w.z) - .24, 0.0); return w / (w.x + w.y + w.z); }
vec4 map_(int k, vec2 q, float lod) { return k < ${CRATERED} ? textureLod(uCraters, q, lod) : textureLod(uSoil, q, lod); }
float wide_(int k) { return k < ${CRATERED} ? 1024.0 : 512.0; }
/** The height of one size, m. \`spacing\`: how far apart the points are that will show it. */
float band_(int k, vec3 from, vec3 w, float spacing) {
  vec3 q = uOff[k] + uTurn[k] * from / uSize[k]; float lod = log2(max(spacing * wide_(k) / uSize[k], 1.0)), h = 0.0;
  if (w.x > 0.0) h += w.x * map_(k, q.yz, lod).r;
  if (w.y > 0.0) h += w.y * map_(k, q.zx, lod).r;
  if (w.z > 0.0) h += w.z * map_(k, q.xy, lod).r;
  return h * uSize[k] * uGain[k];
}
/** Height over the smooth ball, after shifting and flattening it for the craft. */
float ground_(vec2 p, vec3 dir, vec3 from, float spacing) {
  float h = measured_(dir, spacing).x;
  for (int k = 0; k < ${BANDS - 1}; k++) { if (spacing > uSize[k] * .12) break; h += band_(k, from, planes_(k, dir), spacing); }
  return (h - uShift) * uRise * level_(p);
}
/** Whether the Sun is seen from here: walk towards it over the ground, \`steps\` steps that grow from \`first\` to
 *  \`last\` metres. \`soft\`: how blurred the edge is at the least, m. */
float sunlit_(vec3 from, vec3 dir, vec3 sun, float sinSun, float first, float last, int steps, float soft, float level) {
  float open = 1.0, ratio = pow(last / first, 1.0 / float(steps - 1)), t = first; vec3 flat_ = sun - dir * sinSun;
  // The height here is read once for each size; on the way only the plane that counts most is read.
  float was[${BANDS}]; for (int k = 0; k < ${BANDS}; k++) was[k] = 1e9;
  for (int i = 0; i < 9; i++) {
    if (i >= steps || open <= 0.0) break;
    vec3 at = from + flat_ * t; float over = sinSun * t + dot(flat_, flat_) * t * t / ${2 * MOON_R}.0;
    float rise = t > 500.0 ? measured_(normalize(dir + flat_ * t / ${MOON_R}.0), t * .2).x - measured_(dir, t * .2).x : 0.0;
    // Only what is about as large as the step can matter: finer is lost in it, coarser is level ground here.
    for (int k = 0; k < ${BANDS - 1}; k++) {
      if (uSize[k] > t * 28.0 && k > 0) continue; if (uSize[k] < t * 2.5) break;
      vec3 w = planes_(k, dir); w = step(max(w.yzx, w.zxy), w);
      // Eased to the map's own points, and the same here and there, or the difference would be taken for a hill.
      if (was[k] > 1e8) was[k] = band_(k, from, w, uSize[k] * .004);
      rise += band_(k, at, w, uSize[k] * .004) - was[k];
    }
    // What has been levelled away casts no shadow. The nearer what blocks the Sun, the sharper the edge.
    open = min(open, clamp((over - rise * level) / (t * .07 + soft) + .65, 0.0, 1.0)); t *= ratio;
  }
  return open;
}
`;
/** Far things are pressed in front of the far plane, which only changes what hides what, not where it is seen. */
const depth = /* glsl */`
  { float A_ = projectionMatrix[2][2], B_ = projectionMatrix[3][2], half_ = .5 * B_ / (A_ + 1.0), w_ = gl_Position.w;
    if (w_ > half_) { float z_ = (-A_ * half_ + B_) / half_; gl_Position.z = w_ * min(z_ + (1.0 - z_) * (1.0 - half_ / w_), .999998); } }`;
/** Where a point of the mesh is. */
const place = land + /* glsl */`
uniform mat3 uBody; uniform vec3 uCamRel; uniform vec2 uCam; uniform float uCell; attribute float aLevel;
vec3 place_(vec3 g, out vec3 from, out vec3 dir, out vec2 p, out float high) {
  float cell = uCell * exp2(aLevel); vec2 snap = floor(uCam / (2.0 * cell)) * 2.0 * cell; p = snap + g.xz * cell;
  // Towards the edge of its ring every other point slides onto the next, so that it meets the coarser ring without a step.
  float far = max(abs(p.x - uCam.x), abs(p.y - uCam.y)) / cell, slide = clamp((far - ${2 * HOLE - 7}.0) / 5.0, 0.0, 1.0);
  p -= mod(g.xz, 2.0) * cell * slide;
  dir = ball_(p, from); high = ground_(p, dir, from, cell * (1.0 + slide));
  return cameraPosition + uBody * (from + dir * high - uCamRel);
}`;
const vertex = place + /* glsl */`
varying vec3 vFrom, vWay; varying float vHigh, vLit, vCell; varying vec2 vAt;
void main() {
  vec3 dir; vec2 p; vec3 w = place_(position, vFrom, dir, p, vHigh); vWay = w - cameraPosition; vAt = p;
  // The long shadows are found once for each corner of the mesh: cheap, and soft as they are far off.
  vCell = uCell * exp2(aLevel); vec3 sun = uSun * uBody; float sinSun = dot(dir, sun);
  vLit = sinSun < -.03 ? 0.0 : uMarch == 0 || sinSun > .75 ? 1.0 : sunlit_(vFrom, dir, sun, sinSun, max(vCell * 1.5, 1.0), 60000.0, uMarch, vCell * .3, level_(p));
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  ${depth}
}`;
/** Stones lie on the ground wherever they are strewn: across and along in the matrix, their size about them. */
const stoneVertex = place.replace('attribute float aLevel;', 'const float aLevel = 0.0;') + /* glsl */`
varying vec3 vFrom, vWay, vNormal_; varying float vHigh, vLit, vCell; varying vec2 vAt;
void main() {
  vec3 at = instanceMatrix[3].xyz, q = mat3(instanceMatrix) * position, n = normalize(mat3(instanceMatrix) * normal);
  vec2 p = at.xz; vec3 dir = ball_(p, vFrom); vHigh = ground_(p, dir, vFrom, 0.0); vAt = p;
  vec3 local = vFrom + dir * (vHigh + at.y + q.y) + uEast * q.x + uNorth * q.z, w = cameraPosition + uBody * (local - uCamRel);
  vNormal_ = uEast * n.x + dir * n.y + uNorth * n.z; vWay = w - cameraPosition;
  vCell = 0.0; vec3 sun = uSun * uBody; float sinSun = dot(dir, sun);
  vLit = sinSun < -.03 ? 0.0 : uMarch == 0 || sinSun > .75 ? 1.0 : sunlit_(vFrom, dir, sun, sinSun, 1.0, 60000.0, uMarch, .3, level_(p));
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  ${depth}
}`;
/** The light of Moon dust: the Lommel-Seeliger law and the measured curve of brightness, as for the whole Moon. */
const fragment = land + /* glsl */`
uniform mat3 uBody;
varying vec3 vFrom, vWay; varying float vHigh, vLit, vCell; varying vec2 vAt;
#ifdef STONE
varying vec3 vNormal_;
#endif
/** The slopes of one size at this point, and in w its dust. \`wide\`: how much ground one point of the picture covers. */
vec4 slopes_(int k, vec3 from, vec3 w, float wide) {
  // The level of the map is worked out here: far cheaper than giving the card the slopes of the point to do it with.
  vec3 q = uOff[k] + uTurn[k] * from / uSize[k]; float lod = log2(max(wide * wide_(k) / uSize[k], 1.0)); vec3 g = vec3(0.0); float pale = 0.0;
  if (w.x > 0.0) { vec4 t = map_(k, q.yz, lod); g.yz += w.x * t.gb; pale += w.x * t.a; }
  if (w.y > 0.0) { vec4 t = map_(k, q.zx, lod); g.zx += w.y * t.gb; pale += w.y * t.a; }
  if (w.z > 0.0) { vec4 t = map_(k, q.xy, lod); g.xy += w.z * t.gb; pale += w.z * t.a; }
  return vec4(g * uTurn[k] * uGain[k], pale);
}
void main() {
  vec3 dx = dFdx(vFrom), dy = dFdy(vFrom), from = vFrom, d = normalize(vWay), dBody = d * uBody, sun = uSun * uBody;
  vec3 dir = normalize(uAnchor + vFrom / ${MOON_R}.0);
  float pixel = max(min(length(dx), length(dy)), 1e-4), wide = max(sqrt(length(dx) * length(dy)) * .8, 1e-4), far = length(vWay), flat_ = level_(vAt);
  float sinSun = dot(dir, sun), lit = vLit * smoothstep(-.02, .03, sinSun);
  float a = degrees(acos(clamp(-dot(dBody, sun), -1.0, 1.0)));
  // What the lit ground round about and the Earth give to its shaded sides.
  float fill = .004 * max(dot(uAnchor, sun), 0.0) + .00002;
  // In full shadow there is nothing more to work out.
  if (lit < .004) { gl_FragColor = vec4(vec3(1.0, .96, .90) * fill * shade_(dir, pixel) * ${(SUN / Math.PI).toFixed(3)}, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return; }
  // Clods stand out of the dust: what is seen at a slant lies a little off from where the flat surface is met.
  if (uMarch > 6 && far < 30.0) {
    for (int i = 0; i < 2; i++) { vec3 w = planes_(6, dir); float h = band_(6, from, w, pixel) + band_(7, from, planes_(7, dir), pixel);
      from = vFrom + (dBody - dir * dot(dBody, dir)) / max(-dot(dBody, dir), .25) * -h * (1.0 - smoothstep(15.0, 30.0, far)); }
  }
  vec3 slope = rise_(dir, measured_(dir, pixel)) * flat_; float pale = 0.0;
  for (int k = 0; k < ${BANDS}; k++) {
    // Sizes too fine for this pixel fade out before they would shimmer.
    float seen = 1.0 - smoothstep(.035, .12, pixel / uSize[k]); if (seen <= 0.0) break;
    // Lower qualities leave out every other size of the middle ones.
    if (uMarch < 8 && (k == 1 || k == 3)) continue;
    vec4 s = slopes_(k, from, planes_(k, dir), wide) * seen; // Under the craft the land is level, but it is still soil.
    slope += s.xyz * (k < ${CRATERED} ? flat_ : .8); pale += s.w * (k < ${CRATERED} ? (k < 2 ? .35 : .55) : .3);
  }
  // Loose ground does not stand much steeper than 35 degrees: without this the sizes add up to black slivers.
  slope -= dir * dot(slope, dir); slope /= pow(1.0 + pow(length(slope) / .65, 4.0), .25);
  vec3 n = normalize(dir - slope);
  // How light or dark the ground is here.
  float tone = shade_(dir, pixel);
  tone *= clamp(1.0 + pale * .55, .7, 1.8);
#ifdef STONE
  n = normalize(vNormal_); tone *= 1.08;
#endif
  float mu0 = max(dot(n, sun), 0.0) * lit, mu = max(-dot(n, dBody), .06);
  // Close by, the short shadows that the mesh is too coarse for.
  float first = max(pixel * 2.0, .08), last = max(vCell * 1.5, 1.0);
  if (mu0 > 0.0 && uMarch > 6 && first * 2.0 < last && sinSun < .75 && far < 250.0) mu0 *= sunlit_(from, dir, sun, sinSun, first, last, 3, pixel, flat_);
  float h = radians(a) * .5, whole = a < .5 ? 1.0 : max(1.0 - sin(h) * tan(h) * log(1.0 / tan(h * .5)), .004);
  // Around the point right opposite the Sun no grain's shadow is seen, and the ground flares a little.
  float back = 2.0 * .12 * mu0 / (mu0 + mu) * min(pow(10.0, -.4 * (.026 * a + 4e-9 * a * a * a * a)) / whole, 1.0) * tone * (1.0 + .3 * exp(-a / 3.5));
  back += fill * tone * (.6 + .4 * dot(n, dir));
  gl_FragColor = vec4(vec3(1.0, .96, .90) * back * ${(SUN / Math.PI).toFixed(3)}, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** A square of `CELLS` cells a side, as points of whole numbers; the rings leave out their middle. */
function grid(hole: number, levels: number[]): THREE.InstancedBufferGeometry {
  const half = CELLS / 2, side = CELLS + 1, pos: number[] = [], ix: number[] = [];
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) pos.push(i - half, 0, j - half);
  for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
    if (Math.max(Math.abs(i + 0.5 - half), Math.abs(j + 0.5 - half)) < hole) continue;
    const a = j * side + i; ix.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
  }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix);
  g.setAttribute('aLevel', new THREE.InstancedBufferAttribute(Float32Array.from(levels), 1)); g.instanceCount = levels.length;
  return g;
}
/** A broken boulder: a lumpy ball with a few faces knocked off it. */
function stoneShape(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position!, v = new THREE.Vector3(), rnd = dice(31);
  const cuts = Array.from({ length: 7 }, () => ({ n: new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize(), d: 0.62 + rnd() * 0.3 }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Lumps that change slowly, so that it stays round; the same for every face that shares a corner.
    v.multiplyScalar(1 + 0.16 * Math.sin(v.x * 2.3 + 1) * Math.sin(v.y * 2.9 + 2) + 0.12 * Math.sin(v.z * 3.7 + v.x * 2.1));
    for (const c of cuts) { const over = v.dot(c.n) - c.d; if (over > 0) v.addScaledVector(c.n, -over); }
    p.setXYZ(i, v.x, v.y * 0.68, v.z);
  }
  g.computeVertexNormals(); return g;
}

const STONES = 250, PATCH = 7, AROUND = 13;
export class Regolith {
  readonly group = new THREE.Group();
  /** The ground fills all there is of the Moon from here, so that the round one behind need not be drawn. */
  covers = false;
  /** How far under the ball the plain round Moon behind has to lie so as not to show through, m. */
  sink = 0;
  /** Sunlight off the ground, on whatever stands on it or flies low over it. */
  private glow = new THREE.HemisphereLight(0x000000, 0xfff2e2, 0);
  private lamp: THREE.DirectionalLight | null = null;
  private u: Record<string, THREE.IUniform>;
  private maps: [HeightMap, HeightMap] | null = null;
  private stones: THREE.InstancedMesh | null = null;
  /** A spot of the ground near the camera, in the Moon's own axes, that places are measured from. */
  private site: { n: V3; e: V3; f: V3 } | null = null; private cell = '';
  private sun: { value: THREE.Vector3 };
  constructor(sun: { value: THREE.Vector3 }) {
    this.sun = sun; this.group.visible = false;
    const vec = () => ({ value: new THREE.Vector3() });
    this.u = { uSun: sun, uCraters: { value: null }, uSoil: { value: null }, uColour: { value: null }, uHigh: { value: null }, uBright: { value: null }, uTurn: { value: TURNS }, uOff: { value: SIZE.map(() => new THREE.Vector3()) }, uSize: { value: SIZE }, uGain: { value: GAIN },
      uAnchor: vec(), uEast: vec(), uNorth: vec(), uShift: { value: 0 }, uFlat: { value: 0 }, uSub: { value: new THREE.Vector2() }, uBody: { value: new THREE.Matrix3() }, uCamRel: vec(), uCam: { value: new THREE.Vector2() }, uCell: { value: FINEST }, uRise: { value: 1 }, uMarch: { value: 8 }, uReach: { value: 2.4 } };
  }
  /** The maps and meshes, made when the Moon is first near. */
  private build() {
    this.maps = moonMaps(); this.u.uCraters!.value = this.maps[0].texture; this.u.uSoil!.value = this.maps[1].texture;
    this.u.uColour!.value = measured!.colour; this.u.uHigh!.value = measured!.high; this.u.uBright!.value = measured!.bright;
    const look = (vertexShader: string, stone = false) => new THREE.ShaderMaterial({ uniforms: this.u, vertexShader, fragmentShader: fragment, defines: stone ? { STONE: '' } : {} });
    const ground = look(vertex), rings = Array.from({ length: RINGS }, (_, i) => i + 1);
    const centre = new THREE.Mesh(grid(0, [0]), ground), around_ = new THREE.Mesh(grid(HOLE, rings), ground);
    this.stones = new THREE.InstancedMesh(stoneShape(), look(stoneVertex, true), STONES);
    // The shadow of what stands on it, taken by the same ground drawn once more, close by only.
    const shadow = new THREE.ShadowMaterial({ opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    shadow.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + place)
        .replace('#include <begin_vertex>', 'vec3 from_, dir_; vec2 p_; float high_; vec3 transformed = place_(position, from_, dir_, p_, high_) - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;')
        .replace('#include <project_vertex>', `#include <project_vertex>\n${depth}`);
    };
    const shades = [new THREE.Mesh(grid(0, [0]), shadow), new THREE.Mesh(grid(HOLE, [1, 2]), shadow)];
    for (const [order, m] of [[20, centre], [21, around_], [19, this.stones], [-95, shades[0]!], [-95, shades[1]!]] as const) { m.frustumCulled = false; m.renderOrder = order; this.group.add(m); }
    for (const s of shades) s.receiveShadow = true;
  }
  /** The height function without shifting or flattening, m over the ball, for a direction in the Moon's own axes. */
  private raw(dir: V3): number {
    const maps = this.maps!, s = this.site!; let h = measured!.height(dir);
    const from = new THREE.Vector3(dir.x - s.n.x, dir.y - s.n.y, dir.z - s.n.z).multiplyScalar(MOON_R), m = new THREE.Vector3(), q = new THREE.Vector3(), off = this.u.uOff!.value as THREE.Vector3[];
    for (let k = 0; k < BANDS - 1; k++) {
      const map = maps[k < CRATERED ? 0 : 1];
      m.set(dir.x, dir.y, dir.z).applyMatrix3(TURNS[k]!); q.copy(from).applyMatrix3(TURNS[k]!).divideScalar(SIZE[k]!).add(off[k]!);
      let wx = m.x ** 8, wy = m.y ** 8, wz = m.z ** 8, all = wx + wy + wz;
      wx = Math.max(wx / all - 0.24, 0); wy = Math.max(wy / all - 0.24, 0); wz = Math.max(wz / all - 0.24, 0); all = wx + wy + wz;
      h += (wx * heightAt(map, q.y, q.z) + wy * heightAt(map, q.z, q.x) + wz * heightAt(map, q.x, q.y)) / all * SIZE[k]! * GAIN[k]!;
    }
    return h;
  }
  /** How far the drawn ground stands over the ball in this direction from the Moon's middle (pad axes), m. */
  height(from: V3): number {
    if (!this.site || !this.maps || !this.group.visible) return 0;
    const B = this.u.uBody!.value as THREE.Matrix3, d = new THREE.Vector3(from.x, from.y, from.z).applyMatrix3(B.clone().transpose()).normalize(), dir = { x: d.x, y: d.y, z: d.z };
    const flat = this.u.uFlat!.value as number, p = this.place(dir), mid = this.u.uSub!.value as THREE.Vector2;
    const k = Math.max(0, Math.min(1, (Math.hypot(p.u - mid.x, p.v - mid.y) - 14) / 28));
    return (this.raw(dir) - (this.u.uShift!.value as number)) * (this.u.uRise!.value as number) * (1 - flat * (1 - k * k * (3 - 2 * k)));
  }
  /** Metres east and north of the anchor, along the ground. */
  private place(d: V3): { u: number; v: number } {
    const s = this.site!, c = dot(d, s.n), x = dot(d, s.e), y = dot(d, s.f), side = Math.hypot(x, y), k = side > 1e-12 ? Math.atan2(side, c) / side * MOON_R : MOON_R;
    return { u: x * k, v: y * k };
  }
  /** Once a frame. `moon`: the way from the camera to the Moon's middle; `x, y, z`: the Moon's own axes; `craft`: the
   *  way from the camera to the craft, if one flies; all in pad axes. */
  update(moon: V3, x: V3, y: V3, z: V3, scene: THREE.Object3D | null, craft: V3 | null) {
    const d = len(moon), high = d - MOON_R, up = scale(moon, -1 / d), sun = this.sun.value;
    if (scene && !this.glow.parent) { scene.add(this.glow); this.lamp = scene.children.find(o => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight ?? null; }
    // Half of what a down-facing side sees is lit ground, less as it climbs; nothing on the night side.
    const above = Math.max(dot(up, sun), 0);
    this.glow.intensity = high < 4e6 ? (this.lamp?.intensity ?? 3) * 0.3 * above * (MOON_R / (MOON_R + Math.max(high, 0))) ** 2 : 0; this.glow.position.set(up.x, up.y, up.z);
    this.group.visible = high < TOP && !!measured; this.sink = 0; this.covers = false; if (!this.group.visible) return;
    if (!this.maps) this.build();
    const own = (v: V3) => ({ x: dot(v, x), y: dot(v, y), z: dot(v, z) });
    const cam = scale(own(moon), -1), camDir = unit(cam), camHigh = Math.max(high, 0);
    const at = craft ? own(sub(craft, moon)) : cam, under = unit(at), alt = Math.max(len(at) - MOON_R, 0);
    // A new anchor only when the camera has gone far from the old one, as all the ground jumps a little then.
    if (!this.site || len(sub(camDir, this.site.n)) * MOON_R > Math.max(2500, camHigh * 1.5)) {
      const n = camDir, e = unit(cross(n, Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 })); this.site = { n, e, f: cross(e, n) }; this.cell = '';
      const off = this.u.uOff!.value as THREE.Vector3[];
      SIZE.forEach((size, k) => { off[k]!.set(n.x, n.y, n.z).multiplyScalar(MOON_R).applyMatrix3(TURNS[k]!).divideScalar(size); off[k]!.set(off[k]!.x % 1, off[k]!.y % 1, off[k]!.z % 1); });
      this.u.uAnchor!.value.set(n.x, n.y, n.z); this.u.uEast!.value.set(e.x, e.y, e.z); this.u.uNorth!.value.set(this.site.f.x, this.site.f.y, this.site.f.z);
    }
    const s = this.site, rel = sub(cam, scale(s.n, MOON_R)), here = this.place(camDir), sub_ = this.place(under);
    this.u.uCamRel!.value.set(rel.x, rel.y, rel.z); this.u.uCam!.value.set(here.u, here.v); this.u.uSub!.value.set(sub_.u, sub_.v);
    (this.u.uBody!.value as THREE.Matrix3).set(x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z);
    // Under the craft the drawn ground is at the height the flight knows. From high up it may as well lie where it lies.
    const low = 1 - Math.max(0, Math.min(1, (alt - 20_000) / 40_000));
    this.u.uShift!.value = this.raw(under) * low; this.u.uFlat!.value = 1 - Math.max(0, Math.min(1, (alt - 30) / 90));
    // The finest squares are under a metre near the ground, and larger ones from higher up.
    this.u.uCell!.value = FINEST * 2 ** Math.max(0, Math.floor(Math.log2(Math.max(camHigh, 1) / 60)));
    // No farther than can be seen over the horizon, mountains and all: beyond, the flat squares would cut through.
    this.u.uReach!.value = Math.min(2.4, Math.acos(MOON_R / (MOON_R + camHigh + 2)) + 0.13);
    // Coming into reach the ground is still the smooth ball, and its hills grow out of it from there.
    const rise = Math.min(1, (TOP - high) / (TOP * 0.3));
    this.u.uRise!.value = rise; this.sink = 22_000 * rise; this.covers = rise >= 1;
    this.u.uMarch!.value = [0, 6, 8][skin.uDetail.value] ?? 8;
    this.stones!.visible = high < 600;
    if (this.stones!.visible) this.strew(Math.round(here.u / PATCH), Math.round(here.v / PATCH));
  }
  /** Stones round a square of the ground. Each square always holds the same ones. */
  private strew(ci: number, cj: number) {
    const key = `${ci},${cj}`; if (key === this.cell) return; this.cell = key;
    const q = new THREE.Quaternion(), m = new THREE.Matrix4(), at = new THREE.Vector3(), size = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0); let k = 0;
    for (let i = -AROUND; i <= AROUND && k < STONES; i++) for (let j = -AROUND; j <= AROUND && k < STONES; j++) {
      const rnd = dice(1 + (((ci + i) * 7919 + (cj + j) * 104729) % 100_003 + 100_003) % 100_003); rnd(); rnd(); if (rnd() > 0.42 || i * i + j * j > AROUND * AROUND) continue;
      const s = 0.04 + rnd() ** 6 * 1.1, u = (ci + i + rnd() - 0.5) * PATCH, v = (cj + j + rnd() - 0.5) * PATCH;
      // Sunk to about half.
      m.compose(at.set(u, -s * (0.05 + rnd() * 0.2), v), q.setFromAxisAngle(axis, rnd() * 6.3), size.set(s, s * (0.6 + rnd() * 0.6), s * (0.7 + rnd() * 0.6))); this.stones!.setMatrixAt(k++, m);
    }
    this.stones!.count = k; this.stones!.instanceMatrix.needsUpdate = true;
  }
}
