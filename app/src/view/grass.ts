// Grass that stands around the camera: real blades close by, wide ones further out. It is made once, and the graphics card
// moves it: it wraps around as the camera moves, bends in the wind and grows in patches.
import * as THREE from 'three';
import { dice } from '../field.ts';
import { dress } from './surface.ts';
import { mark } from './post.ts';

/** How grass grows: squares of it around the camera, m, height and blade width, m, how many tufts, and how much bare ground is left. */
interface Kind { near: number; far: number; tall: number; wide: number; tufts: [number, number]; bare: string; sway: number; /** Width of a painted tuft, m. */ card: number }
const MOWN: Kind = { near: 13, far: 48, tall: 0.15, wide: 0.015, tufts: [1400, 4200], bare: '.02, .34', sway: 2.2, card: 0.55 };
const DRY: Kind = { near: 13, far: 48, tall: 0.145, wide: 0.015, tufts: [800, 1500], bare: '.44, .66', sway: 2.2, card: 0.4 };
/** On open land nobody cuts it. It stands knee high, and is seen from further off. */
const WILD: Kind = { near: 24, far: 104, tall: 0.42, wide: 0.03, tufts: [700, 6300], bare: '.10, .36', sway: 0.75, card: 1.84 };

/** One tuft: so many blades, each a strip that narrows to a point. `parts` is how often a blade bends. */
function tuft(blades: number, parts: number, wide: number, spread: number, seed: number): THREE.BufferGeometry {
  const rnd = dice(seed), pos: number[] = [], side: number[] = [], up: number[] = [], ix: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = i * 2.39996 + rnd(), r = Math.sqrt((i + 0.5) / blades) * spread, tall = 0.6 + rnd() * 0.5, lean = 0.1 + rnd() * 0.42, face = a + (rnd() - 0.5) * 2, first = pos.length / 3;
    const [x, z, lx, lz, sx, sz] = [Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * lean, Math.sin(a) * lean, -Math.sin(face), Math.cos(face)];
    for (let k = 0; k <= parts; k++) {
      const t = k / parts, w = wide / 2 * (1 - t * t), y = tall * t * (1 - 0.18 * t * lean);
      for (const s of k < parts ? [-1, 1] : [0]) { pos.push(x + lx * t * t * tall, y, z + lz * t * t * tall); side.push(sx * w * s, sz * w * s); up.push(t); }
      if (k < parts - 1) { const n = first + k * 2; ix.push(n, n + 1, n + 3, n, n + 3, n + 2); } else if (k === parts - 1) { const n = first + k * 2; ix.push(n, n + 1, n + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2)); g.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1));
  // Lit like the ground it stands on, not like upright boards.
  g.setAttribute('normal', new THREE.Float32BufferAttribute(up.flatMap(() => [0, 1, 0]), 3)); g.setIndex(ix); return g;
}

/** Air pushed outwards along the ground, by engines or by a drone's fans: where from the pad, m, how hard (0 to 1), and how far it reaches, m. */
export const blast = { value: new THREE.Vector4(0, 0, 0, 1) };

