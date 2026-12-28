// The invented cliff coast: land, cliffs and rock stacks as one mesh, and the forest on it. Built once, from numbers,
// and only looked at after that. The sea under it is drawn by the sky.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SEA, STACKS, coastAt, hill, wave, woodGlsl, woodland } from './coastline.ts';
import { dice, type Spot } from '../field.ts';
import { bud, canopy, round, spire, treeMap } from './canopy.ts';
import { crowns } from './paving.ts';
import { smooth } from './math.ts';
import { EARTH_R, groundGlsl, type Sky } from './sky.ts';
import { dress, skin } from './surface.ts';

/** Columns of the mesh, m inland from the cliffs' edge, and how far up the face each of the first is. */
const INLAND = [-6, -1, 1, 6, 7.5, 12, 13.5, 20, 32, 60, 100, 160, 240, 340, 480, 780, 970, 1200, 1550, 2100, 2900, 4100, 6000, 9000, 15_500];
// Steep drops with ledges between them.
const FACE = [-0.12, -0.04, 0.24, 0.3, 0.55, 0.61, 0.85, 0.94];
const rows = (() => { const up = [0]; for (let z = 0; z < 14_500;) up.push(z += z < 400 ? 12 : z < 750 ? 20 : Math.min(850, 18 + (z - 750) * 0.14)); return [...up.slice(1).reverse().map(z => -z), ...up]; })();
const heightOf = (i: number, z: number) => { const x = coastAt(z) - INLAND[i]!, top = hill(x, z); return i < FACE.length ? -SEA + FACE[i]! * (SEA + top) : top; };

/** Heights of the drawn land, kept for whatever stands on it. */
const high: Float32Array = new Float32Array(rows.length * INLAND.length), edge = rows.map(coastAt);
let made = false;
function make() { if (made) return; made = true; rows.forEach((z, k) => INLAND.forEach((_, i) => { high[k * INLAND.length + i] = heightOf(i, z); })); }

/** Height above the pad's ground, m. In the sea it is the sea's level, on a rock stack the top of it. */
export function landAt(x: number, z: number): number {
  make();
  for (const [sx, sz, r, h] of STACKS) { const d = Math.hypot(x - sx, z - sz) / r; if (d < 0.8) return -SEA + h * (1 - d * d * 0.6); }
  if (Math.abs(z) > rows.at(-1)!) return 0;
  let a = 0, b = rows.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (rows[m]! > z) b = m; else a = m; }
  const u = (z - rows[a]!) / (rows[b]! - rows[a]!), d = edge[a]! * (1 - u) + edge[b]! * u - x;
  if (d < 1) return -SEA;
  let i = 1; while (i < INLAND.length - 2 && INLAND[i + 1]! < d) i++;
  const w = Math.min(1, Math.max(0, (d - INLAND[i]!) / (INLAND[i + 1]! - INLAND[i]!))), row = (k: number) => high[k * INLAND.length + i]! * (1 - w) + high[k * INLAND.length + i + 1]! * w;
  return Math.max(-SEA, row(a) * (1 - u) + row(b) * u);
}

