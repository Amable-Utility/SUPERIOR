// The invented cliff coast: land, cliffs and rock stacks as one mesh, and the forest on it. Built once, from numbers,
// and only looked at after that. The sea under it is drawn by the sky.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SEA, STACKS, coastAt, hill, wave } from './coastline.ts';
import { dice } from '../field.ts';
import { smooth } from './math.ts';
import { EARTH_R, groundGlsl, type Sky } from './sky.ts';
import { dress } from './surface.ts';

/** Columns of the mesh, m inland from the cliffs' edge, and how far up the face each of the first is. */
const INLAND = [-6, -1, 1, 6, 7.5, 12, 13.5, 18, 24, 32, 40, 60, 90, 130, 180, 240, 310, 390, 480, 580, 690, 810, 950, 1120, 1320, 1600, 2000, 2500, 3200, 4100, 5300, 6800, 8600, 11_000, 15_500];
// Steep drops with ledges between them.
const FACE = [-0.12, -0.04, 0.24, 0.3, 0.55, 0.61, 0.85, 0.94];
const rows = (() => { const up = [0]; for (let z = 0; z < 14_500;) up.push(z += z < 750 ? 8 : Math.min(520, 8 + (z - 750) * 0.075)); return [...up.slice(1).reverse().map(z => -z), ...up]; })();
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
function shape(): THREE.BufferGeometry {
  make();
  const W = INLAND.length, pos = new Float32Array(rows.length * W * 3), ix: number[] = [];
  rows.forEach((z, k) => INLAND.forEach((d, i) => {
    // The face is broken up, the ground above it is not.
    // Buttresses and clefts run up the whole face, so the same offset goes for every ledge of it.
    const face = i > 0 && i < FACE.length ? 1 : 0, cleft = wave(z / 17, 4.2), jx = face * ((cleft - 0.5) * 16 - (cleft < 0.3 ? 5 : 0) + (wave(z / 9, i * 0.9) - 0.5) * 5), jy = face * (wave(z / 15, i * 5.3) - 0.5) * 5;
    pos.set([coastAt(z) - d + jx, high[k * W + i]! + jy, z], (k * W + i) * 3);
  }));
  for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < W - 1; i++) { const a = k * W + i, b = a + W; ix.push(a, a + 1, b, a + 1, b + 1, b); }
  const land = new THREE.BufferGeometry(); land.setAttribute('position', new THREE.BufferAttribute(pos, 3)); land.setIndex(ix);
  const stacks = STACKS.map(([x, z, r, h], n) => {
    const at: number[] = [], id: number[] = [], sides = 13, rnd = dice(131 + n * 17), up = [-0.12, 0.06, 0.3, 0.55, 0.76, 0.9, 1], wide = [1.25, 1.05, 0.86, 0.74, 0.6, 0.4, 0.03];
    up.forEach((f, i) => { for (let s = 0; s < sides; s++) { const a = s / sides * Math.PI * 2 + i * 0.13, k = wide[i]! * r * (0.72 + rnd() * 0.56); at.push(x + Math.cos(a) * k + r * 0.25 * f, -SEA + h * f * (0.9 + rnd() * 0.16), z + Math.sin(a) * k); } });
    for (let i = 0; i < up.length - 1; i++) for (let s = 0; s < sides; s++) { const a = i * sides + s, b = i * sides + (s + 1) % sides; id.push(a, a + sides, b, b, a + sides, b + sides); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(id); return g;
  });
  const all = mergeGeometries([land, ...stacks]); all.computeVertexNormals();
  return all;
}

const curve = `p.y -= dot(p.xz, p.xz) / ${2 * EARTH_R}.0;`;
function ground(sky: Sky): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    uniforms: sky.u, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 6,
    vertexShader: `varying vec3 vAt, vN; void main() { vN = normal; vec3 p = position; ${curve} vAt = p; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: groundGlsl + /* glsl */`