/** Height of the ground, and whether grass grows there. Null where it does not. */
export type Floor = (x: number, z: number) => number | null;
/** The map covers a square this wide around the pad, with one point every 2 m. */
const MAP = 640, POINTS = 320;
/** Heights in red, 1 for grass in green. Steep faces stay bare. */
export function chart(floor: Floor | null, growth?: (x: number, z: number) => number): THREE.DataTexture {
  const n = floor ? POINTS : 1, d = new Float32Array(n * n * 2).fill(floor ? 0 : 1), step = MAP / POINTS;
  if (!floor) d[0] = 0;
  else {
    const at = (i: number) => (i + 0.5) * step - MAP / 2, bare = new Uint8Array(n * n);
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) { const h = floor(at(i), at(k)); if (h === null) bare[k * n + i] = 1; else d[(k * n + i) * 2] = h; }
    for (let k = 1; k < n - 1; k++) for (let i = 1; i < n - 1; i++) {
      const j = k * n + i; if (bare[j]) continue;
      const high = (m: number) => bare[m] ? d[j * 2]! : d[m * 2]!, slope = Math.hypot(high(j + 1) - high(j - 1), high(j + n) - high(j - n)) / (2 * step);
      d[j * 2 + 1] = (1 - THREE.MathUtils.smoothstep(slope, 0.6, 1.1)) * (growth?.(at(i), at(k)) ?? 1);
    }
    // A bare point takes the height of a neighbour, so that grass at the edge does not sink.
    for (let j = 1; j < n * n - 1; j++) if (bare[j]) d[j * 2] = !bare[j - 1] ? d[j * 2 - 2]! : !bare[j + 1] ? d[j * 2 + 2]! : 0;
  }
  const t = new THREE.DataTexture(Uint16Array.from(d, THREE.DataUtils.toHalfFloat), n, n, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/** Tufts further off are painted: a picture of many blades on crossed sheets. Red says how high up the blade, green how bright it is. */
let painted: THREE.Texture | null = null;
function picture(): THREE.Texture {
  if (painted) return painted;
  const c = document.createElement('canvas'), W = 512, H = 256; c.width = W; c.height = H; const x = c.getContext('2d')!, rnd = dice(77);
  for (let i = 0; i < 110; i++) {
    const at = W / 2 + (rnd() + rnd() - 1) * W * 0.36, tall = H * (0.45 + 0.53 * rnd() * (1 - Math.abs(at / W - 0.5) * 0.7)), lean = (at - W / 2) * 0.55 + (rnd() - 0.5) * 120, half = 3 + rnd() * 3, g = Math.round(120 + 105 * i / 110 + rnd() * 30);
    const fill = x.createLinearGradient(0, H, 0, 0); fill.addColorStop(0, `rgb(0 ${g} 0)`); fill.addColorStop(1, `rgb(255 ${g} 0)`); x.fillStyle = fill;
    const tip = THREE.MathUtils.clamp(at + lean, 4, W - 4); x.beginPath(); x.moveTo(at - half, H); x.quadraticCurveTo(at - half * 0.7, H - tall * 0.6, tip, H - tall); x.quadraticCurveTo(at + half * 0.7, H - tall * 0.6, at + half, H); x.fill();
  }
  painted = new THREE.CanvasTexture(c); painted.anisotropy = 8; return painted;
}
/** Two crossed sheets, one unit high. */
function sheets(wide: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), pos: number[] = [], up: number[] = [], uv: number[] = [], ix: number[] = [];
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI / 2 + 0.3, n = k * 4;
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) { pos.push(Math.cos(a) * s * wide / 2, t, Math.sin(a) * s * wide / 2); up.push(t); uv.push((s + 1) / 2, t); }
    ix.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(up.flatMap(() => [0, 0]), 2));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(up.flatMap(() => [0, 1, 0]), 3)); g.setIndex(ix); return g;
}

