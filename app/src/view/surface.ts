// What surfaces are made of, close up. Twelve small pictures, drawn once at the start by the graphics card, hold bumps,
// roughness and light and dark of twelve kinds of surface. They are laid on by position, so no model needs coordinates.
import * as THREE from 'three';
import { air, hazeGlsl } from './light.ts';

const SIZE = 512;
export const Coat = { metal: 0, paint: 1, black: 2, steel: 3, cloth: 4, carbon: 5, concrete: 6, soil: 7, sand: 8, lake: 9, grass: 10, bark: 11 } as const;
const KINDS = 12;

/** Every pattern repeats after one picture. Red, green: slope. Blue: roughness, 0.5 is unchanged. Alpha: brightness, 0.5 is unchanged. */
const draw = /* glsl */`
precision highp float; varying vec2 vU; uniform int uKind;
float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h2(vec2 p) { return vec2(h1(p), h1(p + 71.7)); }
float n(vec2 u, vec2 k) { vec2 p = u * k, i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec2 a = mod(i, k), b = mod(i + 1.0, k); return mix(mix(h1(a + k), h1(vec2(b.x, a.y) + k), f.x), mix(h1(vec2(a.x, b.y) + k), h1(b + k), f.x), f.y); }
float f(vec2 u, float k) { return n(u, vec2(k)) * .5 + n(u, vec2(k * 2.0)) * .25 + n(u, vec2(k * 4.0)) * .15 + n(u, vec2(k * 8.0)) * .1; }
// Distance to the nearest and second nearest of scattered points, and the number of the nearest.
vec3 w(vec2 u, float k) { vec2 p = u * k, i = floor(p), o = fract(p); vec3 r = vec3(9.0, 9.0, 0.0); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), c = mod(i + g, k); float d = length(g + h2(c + k) - o); if (d < r.x) r = vec3(d, r.x, h1(c + 5.0)); else if (d < r.y) r.y = d; } return r; }
// Height, roughness, brightness.
vec3 make(vec2 u) {
  if (uKind == 0) { float s = n(u, vec2(6, 256)) * .6 + n(u, vec2(12, 128)) * .4, c = f(u, 4.0); return vec3(s * .25, .5 + (c - .5) * .5 + (s - .5) * .25, .5 + (c - .5) * .16 + (s - .5) * .08); }
  if (uKind == 1) { float p = n(u, vec2(96)) * .6 + n(u, vec2(48)) * .4, c = f(u, 3.0), s = n(u, vec2(40, 3)) * n(u, vec2(12, 2)); return vec3(p * .3, .5 + (c - .5) * .35, .52 - s * s * .16 - max(c - .55, 0.0) * .2); }
  if (uKind == 2) { float p = n(u, vec2(64)), c = f(u, 4.0), s = smoothstep(.72, .9, n(u, vec2(24, 90))); return vec3(p * .3, .5 + (c - .5) * .6, .48 + s * .1 + (c - .5) * .3); }
  if (uKind == 3) { float c = f(u, 4.0), r = smoothstep(.74, .84, c + n(u, vec2(60, 6)) * .12), g = n(u, vec2(128)); return vec3(c * .4 + r * g * .9, .5 + r * .4 + (g - .5) * .1, mix(.5 + (c - .5) * .25, .9 + g * .1, r)); }
  if (uKind == 4) { vec2 t = u * 64.0 * 3.14159; float a = abs(sin(t.x)), b = abs(sin(t.y)), k = mod(floor(u.x * 64.0) + floor(u.y * 64.0), 2.0); return vec3(mix(a, b, k) * .8, .5 + (f(u, 4.0) - .5) * .3, .46 + mix(a, b, k) * .06); }
  if (uKind == 5) { vec2 c = floor(u * 32.0), o = fract(u * 32.0); float k = step(2.0, mod(c.x + c.y, 4.0)), a = sin(3.14159 * mix(o.x, o.y, k)), g = mix(n(u, vec2(512, 32)), n(u, vec2(32, 512)), k); return vec3(a * .7, .5 + (g - .5) * .3, .36 + k * .22 + g * .08); }
  if (uKind == 6) { float c = f(u, 5.0), g = n(u, vec2(200)), p = smoothstep(.16, .05, w(u, 40.0).x) * step(.7, w(u, 40.0).z), e = w(u + (f(u, 8.0) - .5) * .04, 3.0).y - w(u + (f(u, 8.0) - .5) * .04, 3.0).x, k = smoothstep(.012, .0, e) * smoothstep(.5, .65, c); return vec3(c * .7 + g * .25 - p * .8 - k, .5 + (g - .5) * .2, .5 + (c - .5) * .34 + (g - .5) * .08 - p * .12 - k * .2); }
  if (uKind == 7) { vec3 a = w(u, 24.0), b = w(u + .37, 60.0); float c = f(u, 6.0), s = smoothstep(.42, .1, a.x) * step(.55, a.z), t = smoothstep(.42, .1, b.x) * step(.5, b.z); return vec3(c * 1.4 + s * 1.1 + t * .5, .5, .5 + (c - .5) * .4 + s * (a.z - .7) * .5 + t * (b.z - .7) * .35); }
  if (uKind == 8) { float c = f(u, 4.0), r = sin((u.y * 14.0 + (n(u, vec2(4)) + n(u, vec2(8, 3)) * .5) * .9) * 6.28318), g = n(u, vec2(256)); return vec3(r * .55 + c * .8 + g * .25, .5, .5 + r * .025 + (g - .5) * .16 + (c - .5) * .18); }
  if (uKind == 9) { vec2 q = u + (vec2(f(u, 8.0), f(u + .3, 8.0)) - .5) * .05; vec3 a = w(q, 9.0), b = w(q + .21, 26.0); float e = smoothstep(.0, .09, a.y - a.x), k = smoothstep(.0, .10, b.y - b.x), g = n(u, vec2(200)); return vec3(e * 1.3 + k * .45 + g * .12, .5, .5 - (1.0 - e) * .22 - (1.0 - k) * .07 + (a.z - .5) * .06 + (g - .5) * .06); }
  if (uKind == 10) { vec3 a = w(u, 34.0), e = w(u + .37, 71.0); float b = n(u, vec2(230, 90)) * .5 + n(u, vec2(80, 240)) * .5, c = f(u, 6.0), t = 1.0 - smoothstep(.0, .75, a.x), s = 1.0 - smoothstep(.0, .7, e.x); return vec3(b * .35 + t * .4 + s * .2, .5, .36 + b * .14 + t * (.08 + a.z * .1) + s * .06 + (c - .5) * .3); }
  float r = abs(n(u + vec2(n(u, vec2(6, 10)) * .05, 0), vec2(14, 3)) - .5) * 2.0, g = n(u, vec2(60, 20)); return vec3(r * 1.8 + g * .5, .5, .34 + r * .26 + g * .1);
}
void main() {
  float e = 1.0 / ${SIZE}.0; vec3 c = make(vU); float x = make(vU + vec2(e, 0)).x - make(vU - vec2(e, 0)).x, y = make(vU + vec2(0, e)).x - make(vU - vec2(0, e)).x;
  gl_FragColor = vec4(clamp(-vec2(x, y) * 1.6 + .5, 0.0, 1.0), clamp(c.yz, 0.0, 1.0));
}`;