varying vec3 vAt, vN;
void main() {
  vec3 at = vAt, way = at - uPad, up = normalize(vec3(at.x, R, at.z)), n = normalize(vN); float t = length(way), r = length(at.xz), foot = t * uPix / max(abs(dot(way / t, n)), .25);
  float level = at.y + r * r / ${2 * EARTH_R}.0, above = level + ${SEA}.0;
  if (above < -1.0) discard;
  float k1 = 1.0 - smoothstep(2.0, 14.0, foot), mid = mix(.5, fbm(at / 17.0, 4), k1), big = fbm(at / 190.0 + 7.0, uOct);
  // Bare rock where it is steep, in layers that lean a little.
  float flat_ = n.y + (mid - .5) * .35, rock = max(1.0 - smoothstep(.66, .86, flat_), 1.0 - smoothstep(1.0, 6.0, above));
  if (rock > 0.0) {
    // Broken faces, each lit for itself.
    vec3 face = normalize(cross(dFdx(at), dFdy(at))); if (dot(face, n) < 0.0) face = -face;
    n = normalize(mix(n, face, rock * .45));
    float k = 1.0 - smoothstep(.4, 3.0, foot);
    if (k > 0.0) { vec3 q = at / vec3(5.0, 2.2, 5.0); float a = noise(q); n = normalize(n + (vec3(noise(q + vec3(.4, 0, 0)), noise(q + vec3(0, .4, 0)), noise(q + vec3(0, 0, .4))) - a) * k * rock * .8); }
  }
  float layer = noise(vec3((level + (big - .5) * 14.0) / 3.3, 1.0, 1.0));
  vec3 stone = mix(vec3(.085, .070, .052), vec3(.30, .245, .17), layer * .55 + mid * .6 - .1);
  // Upright breaks in the rock.
  float crack = noise(vec3(at.x / 3.6, level / 30.0, at.z / 3.6)), seam = noise(vec3(at.x / 11.0 + 4.0, level / 60.0, at.z / 11.0));
  stone *= mix(1.0, (.66 + .34 * smoothstep(.0, .14, abs(crack - .5))) * (.75 + .5 * seam), 1.0 - smoothstep(1.5, 9.0, foot));
  vec3 grass = mix(vec3(.052, .098, .020), vec3(.165, .185, .050), smoothstep(.3, .75, fbm(at / 61.0, 4)));
  grass = mix(grass, vec3(.23, .20, .085), smoothstep(.62, .8, big) * .6);
  // Woods further off than the trees themselves are drawn: dark, in clumps that catch the light on one side.
  float woods = smoothstep(.40, .55, fbm(at / 140.0 + 3.0, 4) + .25 * (mid - .5)) * smoothstep(330.0, 800.0, r) * smoothstep(12.0, 70.0, -offshore_(at.xz)) * (1.0 - rock);
  if (woods > 0.0) {
    float k = 1.0 - smoothstep(3.0, 22.0, foot);
    float crown = mix(.5, noise(at / 8.0), k);
    grass = mix(grass, vec3(.016, .038, .014) * (.5 + 1.1 * crown + .4 * mid), woods);
    if (k > 0.0) n = normalize(n + (vec3(noise(at / 9.0 + vec3(.5, 0, 0)), .5, noise(at / 9.0 + vec3(0, 0, .5))) - vec3(noise(at / 9.0), .5, noise(at / 9.0))) * 2.2 * k * woods);
  }
  if (uDetail > 0.0 && foot < .35) { float show = 1.0 - smoothstep(.05, .35, foot); vec3 s = bare(at.xz, rock > .5 ? 7.0 : 10.0, foot); grass *= mix(1.0, s.z, show); stone *= mix(1.0, s.z, show); n = normalize(n + vec3(s.x, 0.0, s.y) * show); }
  grass *= .8 + .4 * mix(.5, noise(at * 1.4), 1.0 - smoothstep(.2, 1.0, foot));
  vec3 col = mix(grass, stone, rock);
  // Dark and wet where the waves reach.
  col *= 1.0 - .62 * (1.0 - smoothstep(1.0, 4.5, above + (mid - .5) * 3.0));
  float mu = dot(up, uSun); vec3 sunny = sunlight(0.0, mu) * SUN * (uVol > .5 && uH < 30000.0 ? mix(1.0, gaps_(at, uSun), smoothstep(500.0, 1800.0, r)) : 1.0), blue = uBlue * smoothstep(-.12, .1, mu);
  col *= (sunny * max(dot(n, uSun), 0.0) + blue * mix(.6 + .4 * n.y, 1.5, rock)) / 3.1416;
  // Spray along the foot of the cliffs.
  col = mix(col, (sunny * max(mu, 0.0) + blue) * .2, (1.0 - smoothstep(.0, 1.7, above * .9 - 1.3 * sin(uTime * .7 + at.z * .11 + at.x * .07))) * smoothstep(.35, .7, noise(vec3(at.xz / 3.0, uTime * .4)) * .6 + noise(at / 1.3) * .4) * step(above, 4.0));
  gl_FragColor = vec4(haze_(col, way), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}` });
  const out = new THREE.Mesh(shape(), m); out.frustumCulled = false;
  return out;
}

/** A small picture of leaves close together, ragged at the edges of the gaps. */
function leaves(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!, rnd = dice(77);
  for (let i = 0; i < 2600; i++) {
    const px = rnd() * 256, py = rnd() * 256; x.fillStyle = `hsl(${78 + rnd() * 30} ${38 + rnd() * 20}% ${13 + rnd() * 22}%)`;
    // Over the edges too, so that it repeats without a seam.
    for (const [ox, oy] of [[0, 0], [-256, 0], [0, -256], [256, 0], [0, 256]]) { x.beginPath(); x.ellipse(px + ox!, py + oy!, 4 + rnd() * 5, 2 + rnd() * 3, i, 0, 7); x.fill(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
/** A crown of size 1: a lumpy ball for broad trees, a spire for firs. A few faces each. */
function crown(fir: boolean): THREE.BufferGeometry {
  const g = fir ? new THREE.ConeGeometry(0.52, 1.5, 8, 2, true).translate(0, 0.72, 0) : new THREE.IcosahedronGeometry(0.62, 0).translate(0, 0.55, 0), p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.62 + 0.8 * wave(x * 9 + y * 5, z * 9 - y * 3); p.setXYZ(i, x * k, y * (fir ? 1 : 0.85 + 0.3 * wave(y * 7, x * 4)), z * k); }
  g.computeVertexNormals();
  // Lit like a ball, not like its flat faces.
  const n = g.attributes.normal!, v = new THREE.Vector3(), shade: number[] = [];
  // Dark underneath, light on top.
  for (let i = 0; i < p.count; i++) { const k = 0.45 + 0.75 * Math.min(1, Math.max(0, p.getY(i) / (fir ? 1.4 : 1.1))); shade.push(k, k, k); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.y = (v.y - 0.45) * 0.9 + 0.2; v.normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return g;
}

/** Where no tree may stand. */
export type Keep = (x: number, z: number) => boolean;
function forest(clear: Keep): THREE.Object3D[] {
  const rnd = dice(61), broad: [number, number, number, number][] = [], firs: typeof broad = [], map = leaves();
  for (let n = 0; n < 60_000 && broad.length + firs.length < 2400; n++) {
    // Most where they are seen from close by.
    const a = rnd() * Math.PI * 2, r = 70 + rnd() ** 1.7 * 1500, x = Math.cos(a) * r, z = Math.sin(a) * r, size = 5 + rnd() * 6, pick = rnd();
    if (coastAt(z) - x < 38 || wave(x / 75 + 11, z / 75 + 5) < (r < 250 ? 0.56 : 0.38) || !clear(x, z)) continue;
    const y = landAt(x, z); if (y < -2 || Math.abs(landAt(x + 6, z) - y) > 6) continue;
    (wave(x / 160, z / 160) + pick * 0.3 > 0.68 ? firs : broad).push([x, y, z, size * (1 + smooth(500, 1500, r) * 0.5)]);
  }
  // Tops of the stacks.
  for (const [x, z, r, h] of STACKS) for (let i = 0; i < r / 4; i++) broad.push([x + (rnd() - 0.5) * r * 0.5, -SEA + h * 0.86, z + (rnd() - 0.5) * r * 0.5, 3 + rnd() * 4]);
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 1, side: THREE.DoubleSide, color: 0xc4ccb0, vertexColors: true }); dress(m, { clean: true });
  return [broad, firs].map((list, kind) => {
    const g = crown(kind === 1), uv = g.attributes.uv!; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 2);
    const mesh = new THREE.InstancedMesh(g, m, list.length), at = new THREE.Matrix4(), turn = new THREE.Quaternion(), tint = new THREE.Color();
    list.forEach(([x, y, z, s], i) => {
      at.compose(new THREE.Vector3(x, y - (x * x + z * z) / (2 * EARTH_R) - s * 0.12, z), turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 2.4), new THREE.Vector3(s, s * (kind ? 1.15 : 0.9 + (i % 5) * 0.09), s));
      mesh.setMatrixAt(i, at); const l = 0.7 + rnd() * 0.55; mesh.setColorAt(i, tint.setRGB(l * (kind ? 0.7 : 0.9 + rnd() * 0.4), l, l * (kind ? 0.95 : 0.7 + rnd() * 0.35)));
    });
    mesh.frustumCulled = false;
    return mesh;
  });
}

/** The land and its woods, made the first time it is looked at. */
let rock: THREE.Mesh | null = null;
export function coastLand(sky: Sky, clear: Keep): THREE.Group {
  const g = new THREE.Group(); g.add((rock ??= ground(sky)).clone(), ...forest(clear));
  return g;
}