/** The land and the stacks as triangles. */
function shape(): THREE.BufferGeometry[] {
  make();
  const W = INLAND.length, pos = new Float32Array(rows.length * W * 3), ix: number[] = [];
  rows.forEach((z, k) => INLAND.forEach((d, i) => {
    // The face is broken up, the ground above it is not.
    // Buttresses and clefts run up the whole face, so the same offset goes for every ledge of it.
    const face = i > 0 && i < FACE.length ? 1 : 0, cleft = wave(z / 17, 4.2), jx = face * ((cleft - 0.5) * 16 - (cleft < 0.3 ? 5 : 0) + (wave(z / 9, i * 0.9) - 0.5) * 5 + (wave(z / 4.6, i * 2.7) - 0.5) * 3.5), jy = face * (wave(z / 15, i * 5.3) - 0.5) * 5;
    pos.set([coastAt(z) - d + jx, high[k * W + i]! + jy, z], (k * W + i) * 3);
  }));
  for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < W - 1; i++) { const a = k * W + i, b = a + W; ix.push(a, a + 1, b, a + 1, b + 1, b); }
  const land = new THREE.BufferGeometry(); land.setAttribute('position', new THREE.BufferAttribute(pos, 3)); land.setIndex(ix);
  const stacks = STACKS.map(([x, z, r, h], n) => {
    const at: number[] = [], id: number[] = [], sides = 19, rnd = dice(131 + n * 17), up = [-0.12, 0.04, 0.14, 0.18, 0.34, 0.5, 0.54, 0.7, 0.8, 0.9, 1], wide = [1.25, 1.1, 1.03, 0.9, 0.84, 0.8, 0.68, 0.62, 0.52, 0.36, 0.03], cleft = Array.from({ length: sides }, () => 0.72 + rnd() * 0.56);
    up.forEach((f, i) => { for (let s = 0; s < sides; s++) { const a = s / sides * Math.PI * 2 + i * 0.13, k = wide[i]! * r * cleft[s]! * (0.9 + rnd() * 0.2); at.push(x + Math.cos(a) * k + r * 0.25 * f, -SEA + h * f * (0.9 + rnd() * 0.16), z + Math.sin(a) * k); } });
    for (let i = 0; i < up.length - 1; i++) for (let s = 0; s < sides; s++) { const a = i * sides + s, b = i * sides + (s + 1) % sides; id.push(a, a + sides, b, b, a + sides, b + sides); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(id); return g;
  });
  const all = mergeGeometries([land, ...stacks]); all.computeVertexNormals();
  // In tiles, which share their points: what is behind the camera or out of the picture is left out.
  const index = all.index!.array, at = all.attributes.position!, tiles = new Map<number, number[]>(), v = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) { const key = tile(at.getX(index[i]!), at.getZ(index[i]!)); let t = tiles.get(key); if (!t) tiles.set(key, t = []); t.push(index[i]!, index[i + 1]!, index[i + 2]!); }
  return [...tiles.values()].map(ids => {
    const g = new THREE.BufferGeometry(), box = new THREE.Box3(); g.setAttribute('position', at); g.setAttribute('normal', all.attributes.normal!); g.setIndex(ids);
    for (const i of ids) box.expandByPoint(v.fromBufferAttribute(at, i));
    const ball = g.boundingSphere = box.getCenter(new THREE.Vector3()) && new THREE.Sphere(box.getCenter(new THREE.Vector3()), 0);
    for (const i of ids) ball.radius = Math.max(ball.radius, ball.center.distanceTo(v.fromBufferAttribute(at, i)));
    // They sink a little with the roundness of the Earth.
    ball.radius += 20;
    return g;
  });
}
/** Which piece of the ground a place belongs to: small ones near the pad, few large ones far out. */
const tile = (x: number, z: number) => (x < -700 ? 0 : x < 200 ? 1 : 2) + 10 * (z < -700 ? 0 : z < 80 ? 1 : z < 900 ? 2 : 3);

/** How wide and deep the raised pad is, and how far its sides reach out: the ground is bare and shaded round its foot. */
export const padFoot = { value: new THREE.Vector3(70, 66, 13) };
const curve = `p.y -= dot(p.xz, p.xz) / ${2 * EARTH_R}.0;`;
function ground(sky: Sky): THREE.Group {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...sky.u, uMound: padFoot, uTrees: trees_ }, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 6,
    vertexShader: `varying vec3 vAt, vN; void main() { vN = normal; vec3 p = position; ${curve} vAt = p; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: groundGlsl + woodGlsl + /* glsl */`