/** Shared by everything that uses the pictures. */
export const skin = { uSkin: { value: null as THREE.Texture | null }, uDetail: { value: 0 }, uFrost: { value: 1 }, uSoot: { value: 0 }, uWind: { value: new THREE.Vector3() }, uTime: { value: 0 },
  /** Ground level at the pad, in the picture's own axes. Colour of its dust. Around the engines: how wide the scorched spot is, how black, and how high the rocket's tail stands. */
  uHome: { value: new THREE.Vector3() }, uDust: { value: new THREE.Vector3(0.3, 0.24, 0.17) }, uScorch: { value: new THREE.Vector3() } };
/** Towards where the wind blows, degrees clockwise from north, and how hard, 0 to 1. */
export function blowing(to_deg: number, hard: number) { const a = to_deg * Math.PI / 180; skin.uWind.value.set(Math.sin(a) * hard, 0, -Math.cos(a) * hard); }

export function drawSkins(r: THREE.WebGLRenderer) {
  const t = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, KINDS, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  const m = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: draw, uniforms: { uKind: { value: 0 } }, depthTest: false, depthWrite: false });
  const full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), room = new THREE.Scene(), cam = new THREE.Camera(); full.frustumCulled = false; room.add(full);
  t.texture.mipmapsAutoUpdate = false;
  for (let k = 0; k < KINDS; k++) { m.uniforms.uKind!.value = k; t.texture.mipmapsAutoUpdate = k === KINDS - 1; r.setRenderTarget(t, k); r.render(room, cam); }
  r.setRenderTarget(null); m.dispose(); full.geometry.dispose();
  skin.uSkin.value = t.texture;
}