export const patches = /* glsl */`
uniform sampler2D uFloor; uniform vec4 uBlast;
attribute vec2 aSide; attribute float aUp; varying vec3 vBlade; varying float vAfar;
float cell_(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float patch_(vec2 p) { vec2 i = floor(p), f = fract(p); f *= f * (3.0 - 2.0 * f); return mix(mix(cell_(i), cell_(i + vec2(1, 0)), f.x), mix(cell_(i + vec2(0, 1)), cell_(i + 1.0), f.x), f.y); }
`;
function material(dry: boolean, kind: Kind, around: number, map: THREE.Texture, drawn = false, land: THREE.Texture | null = null): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, ...(drawn && { map: picture(), alphaTest: 0.3 }) }); dress(m, { sway: kind.sway, around_m: around, clean: true, fuzz: 0.2 });
  const first = m.onBeforeCompile.bind(m), glsl = (c: number[]) => `vec3(${c.map(x => x.toFixed(3)).join()})`;
  // Foot, blade, and the dry tips that some patches have.
  const [foot, blade, tip, ground] = dry ? [[0.085, 0.066, 0.034], [0.3, 0.235, 0.115], [0.42, 0.34, 0.18], [0.32, 0.23, 0.145]] : [[0.036, 0.060, 0.015], [0.082, 0.128, 0.028], [0.17, 0.178, 0.066], [0.09, 0.11, 0.042]];
  m.onBeforeCompile = (s, r) => {
    first(s, r); s.uniforms.uFloor = { value: map }; s.uniforms.uBlast = blast; s.uniforms.uMark = mark;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uMark;').replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a = uMark;');
    if (land) {
      s.uniforms.uLandColour = { value: land };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform sampler2D uLandColour; varying vec3 vLand;').replace('vAfar = far_;', 'vLand = textureLod(uLandColour, spot / 40960.0 + .5, 2.0).rgb * .5; vAfar = far_;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLand;');
    }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + patches)
      // Blades that are far get wider, or they would flicker. Tall and short, dense and bare follow slow waves over the land.
      .replace('p *= smoothstep(.49', `float far_ = length(spot - eye), p1 = patch_(spot * .16 + 7.0), p2 = patch_(spot * .75), full_ = smoothstep(${kind.bare}, p1 * .65 + p2 * .35);
  p.xz += aSide * (1.0 + far_ * ${(kind === WILD ? 0.09 : 0.2).toFixed(2)}); p.y *= (.55 + p1 * .75) * (.75 + .5 * p2); p *= full_;
  float wave_ = sin(uTime * .9 - dot(spot, uWind.xz) * .35 / max(length(uWind), .1)); vec2 land_ = texture(uFloor, spot / ${MAP.toFixed(1)} + .5).rg; p *= smoothstep(.55, .95, land_.g) * smoothstep(40.0, 25.0, cameraPosition.y - at.y - land_.r);
  vec2 off_ = spot - uBlast.xy; float push_ = uBlast.z * exp(-dot(off_, off_) / (uBlast.w * uBlast.w)) * (.8 + .2 * sin(uTime * 23.0 + spot.x * 5.0 + spot.y * 3.0));
  move.y += land_.r; move.xz += off_ / max(length(off_), .01) * push_ * p.y * sqrt(size.y) * 1.1; p.y *= 1.0 - .7 * push_;
  vAfar = far_; vBlade = vec3(aUp, p1 * .5 + p2 * .5, wave_ * min(length(uWind), 1.0));
  p *= smoothstep(.49`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBlade; varying float vAfar;')
      // Both sides of a blade are lit from above.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n\tnormal = normalize(vNormal);')
      .replace('#include <map_fragment>', '#ifdef USE_MAP\n\tvec4 drawn_ = texture2D(map, vMapUv); float up_ = drawn_.r, light_ = drawn_.g * 1.15; diffuseColor.a = drawn_.a;\n#else\n\tfloat up_ = vBlade.x, light_ = 1.0;\n#endif')
      .replace('#include <color_fragment>', `#include <color_fragment>
	diffuseColor.rgb = mix(mix(${glsl(foot!)}, ${glsl(ground!)}, ${drawn ? '.85' : '.4'}), mix(${glsl(blade!)}, ${glsl(tip!)}, smoothstep(.35, 1.0, up_) * smoothstep(.35, .8, vBlade.y)), smoothstep(0.0, .75, up_)) * light_ * (.82 + .36 * vBlade.y) * (1.0 + .14 * vBlade.z * vBlade.x);
	// Far blades take the colour of the ground, so that no edge shows where they end.
	diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(ground!)}, .75 * smoothstep(${(kind.far * 0.1).toFixed(1)}, ${(kind.far * 0.44).toFixed(1)}, vAfar));${land ? '\n\tdiffuseColor.rgb = mix(diffuseColor.rgb * 1.3, (vLand * .5 + vec3(.06, .08, .024)) * (.85 + .8 * up_), .6);' : ''}`);
  };
  const old = m.customProgramCacheKey(); m.customProgramCacheKey = () => old + ' grass ' + dry + kind.tall + drawn + !!land;
  return m;
}

export function field(g: THREE.BufferGeometry, m: THREE.Material, count: number, around: number, tall: number, low: number, seed: number): THREE.InstancedMesh {
  const rnd = dice(seed), o = new THREE.InstancedMesh(g, m, count), side = Math.ceil(Math.sqrt(count)), at = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);
  // One in every small square, somewhere in it: no bare gaps and no rows.
  for (let i = 0; i < count; i++) {
    const n = Math.floor(i * side * side / count), x = ((n % side + rnd()) / side - 0.5) * around, z = ((Math.floor(n / side) + rnd()) / side - 0.5) * around, s = tall * (0.75 + rnd() * 0.5);
    o.setMatrixAt(i, at.compose(new THREE.Vector3(x, low, z), new THREE.Quaternion().setFromAxisAngle(up, rnd() * 6.283), new THREE.Vector3(1, s, 1)));
  }
  o.frustumCulled = false; return o;
}

/** Grass for a place at this height. `share` thins it out where little can be spent, 1 is the full amount. */
export function meadow(dry: boolean, low: number, floor: Floor | null = null, share = 1, map = chart(floor), land: THREE.Texture | null = null): THREE.Object3D[] {
  const k = dry ? DRY : floor ? WILD : MOWN, size = k.tall / MOWN.tall;
  const near = field(tuft(k === WILD ? 7 : 8, 2, k === WILD ? k.wide * (land ? 1.4 : 1.12) : k.wide, 0.2 * Math.sqrt(size), 31), material(dry, k, k.near, map, false, land), Math.round(k.tufts[0] * share), k.near, k.tall, low, 17);
  const far = field(sheets(k.card), material(dry, k, k.far, map, true, land), Math.round(k.tufts[1] * share), k.far, k.tall * 1.15, low, 29);
  near.receiveShadow = true; return [near, far];
}