uniform vec3 uMound; uniform sampler2D uTrees;
// Crowns seen from far off: one to each square of 8 m, a little off its middle. Gives how high the crown is here (0 in the
// gaps), the way out from its middle, and a number of its own.
vec4 crowns_(vec2 p) {
  // Turned and bent, so that no rows show.
  vec2 g = mat2(.83, .56, -.56, .83) * p / 8.0 + (vec2(noise(vec3(p / 13.0, 2.0)), noise(vec3(p / 13.0, 7.0))) - .5) * 1.1, b = floor(g - .5); float best = 9.0; vec2 way = vec2(0.0); float own = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 c = b + vec2(i & 1, i >> 1); float h = fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453);
    vec2 q = g - c - .5 - (vec2(h, fract(h * 57.0)) - .5) * .9; float d = dot(q, q) / (.3 + .55 * fract(h * 13.0));
    if (d < best) { best = d; way = q; own = h; }
  }
  return vec4(sqrt(max(1.0 - best, 0.0)), way * mat2(.83, .56, -.56, .83), own);
}
varying vec3 vAt, vN;
void main() {
  vec3 at = vAt, way = at - uPad, up = normalize(vec3(at.x, R, at.z)), n = normalize(vN); float t = length(way), r = length(at.xz), foot = t * uPix / max(abs(dot(way / t, n)), .25);
  float level = at.y + r * r / ${2 * EARTH_R}.0, above = level + ${SEA}.0;
  if (above < -1.0) discard;
  float k1 = 1.0 - smoothstep(2.0, 14.0, foot), mid = mix(.5, fbm(at / 17.0, uOct - 1), k1), big = fbm(at / 190.0 + 7.0, uOct);
  // Bare rock where it is steep, in layers that lean a little.
  float flat_ = n.y + (mid - .5) * .35, rock = max(1.0 - smoothstep(.66, .86, flat_), 1.0 - smoothstep(5.0, 11.0, above + (mid - .5) * 6.0));
  if (rock > 0.0) {
    // Broken faces, each lit for itself.
    vec3 face = normalize(cross(dFdx(at), dFdy(at))); if (dot(face, n) < 0.0) face = -face;
    n = normalize(mix(n, face, rock * .45));
    float k = 1.0 - smoothstep(.4, 3.0, foot);
    if (k > 0.0) { vec3 q = at / vec3(5.0, 2.2, 5.0); float a = noise(q); n = normalize(n + (vec3(noise(q + vec3(.4, 0, 0)), noise(q + vec3(0, .4, 0)), noise(q + vec3(0, 0, .4))) - a) * k * rock * .8); }
  }
  float joint = 1.0;
  if (rock > 0.0) {
    // Blocks and joints, laid on the face from the side it turns to.
    vec3 side = normalize(vec3(-n.z, 0.0, n.x) + vec3(1e-4)); // Measured along the coast, never along the face itself: that turns from point to point and would draw rings.
    vec2 q = vec2(at.z + at.x * .7, level);
    float soft = 1.0 - smoothstep(.6, 4.0, foot);
    if (uDetail > 0.0 && soft > 0.0) {
      vec3 wide_ = bare(q / vec2(7.0, 3.2), 9.0, foot / 4.0), fine = bare(q, 6.0, foot);
      n = normalize(n + (side * (wide_.x * 1.1 + fine.x * .5) + vec3(0.0, wide_.y * 1.1 + fine.y * .5, 0.0)) * soft * rock);
      joint = mix(1.0, clamp(wide_.z * wide_.z * fine.z * 1.1, .45, 1.3), soft);
    }
    // Ledges, still seen from far off.
    float far_ = 1.0 - smoothstep(3.0, 14.0, foot), a = noise(vec3(q.x / 23.0, level / 2.6, 5.0)); n = normalize(n + vec3(0.0, (noise(vec3(q.x / 23.0, level / 2.6 + .3, 5.0)) - a) * 2.2 * far_ * rock, 0.0));
  }
  vec3 stone = vec3(0.0);
  if (rock > 0.0) {
  float layer = noise(vec3((level + (big - .5) * 14.0) / 3.3, 1.0, 1.0));
  stone = mix(vec3(.085, .070, .052), vec3(.30, .245, .17), layer * .55 + mid * .6 - .1);
  // Upright breaks in the rock.
  float along = at.z + at.x * .7, crack = noise(vec3(along / 3.6 + noise(at / 5.0) * .5, level / 45.0, 1.0)), seam = noise(vec3(along / 11.0 + 4.0, level / 60.0, 2.0));
  stone *= mix(1.0, (.66 + .34 * smoothstep(.0, .14, abs(crack - .5))) * (.75 + .5 * seam), 1.0 - smoothstep(1.5, 9.0, foot));
  }
  vec3 grass = mix(vec3(.038, .070, .018), vec3(.112, .126, .040), smoothstep(.3, .75, fbm(at / 61.0, uOct - 1)));
  grass = mix(grass, vec3(.17, .15, .068), smoothstep(.62, .8, big) * .6);
  // The meadows: dry and green by patches, scrub in clumps, earth where it is worn or steep, and tracks trodden through.
  float k2_ = 1.0 - smoothstep(.6, 6.0, foot), k3_ = 1.0 - smoothstep(2.0, 14.0, foot);
  float patch_ = fbm(at / 23.0 + 11.0, uOct - 1), dry = smoothstep(.50, .66, patch_) * k3_;
  grass = mix(grass, vec3(.155, .122, .052) * (.8 + .4 * mid), dry * .7);
  // Scrub: small bushes each to itself, thicker here than there.
  float scrub = smoothstep(.50, .72, fbm(at / 41.0 + 23.0, 3)) * smoothstep(.55, .75, (k2_ > 0.0 ? mix(.5, noise(at / 1.7) * .6 + noise(at / .7) * .4, k2_) : .5)) * smoothstep(90.0, 160.0, r) * .85;
  grass = mix(grass, vec3(.014, .030, .011) * (.7 + .9 * (k2_ > 0.0 ? mix(.5, noise(at / 1.1), k2_) : .5)), scrub);
  float earth = max(smoothstep(.66, .76, fbm(at / 31.0 + 41.0, uOct - 1)), smoothstep(.96, .88, n.y) * smoothstep(.45, .65, mid));
  float path = k3_ <= 0.0 || r < 150.0 ? 0.0 : (1.0 - smoothstep(.004, .016, abs(noise(at / 170.0 + 5.0) + .08 * noise(at / 19.0) - .54))) * step(.42, noise(at / 260.0)) * smoothstep(150.0, 260.0, r) * k3_;
  grass = mix(grass, vec3(.19, .125, .070) * (.75 + .5 * (k2_ > 0.0 ? mix(.5, noise(at / 1.7), k2_) : .5)), max(earth * .8, path));
  // Woods further off than the trees themselves are drawn: a closed roof of crowns, lit on one side, dark between.
  float wood = woodland_(at.xz) + (mid - .5) * 3.0 + ((k3_ > 0.0 ? mix(.5, noise(at / 7.0), k3_) : .5) - .5) * 1.6, inland = smoothstep(12.0, 60.0, -offshore_(at.xz));
  float woods = smoothstep(-.3, .25, wood) * smoothstep(220.0, 360.0, r) * inland * (1.0 - rock);
  if (uSun.y > .0 && uOct > 3 && r > 230.0) {
    // Their shadow falls on the meadow beside them.
    vec2 to = at.xz + uSun.xz / max(uSun.y, .15) * 11.0;
    grass *= 1.0 - .3 * smoothstep(-.25, .15, woodland_(to) + (mid - .5) * 3.0) * smoothstep(230.0, 420.0, r) * inland * (1.0 - woods);
  }
  if (woods > 0.0) {
    float k = uOct > 3 ? 1.0 - smoothstep(1.5, 9.0, foot) : 0.0, k4_ = 1.0 - smoothstep(.3, 2.0, foot);
    // Bunches of leaves, which also fray the edges of the crowns.
    float bunch = k2_ > 0.0 ? mix(.5, noise(at / 1.9), k2_) : .5, speck = k4_ > 0.0 ? mix(.5, noise(at / .65), k4_) : .5;
    vec4 c = k > 0.0 ? mix(vec4(.62, 0.0, 0.0, .5), crowns_(at.xz + (vec2(bunch, speck) - .5) * 2.4), k) : vec4(.62, 0.0, 0.0, .5);
    vec3 leaf = mix(vec3(.026, .050, .019), vec3(.056, .072, .020), c.w * c.w) * (.6 + .55 * sqrt(c.x)) * (.45 + 1.1 * bunch) * (.7 + .6 * speck) * (.75 + .5 * noise(at / 47.0));
    grass = mix(grass, leaf, woods);
    n = normalize(n + (vec3(c.y, 0.0, c.z) * .8 * k + vec3(bunch - .5, 0.0, speck - .5) * 1.4 * k2_) * woods);
  }
  {
    // Shade of the trees that stand here, thrown away from the sun, and the dimmer floor between them.
    vec2 from = uSun.xz / max(uSun.y, .25) * 4.0;
    float shade = texture(uTrees, (at.xz + from) / ${TREES_WIDE}.0 + .5).r, among = texture(uTrees, at.xz / ${TREES_WIDE}.0 + .5).g;
    grass *= (1.0 - .55 * shade * step(0.0, uSun.y) * (1.0 - .6 * woods)) * (1.0 - .35 * smoothstep(.1, .8, among) * (1.0 - .5 * woods));
  }
  // Round the foot of the pad: gravel, then trodden earth, then turf.
  float out_ = max(abs(at.x) - uMound.x, abs(at.z) - uMound.y) - uMound.z + (noise(at / 2.6) - .5) * 3.0;
  if (out_ < 9.0 && above > ${SEA - 1}.0) {
    vec3 gravel = vec3(.19, .17, .14) * (.7 + .6 * mix(.5, noise(at * 4.0), 1.0 - smoothstep(.1, .5, foot)));
    grass = mix(grass, vec3(.17, .12, .07), (1.0 - smoothstep(3.0, 8.0, out_)) * .7);
    grass = mix(grass, gravel, 1.0 - smoothstep(2.0, 3.4, out_));
  }
  if (uDetail > 0.0 && foot < .35) { float show = 1.0 - smoothstep(.05, .35, foot); vec3 s = bare(at.xz, rock > .5 ? 7.0 : 10.0, foot); grass *= mix(1.0, s.z, show); stone *= mix(1.0, s.z, show); n = normalize(n + vec3(s.x, 0.0, s.y) * show); }
  grass *= .8 + .4 * mix(.5, noise(at * 1.4), 1.0 - smoothstep(.2, 1.0, foot));
  vec3 col = mix(grass, stone * joint, rock);
  // Dark and wet where the waves reach.
  col *= 1.0 - .66 * (1.0 - smoothstep(2.0, 7.0, above + (mid - .5) * 4.0));
  float mu = dot(up, uSun); vec3 sunny = sunlight(0.0, mu) * SUN * (uVol > .5 && uH < 30000.0 ? mix(1.0, gaps_(at, uSun), smoothstep(500.0, 1800.0, r)) : 1.0), blue = uBlue * smoothstep(-.12, .1, mu);
  col *= (sunny * max(dot(n, uSun), 0.0) + blue * mix(.6 + .4 * n.y, 1.5, rock)) / 3.1416;
  // Less of the sky reaches into the corner where the pad meets the ground.
  col *= 1.0 - .45 * exp(-max(out_, 0.0) / 2.2) * step(${SEA - 1}.0, above);
  // Spray along the foot of the cliffs.
  if (above < 4.0) col = mix(col, (sunny * max(mu, 0.0) + blue) * .2, (1.0 - smoothstep(.0, 1.7, above * .9 - 1.3 * sin(uTime * .7 + at.z * .11 + at.x * .07))) * smoothstep(.35, .7, noise(vec3(at.xz / 3.0, uTime * .4)) * .6 + noise(at / 1.3) * .4) * smoothstep(.25, .8, noise(vec3(at.xz / .6, uTime * .9))) * .8 * step(above, 4.0));
  gl_FragColor = vec4(haze_(col, way), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}` });
  const out = new THREE.Group(); out.add(...shape().map(g => new THREE.Mesh(g, m)));
  return out;
}

/** Which picture of the trees the ground takes its shade from, over this many metres. */
const trees_ = { value: null as THREE.Texture | null }, TREES_WIDE = 3600;
/** A tree for far off, of size 1: a closed crown, plainer for the very far ones. */
function card(fir: boolean, far: boolean): THREE.BufferGeometry {
  if (fir) return spire(0.05, far ? 1.25 : 1.35, 0.46, far ? 1 : 2, far ? 6 : 8, 2.4, 2);
  return far ? bud(0.04, 1.0, 0.64, 2.6) : round(0.02, 1.04, 0.66, 2, 0, 2.6, 2, -0.9);
}

/** Where no tree may stand. */
export type Keep = (x: number, z: number) => boolean;
/** Trees closer to the pad than this have trunks, leaves and levels of detail, m. */
const NEAR = 260;
let leafy: THREE.MeshStandardMaterial | null = null;
/** The material of the far trees' pictures. */
export function foliage(): THREE.MeshStandardMaterial {
  if (!leafy) { leafy = new THREE.MeshStandardMaterial({ map: crowns(), alphaTest: 0.36, roughness: 1, side: THREE.DoubleSide, color: 0x98a48c, vertexColors: true }); dress(leafy, { clean: true }); }
  return leafy;
}
/** The woods: the far trees to draw, and the near ones for the grove to grow. */
function forest(clear: Keep): { far: THREE.Object3D[]; near: Spot[] } {
  const rnd = dice(61), broad: [number, number, number, number][] = [], firs: typeof broad = [], near: Spot[] = [];
  for (let n = 0, more = false; n < 90_000 && broad.length + firs.length + near.length < 1900; n++) {
    // After the first, many are set only where the ground is painted as wood.
    more ||= broad.length + firs.length + near.length >= 1350;
    // Most where they are seen from close by.
    const a = rnd() * Math.PI * 2, r = more ? 270 + rnd() ** 1.3 * 780 : 55 + rnd() ** 1.7 * 1500, x = Math.cos(a) * r, z = Math.sin(a) * r, size = 5 + rnd() ** 1.5 * 8, pick = rnd();
    if (coastAt(z) - x < 30 || woodland(x, z) + (wave(x / 23, z / 23) - 0.5) * 1.6 < (more ? 0.75 : r < 250 ? 0.55 : pick < 0.04 ? -1 : 0.25) || !(clear(x, z) && clear(x + 4, z) && clear(x - 4, z) && clear(x, z + 4) && clear(x, z - 4))) continue;
    const y = landAt(x, z); if (y < -2 || Math.abs(landAt(x + 6, z) - y) > 6) continue;
    const fir = wave(x / 160, z / 160) + pick * 0.3 > 0.68;
    if (r < NEAR && y < 0.5) near.push({ x, z, turn: pick * 40, size: size * (fir ? 0.2 : 0.23), kind: fir ? 'pine' : 'oak' });
    else (fir ? firs : broad).push([x, y, z, size * (1 + smooth(500, 1500, r) * 0.5)]);
  }
  // Tops of the stacks.
  for (const [x, z, r, h] of STACKS) for (let i = 0; i < r / 3; i++) broad.push([x + (rnd() - 0.5) * r * 0.6, -SEA + h * 0.86, z + (rnd() - 0.5) * r * 0.6, 3 + rnd() * 4]);
  // In four directions from the pad, near and far, for the same reason.
  const quarter = (l: typeof broad) => Array.from({ length: 8 }, (_, q) => l.filter(([x, , z]) => (Math.floor((Math.atan2(z, x) / 6.2832 + 0.5) * 4) % 4) + (Math.hypot(x, z) < 480 ? 0 : 4) === q));
  const far = [...quarter(broad).map(l => [l, 0] as const), ...quarter(firs).map(l => [l, 1] as const)].filter(([l]) => l.length).map(([list, kind]) => {
    const mesh = new THREE.InstancedMesh(card(kind === 1, Math.hypot(list[0]![0], list[0]![2]) >= 480), canopy(), list.length), at = new THREE.Matrix4(), turn = new THREE.Quaternion(), tint = new THREE.Color();
    list.forEach(([x, y, z, s], i) => {
      at.compose(new THREE.Vector3(x, y - (x * x + z * z) / (2 * EARTH_R) - s * 0.08, z), turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 2.4), new THREE.Vector3(s * (0.85 + rnd() * 0.35), s * (0.75 + rnd() * 0.55), s));
      mesh.setMatrixAt(i, at);
      // Some young and yellow, some old and dark.
      const l = 0.7 + rnd() * 0.55, warm = rnd(); mesh.setColorAt(i, tint.setRGB(l * (kind ? 0.75 : 0.8 + warm * 0.55), l * (kind ? 0.92 : 1), l * (kind ? 1.0 : 1.15 - warm * 0.5)));
    });
    mesh.computeBoundingSphere();
    // Fewer of them at the lower quality steps.
    mesh.onBeforeRender = () => { mesh.count = Math.ceil(list.length * ([0.6, 0.8, 1][skin.uDetail.value] ?? 1)); };
    return mesh;
  });
  // Their places, for the ground.
  trees_.value = treeMap([...broad.map(([x, , z, s]) => ({ x, z, r: s * 0.6 })), ...firs.map(([x, , z, s]) => ({ x, z, r: s * 0.45 })), ...near.map(p => ({ x: p.x, z: p.z, r: p.size * (p.kind === 'pine' ? 1.1 : 1.6) }))], TREES_WIDE);
  return { far, near };
}

/** The land and its woods, made the first time it is looked at. */
let rock: THREE.Group | null = null;
export function coastLand(sky: Sky, clear: Keep): { group: THREE.Group; near: Spot[] } {
  const g = new THREE.Group(), woods = forest(clear); g.add((rock ??= ground(sky)).clone(), ...woods.far);
  return { group: g, near: woods.near };
}