/** Kind, size of one picture in metres, strength of the bumps, and whether it is a rocket's skin with seams and rivets. */
type Look = [number, number, number, boolean?];
const looks: [RegExp, Look][] = [
  [/^(tank_white|stringer_white|painted_white|fiberglass_panel|suit_white)$/, [Coat.paint, 1.1, 0.35, true]],
  [/^(tank_black|tank_slate|stringer_slate|launcher_steel|tile_black|tank_red|box_black|dark_trim|box_grey)$/, [Coat.black, 0.9, 0.35, true]],
  [/^(foam_orange|foam_pale|launcher_grey|insulation|heat_shield|solid_propellant)$/, [Coat.concrete, 1.4, 1.1]],
  [/^(carbon_sandwich|nozzle_carbon|graphite)$/, [Coat.carbon, 0.25, 0.5]],
  [/^(ripstop|aramid|rubber|cloth)/, [Coat.cloth, 0.22, 0.6]],
  [/^(steel_painted|painted_orange|warning_red|sheet_metal|mobilelauncher_mat)$/, [Coat.steel, 2.6, 0.5]],
  [/^(aluminum|bare_metal|stainless|titanium|engine_metal|nickel|copper|nozzle_|base_shield|tank_inside|primer_green|end_cap|gold_foil|cabin_wall|radiator)/, [Coat.metal, 0.7, 0.35]],
  [/^concrete$/, [Coat.concrete, 4, 0.8]], [/^bark$/, [Coat.bark, 0.8, 1.2]], [/^rock$/, [Coat.soil, 1.6, 1]], [/^(foliage|scrub)$/, [Coat.grass, 1.3, 1.4]],
];

export interface Dress { look?: Look; /** A tank of liquid oxygen, white with frost. */ cold?: boolean; /** Near the engines, darkened by their smoke up to this height, m. */ hot_m?: number;
  /** Takes no dust or soot from the ground. */ clean?: boolean;
  /** Bends in the wind by this much, for each metre of its height squared. */ sway?: number; /** Follows the camera inside a square this wide, m. */ around_m?: number; /** How strong the light on its fine hairs is. */ fuzz?: number }
const dressed = new WeakSet<THREE.Material>();

/** Give a material its surface. Dark corners from corners.ts are applied here too. Points without a value stay as they are. */
export function dress(m: THREE.Material, d: Dress = {}) {
  if (dressed.has(m) || !(m instanceof THREE.MeshStandardMaterial)) return;
  dressed.add(m);
  const look = d.look ?? looks.find(([name]) => name.test(m.name))?.[1], own = { uCoat: { value: new THREE.Vector3(look?.[0] ?? 0, look?.[1] ?? 1, look?.[2] ?? 0) }, uHot: { value: d.hot_m ?? 0 }, uSway: { value: d.sway ?? 0 } };
  // Cloth is fuzzy of itself; leaves and grass say so.
  const fuzz = d.fuzz ?? (look?.[0] === Coat.cloth ? 0.9 : 0);
  const flags = [look && 'COAT', look?.[3] && 'SEAMS', look?.[0] === Coat.steel && 'RUST', d.cold && 'COLD', d.clean && 'CLEAN', d.hot_m && 'HOT', d.sway && 'SWAY', d.around_m && `AROUND ${d.around_m.toFixed(1)}`, fuzz && `FUZZ ${fuzz.toFixed(2)}`].filter(Boolean);
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, skin, own, air);
    const head = flags.map(f => `#define ${f}\n`).join('');
    s.vertexShader = head + s.vertexShader.replace('void main() {', 'attribute float aShut; varying float vShut; varying vec3 vOn, vOut;\nvoid main() { vShut = aShut; vOn = position * length(modelMatrix[1].xyz); vOut = normal;')
      .replace('#include <common>', '#include <common>\nvarying vec3 vAway;\n' + bend).replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef SWAY\n\ttransformed = bend_(transformed);\n#endif')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvAway = mat3(modelMatrix) * (\n#ifdef USE_INSTANCING\n\tinstanceMatrix *\n#endif\n\tvec4(transformed, 1.0)).xyz + modelMatrix[3].xyz - cameraPosition;');
    s.fragmentShader = head + s.fragmentShader.replace('void main() {', hazeGlsl + 'varying vec3 vAway;\n' + surface + '\nvoid main() {').replace('#include <opaque_fragment>', `
#ifdef FUZZ
	// What is fibrous catches light on its fine hairs where it is seen at a slant (after the sheen of Charlie).
	outgoingLight += (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * float(FUZZ) * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
#endif
#include <opaque_fragment>
	gl_FragColor.rgb = haze_(gl_FragColor.rgb, vAway);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef COAT
	if (uDetail > 0.0) coat_(diffuseColor.rgb, roughnessFactor, metalnessFactor, normal);
#endif`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
	float open_ = 1.0 - .85 * vShut; reflectedLight.indirectDiffuse *= open_;
	reflectedLight.indirectSpecular *= saturate(pow(saturate(dot(geometryNormal, geometryViewDir)) + open_, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + open_);
#ifdef SWAY
	// Leaves are not a polished sheet.
	reflectedLight.directSpecular *= .15; reflectedLight.indirectSpecular *= .15;
#endif`);
  };
  m.customProgramCacheKey = () => 'surface ' + flags.join();
  m.needsUpdate = true;
}

/** Works in the frame of one plant, whatever way it is turned and however large it is. */
const bend = /* glsl */`
#ifdef SWAY
uniform vec3 uWind; uniform float uTime, uSway;
vec3 bend_(vec3 p) {
  vec3 at = (modelMatrix * instanceMatrix[3]).xyz, move = vec3(0.0); vec3 size = vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
  vec2 spot = instanceMatrix[3].xz;
  #ifdef AROUND
  // The eye, from the start. Bunches it leaves behind come back in front of it.
  vec2 eye = (cameraPosition - modelMatrix[3].xyz).xz, shift = floor((eye - spot) / AROUND + .5) * AROUND; move.xz = shift; spot += shift;
  p *= smoothstep(.49 * AROUND, .30 * AROUND, length(spot - eye)) * smoothstep(1.0, 1.25, length(spot)) * step(length(spot), 1480.0);
  #endif
  float h = p.y * sqrt(size.y), gust = .55 + .45 * sin(uTime * .9 - dot(spot, uWind.xz) * .35 / max(length(uWind), .1)), flap = sin(uTime * (3.1 + 4.0 * length(uWind)) + spot.x * 3.7 + spot.y * 5.3 + p.x * 4.0);
  move += uWind * (uSway * h * h * (gust * 1.3 + .3 * flap));
  return p + (move * mat3(instanceMatrix)) / size;
}
#endif
`;

const surface = /* glsl */`
varying float vShut; varying vec3 vOn, vOut;
#ifdef COAT
uniform highp sampler2DArray uSkin; uniform vec3 uCoat; uniform float uDetail, uFrost, uSoot, uHot; uniform mat3 normalMatrix; uniform vec3 uHome, uDust, uScorch;
float dice_(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void coat_(inout vec3 color, inout float rough, inout float metal, inout vec3 normal) {
  vec3 p = vOn, o = normalize(vOut), a = abs(o), dx = dFdx(p), dy = dFdy(p); float k = 1.0 / uCoat.y, foot = max(length(dx), length(dy));
  // Laid on from three sides. Sides that hardly show are left out.
  vec3 w = a * a * a * a; w /= w.x + w.y + w.z; w = max(w - .06, 0.0); w /= w.x + w.y + w.z;
  vec3 bump = vec3(0.0); vec2 at = vec2(0.0); vec4 t;
  if (w.x > 0.0) { t = textureGrad(uSkin, vec3(p.zy * k, uCoat.x), dx.zy * k, dy.zy * k); bump += w.x * vec3(0.0, t.y - .5, t.x - .5); at += w.x * t.zw; }
  if (w.y > 0.0) { t = textureGrad(uSkin, vec3(p.xz * k, uCoat.x), dx.xz * k, dy.xz * k); bump += w.y * vec3(t.x - .5, 0.0, t.y - .5); at += w.y * t.zw; }
  if (w.z > 0.0) { t = textureGrad(uSkin, vec3(p.xy * k, uCoat.x), dx.xy * k, dy.xy * k); bump += w.z * vec3(t.xy - .5, 0.0); at += w.z * t.zw; }
  if (uDetail > 1.0) {
    // The same picture again, much larger, so that it never looks repeated.
    float j = k * .137; vec2 q = a.y > .7 ? p.xz : a.x > a.z ? p.zy : p.xy, qx = a.y > .7 ? dx.xz : a.x > a.z ? dx.zy : dx.xy, qy = a.y > .7 ? dy.xz : a.x > a.z ? dy.zy : dy.xy;
    at += (textureGrad(uSkin, vec3(q * j + .31, uCoat.x), qx * j, qy * j).zw - .5) * .7;
  }
  #ifdef RUST
  float rust = smoothstep(.66, .84, at.y); at.y = mix(at.y, .5, rust);
  color = mix(color, vec3(.16, .055, .02), rust * .8); rough = mix(rough, .95, rust); metal *= 1.0 - rust;
  #endif
  color *= clamp(at.y * 2.0, 0.0, 2.0); rough = clamp(rough + (at.x - .5) * .7, .06, 1.0);
  #ifdef SEAMS
  float r = length(p.xz);
  if (r > .6 && a.y < .8) {
    // Sheets of metal, each a little different, with rows of rivets along their edges.
    float high = clamp(r * .7, .9, 3.0), many = 4.0 * floor(6.2832 * r / (4.0 * high) + .5), turn = atan(p.z, p.x) / 6.2832 * many, row = p.y / high;
    vec2 cell = vec2(floor(turn), floor(row)), off = vec2(abs(fract(turn + .5) - .5) * 6.2832 * r / many, abs(fract(row + .5) - .5) * high);
    color *= 1.0 + (dice_(vec2(mod(cell.x + many, many), cell.y)) - .5) * .07; rough += (dice_(cell.yx + 3.0) - .5) * .08;
    vec2 line = (1.0 - smoothstep(vec2(.004), vec2(.004) + foot * 1.5, off)) * min(1.0, .016 / max(foot, .004));
    color *= 1.0 - .65 * max(line.x, line.y);
    float show = 1.0 - smoothstep(.008, .03, foot);
    if (show > 0.0) {
      vec2 s = vec2(turn * 6.2832 * r / many, p.y), c = abs(off.y - .035) < .02 ? vec2(fract(s.x / .09) * .09 - .045, off.y - .035) : vec2(off.x - .035, fract(s.y / .09) * .09 - .045);
      float d = length(c), dot_ = (1.0 - smoothstep(.009, .009 + foot, d)) * show; vec3 side = normalize(vec3(-o.z, 0.0, o.x));
      bump += dot_ * (side * c.x + vec3(0.0, c.y, 0.0)) * 34.0; color *= 1.0 - .2 * show * (1.0 - smoothstep(.0, .008, abs(d - .012)));
    }
  }
  #endif
  #ifdef COLD
  {
    float lod = log2(max(foot * 512.0 / 5.0, 1.0)), ice = textureLod(uSkin, vec3(p.x / 5.0 + p.z / 6.1, p.y / 11.0, 6.0), lod).w * .6 + textureLod(uSkin, vec3(p.z / 1.7 - p.x / 1.9, p.y / 2.6, 6.0), lod + 1.0).w * .4;
    ice = smoothstep(.60, .44, ice + .16 * (1.0 - uFrost)) * smoothstep(0.0, .25, uFrost);
    color = mix(color, vec3(.80, .85, .89), ice * .8); rough = mix(rough, .92, ice); metal *= 1.0 - ice; bump *= 1.0 - .6 * ice;
  }
  #endif
  #ifdef HOT
  if (uSoot > 0.0) {
    float lod = log2(max(foot * 512.0 / 3.0, 1.0)), streak = textureLod(uSkin, vec3(p.x / 3.0 + p.z / 3.7, p.y / 16.0, 6.0), lod).w;
    float black = uSoot * smoothstep(uHot, 0.0, p.y + (streak - .5) * uHot * 1.6); color *= 1.0 - .82 * black; rough = mix(rough, .95, black); metal *= 1.0 - .7 * black;
  }
  #endif
  #ifndef CLEAN
  // The ground creeps up on what stands on it: dust blown against its foot and dirt lying on flat places.
  vec3 home = vAway + cameraPosition - uHome;
  if (home.y > -.5 && home.y < max(uScorch.z + 1.8, 1.4) && dot(home, home) < 1e6) {
    vec2 q = home.xz; float far = length(vAway) * .0016; vec4 dirt = textureLod(uSkin, vec3(q / 9.0 + home.y * .07, 6.0), log2(max(far * 57.0, 1.0)));
    float patchy = (dirt.w - .5) * 1.6 + (dirt.z - .5) * .8, dust = o.y > .7 ? smoothstep(.35, .9, .42 + patchy) * (1.0 - smoothstep(.4, 1.4, home.y)) * .7 : (1.0 - smoothstep(.0, 1.0, home.y / .9 - patchy * .8 + .1)) * .75;
    color = mix(color, uDust, dust); rough = mix(rough, .95, dust); metal *= 1.0 - dust; bump *= 1.0 - .4 * dust;
    // Burnt by the engines, longer where a trench leads the flames away.
    if (uScorch.y > 0.0 && home.y < uScorch.z + 1.8 && o.y > .4) {
      q.y *= home.y < uScorch.z - 1.2 ? .4 : 1.0; float black = uScorch.y * (1.0 - smoothstep(.8, 1.6, length(q) / uScorch.x + patchy * .45));
      color = mix(color, vec3(.012), black); rough = mix(rough, .97, black); metal *= 1.0 - .8 * black;
    }
  }
  #endif
  normal = normalize(normal + normalize(normalMatrix[1]) * bump.y * uCoat.z * 2.0 + (normalize(normalMatrix[0]) * bump.x + normalize(normalMatrix[2]) * bump.z) * uCoat.z * 2.0);
}
#endif
`;
