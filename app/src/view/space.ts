// What shows in the sky once the air gets thin: the real stars, planets and the Moon where they stood on the
// day of the flight, and satellites on their real orbits. The graphics card works out where each one is.
import * as THREE from 'three';
import type { SkyBody, V3 } from '../contract.ts';
import { assetUrl } from '../kit.ts';
import { SUN } from './light.ts';
import { add, cross, len, scale, unit } from './math.ts';
import { loadMeasured, moonGlsl, moonMaps } from './moonmaps.ts';
import { Planets } from './planets.ts';
import { GAIN, Regolith, SIZE, TURNS } from './regolith.ts';
import { EARTH_R, type Sky } from './sky.ts';

/** Equator and spring point to the middle and the pole of the Milky Way, IAU 1958 for J2000. Rows. */
const GALAXY = [-0.054876, -0.873437, -0.483835, 0.494109, -0.444830, 0.746982, -0.867666, -0.198076, 0.455984] as const;

/**
 * Satellites: height, tilt, planes, how many in each. The heights and tilts are real, and so is the pattern of
 * one of the large nets of satellites. Where each one is along its orbit is not.
 */
const ORBITS: [number, number, number, number, number][] = [
  // km, degrees, planes, in each plane, magnitude at 1,000 km
  [418, 51.6, 1, 1, 0], [385, 41.5, 1, 1, 0.5], [550, 53, 72, 22, 5], [20180, 55, 6, 4, 4], [35786, 0, 1, 90, 3.5],
];

/** Shared by everything here. Hides what the Earth covers, and fades in the bright sky. */
const common = /* glsl */`
uniform mat3 uSky_;              // sky axes to pad axes
uniform vec3 uUp, uSun; uniform float uH, uTime, uEye, uDots;
uniform sampler2D uPicture;
const float R = ${EARTH_R}.0;
vec4 shoot(vec3 d) { vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0); p.z = p.w * .999999; return p; }
// 0 where the Earth is in front.
float open_(vec3 d) { float b = dot(d, uUp) * (1.0 + uH / R), c = uH / R * (2.0 + uH / R); return b < 0.0 && b * b > c ? 0.0 : 1.0; }
float dark(vec4 p) { if (p.w <= 0.0) return 0.0; vec3 s = textureLod(uPicture, p.xy / p.w * .5 + .5, 0.0).rgb * uEye; return 1.0 - smoothstep(.01, .14, dot(s, vec3(.3, .5, .2))); }
float flux(float mag) { return pow(10.0, -.4 * mag); }
`;
const dotFragment = /* glsl */`
varying vec3 vC; varying float vWide;
void main() { vec2 q = (gl_PointCoord - .5) * vWide; float r = length(q); gl_FragColor = vec4(vC * (exp(-r * r * 2.0) + .03 / (1.0 + r * r) * step(4.0, vWide)) * smoothstep(.5 * vWide, .3 * vWide, r), 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
/** Size and light of a dot. Brighter ones grow a little, as they do in an eye or a camera. */
const dot_ = /* glsl */`
// In glare the eye is shut far down and only the brightest show; in the dark it opens and the faint ones come out.
void show(float light) { float open = smoothstep(.22, 1.0, uEye), l = light * mix(2.2, 4.5, open); vWide = clamp(2.3 + 1.7 * pow(l, .36), 2.3, 13.0); gl_PointSize = vWide * uDots; vC *= min(pow(l, .92), 5.0) * mix(.9, 1.3, open) / uEye; }
`;

const MOON_R = 1_737_400, SUN_R = 6.957e8;
const moonVertex = /* glsl */`
uniform vec3 uMoon; uniform float uMoonH; varying vec3 vD;
void main() {
  float wide = 1.0 / max(sqrt(uMoonH * (2.0 + uMoonH)), 1e-4);
  if (wide < .5) {
    vec3 x = normalize(cross(uMoon, abs(uMoon.y) < .9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), y = cross(uMoon, x);
    vD = uMoon + (x * position.x + y * position.y) * wide * 1.01; gl_Position = shoot(vD);
  } else {
    // So close that it may fill the picture.
    vD = transpose(mat3(viewMatrix)) * vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.0); gl_Position = vec4(position.xy, .999999, 1.0);
  }
}`;
/**
 * Moon dust throws light back the way it came. Its brightness follows the measured curve for the whole Moon (Allen,
 * magnitude 0.026 a + 4e-9 a^4 for a degrees between Sun and eye) and an albedo of 0.12, spread over the ground by
 * the Lommel-Seeliger law. Colour and heights are the measured maps; craters under a few kilometres are made up.
 */
const moonFragment = /* glsl */`
uniform vec3 uMoon, uMoonX, uMoonY, uMoonZ; uniform float uMoonH; varying vec3 vD;
${moonGlsl}
uniform sampler2D uCraters; uniform mat3 uTurn[3];
/** Slope of the ground, and in w how fresh its dust is, from one size of the crater map: the same, in the same
 *  places, as on the ground close by. */
vec4 craters_(mat3 T, vec3 body, float size, float gain) {
  vec3 q = T * body * (${MOON_R}.0 / size), a = T * dFdx(body) * (${MOON_R}.0 / size), b = T * dFdy(body) * (${MOON_R}.0 / size), w = abs(T * body);
  w *= w; w *= w; w *= w; w /= w.x + w.y + w.z;
  vec4 x = textureGrad(uCraters, q.yz, a.yz, b.yz), y = textureGrad(uCraters, q.zx, a.zx, b.zx), z = textureGrad(uCraters, q.xy, a.xy, b.xy);
  return vec4((w.x * vec3(0.0, x.g, x.b) + w.y * vec3(y.b, 0.0, y.g) + w.z * vec3(z.g, z.b, 0.0)) * T * gain, w.x * x.a + w.y * y.a + w.z * z.a);
}
void main() {
  vec3 d = normalize(vD); float b = -dot(d, uMoon) * (1.0 + uMoonH);
  // Soft over one pixel at the rim.
  float miss = length(d - uMoon * dot(d, uMoon)) * (1.0 + uMoonH), edge = max(fwidth(miss), 1e-6), cover = smoothstep(1.0 + edge * .5, 1.0 - edge * .5, miss);
  if (cover <= 0.0 || b > 0.0) discard;
  float t = -b - sqrt(max(1.0 - miss * miss, 0.0)); vec3 n = normalize(d * t - uMoon * (1.0 + uMoonH)), body = vec3(dot(n, uMoonX), dot(n, uMoonY), dot(n, uMoonZ));
  float fine = max(length(fwidth(d)) * t / max(-dot(n, d), .08), 1e-7), tone = shade_(body, fine * ${MOON_R}.0);
  vec4 slope = vec4(0.0);
  { float seen = 1.0 - smoothstep(.035, .12, fine * ${MOON_R}.0 / ${SIZE[0]}.0); if (seen > 0.0) slope += craters_(uTurn[0], body, ${SIZE[0]}.0, ${GAIN[0]}) * seen * vec4(vec3(1.0), .35); }
  { float seen = 1.0 - smoothstep(.035, .12, fine * ${MOON_R}.0 / ${SIZE[1]}.0); if (seen > 0.0) slope += craters_(uTurn[1], body, ${SIZE[1]}.0, ${GAIN[1]}) * seen * vec4(vec3(1.0), .35); }
  { float seen = 1.0 - smoothstep(.035, .12, fine * ${MOON_R}.0 / ${SIZE[2]}.0); if (seen > 0.0) slope += craters_(uTurn[2], body, ${SIZE[2]}.0, ${GAIN[2]}) * seen * vec4(vec3(1.0), .55); }
  tone *= clamp(1.0 + slope.w * .55, .7, 1.8);
  vec3 lean = -slope.xyz - rise_(body, measured_(body, fine * ${MOON_R}.0));
  vec3 tilt = uMoonX * lean.x + uMoonY * lean.y + uMoonZ * lean.z, m = normalize(n + tilt - n * dot(tilt, n));
  float mu0 = max(dot(m, uSun), 0.0) * smoothstep(-.02, .03, dot(n, uSun)), mu = max(-dot(m, d), .02);
  float a = degrees(acos(clamp(-dot(d, uSun), -1.0, 1.0))), h = radians(a) * .5, whole = a < .5 ? 1.0 : max(1.0 - sin(h) * tan(h) * log(1.0 / tan(h * .5)), .004);
  float curve = pow(10.0, -.4 * (.026 * a + 4e-9 * a * a * a * a)) / whole;
  float back = 2.0 * .12 * mu0 / (mu0 + mu) * min(curve, 1.0) * tone;
  // Earthshine: the Earth stands full over the dark side when the Moon is new. About 1/10,000 of the Sun.
  back += .12 * tone * 1e-4 * max(body.z, 0.0) * .5 * (1.0 + dot(uMoonZ, -uSun));
  gl_FragColor = vec4(vec3(1.0, .96, .90) * back * ${(SUN / Math.PI).toFixed(3)} * cover, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
  float clear = open_(d); gl_FragColor.rgb *= clear; gl_FragColor.a = cover * clear * smoothstep(3e4, 9e4, uH);
}`;

export class Space {
  readonly group = new THREE.Group();
  private u;
  private asked = false;
  /** Direction in sky axes and distance, m, when nothing better is known. */
  private moonAt = new THREE.Vector3(1, 0, 0);
  private far = 3.8e8;
  private sky: Sky;
  private near: Regolith; private round: THREE.Mesh | null = null;
  private planets: Planets | null = null;
  /** The dots of the stars, with the five planets of one day at their end, and how many are stars. */
  private stars: THREE.Points | null = null; private starCount = 0;
  constructor(sky: Sky) {
    this.sky = sky; const s = sky.u; this.near = new Regolith(s.uSun);
    this.u = { uSky_: { value: new THREE.Matrix3() }, uUp: s.uUp, uSun: s.uSun, uH: s.uH, uTime: s.uTime, uEye: s.uEye, uDots: { value: 1 }, uPicture: { value: sky.picture }, uMoon: { value: new THREE.Vector3(0, 1, 0) }, uMoonH: { value: 200 }, uMoonX: { value: new THREE.Vector3(1, 0, 0) }, uMoonY: { value: new THREE.Vector3(0, 1, 0) }, uMoonZ: { value: new THREE.Vector3(0, 0, 1) }, uColour: { value: null as THREE.Texture | null }, uHigh: { value: null as THREE.Texture | null }, uBright: { value: null as THREE.Texture | null }, uCraters: { value: null as THREE.Texture | null }, uTurn: { value: TURNS.slice(0, 3) } };
    this.group.add(this.near.group); this.group.visible = false;
  }
  /** Loaded when a rocket first gets high enough. */
  private async load(redraw: () => void) {
    const get = (p: string) => fetch(assetUrl('sky/' + p)), [bodies, moonMap] = await Promise.all([get('bodies.json').then(r => r.json()), loadMeasured()]);
    const raw = atob(bodies.stars), n = new Uint16Array(Uint8Array.from(raw, c => c.charCodeAt(0)).buffer), all: [number, number, number, number][] = [];
    for (let i = 0; i < n.length; i += 4) all.push([n[i]! / 65535 * 360, n[i + 1]! / 65535 * 180 - 90, n[i + 2]! / 1000 - 2, n[i + 3]! / 1000 - 1]);
    this.starCount = all.length;
    for (const p of bodies.planets) all.push([p.ra_deg, p.dec_deg, p.mag, p.colour]);
    const at = (ra: number, dec: number) => { const a = ra * Math.PI / 180, d = dec * Math.PI / 180; return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]; };
    this.dots('position', all.flatMap(([ra, dec]) => at(ra, dec)), 'aLook', all.flatMap(([, , mag, bv]) => [mag, bv]), 2, /* glsl */`
attribute vec2 aLook;
void main() {
  vec3 d = normalize(uSky_ * position); gl_Position = shoot(d);
  // Colour of a glowing body by its B-V: Ballesteros' formula for the temperature, then roughly its red and blue.
  float bv = aLook.y, T = 4600.0 * (1.0 / (.92 * bv + 1.7) + 1.0 / (.92 * bv + .62)), k = clamp((T - 3000.0) / 9000.0, 0.0, 1.0);
  vC = mix(vec3(1.0, .50, .22), vec3(1.0, .96, .90), smoothstep(0.0, .33, k)); vC = mix(vC, vec3(.52, .68, 1.0), smoothstep(.33, .85, k));
  show(flux(aLook.x) * 7.0); vC *= open_(d) * dark(gl_Position);
}`);
    this.planets = new Planets(this.dotMaterial(/* glsl */`
attribute vec4 aLook;
void main() {
  vec3 d = normalize(position); gl_Position = shoot(d);
  vC = aLook.yzw; show(flux(aLook.x) * 7.0); vC *= open_(d) * dark(gl_Position);
}`));
    this.group.add(this.planets.group);
    const sats: number[] = [], look: number[] = [];
    ORBITS.forEach(([km, tilt, planes, each, mag], k) => {
      for (let i = 0; i < planes; i++) for (let j = 0; j < each; j++) { const r = EARTH_R + km * 1000; sats.push(r, tilt * Math.PI / 180, (i / planes + k * 0.13) * Math.PI * 2); look.push((j / each + i * 0.37 + k * 0.21) * Math.PI * 2, Math.sqrt(3.986004418e14 / r ** 3), mag); }
    });
    this.dots('position', sats, 'aRun', look, 3, /* glsl */`
attribute vec3 aRun;
void main() {
  float a = aRun.x + mod(aRun.y * uTime, 6.2831853), ci = cos(position.y), si = sin(position.y), co = cos(position.z), so = sin(position.z);
  vec3 p = position.x * (uSky_ * vec3(co * cos(a) - so * ci * sin(a), so * cos(a) + co * ci * sin(a), si * sin(a)));
  vec3 way = p - uUp * (R + uH); float far = length(way), along = dot(p, uSun); vec3 d = way / far; gl_Position = shoot(d);
  // Only in sunlight, and in front of the Earth or beside it.
  float lit = along > 0.0 ? 1.0 : smoothstep(R, R + 60000.0, length(p - uSun * along));
  float b = dot(d, uUp) * (1.0 + uH / R), c = uH / R * (2.0 + uH / R), hides = b < 0.0 && b * b > c ? step((-b - sqrt(b * b - c)) * R, far) : 0.0;
  vC = vec3(1.0, .97, .90); show(flux(aRun.z) * 2.5 * pow(1.0e6 / far, 2.0) * (.35 + .65 * max(-dot(d, uSun) * -.5 + .5, 0.0))); vC *= lit * (1.0 - hides) * dark(gl_Position);
}`);
    // Until a flight says where the Moon is, take its place from the day of the flight.
    this.moonAt.fromArray(at(bodies.moon.ra_deg, bodies.moon.dec_deg)); this.far = MOON_R / Math.tan(bodies.moon.width_deg * Math.PI / 360); this.u.uColour.value = moonMap.colour; this.u.uHigh.value = moonMap.high; this.u.uBright.value = moonMap.bright; this.u.uCraters.value = moonMaps()[0].texture;
    const moon = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      // It adds its light to that of the air in front, and hides the stars behind.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: common + moonVertex, fragmentShader: common.replace(/vec4 shoot.*\n/, '') + moonFragment }));
    moon.frustumCulled = false; moon.renderOrder = -98; this.group.add(moon); this.round = moon; redraw();
  }
  private dots(a: string, A: number[], b: string, B: number[], size: number, vertex: string) {
    const g = new THREE.BufferGeometry(); g.setAttribute(a, new THREE.Float32BufferAttribute(A, 3)); g.setAttribute(b, new THREE.Float32BufferAttribute(B, size));
    const p = new THREE.Points(g, this.dotMaterial(vertex));
    p.frustumCulled = false; p.renderOrder = -99; this.group.add(p); this.stars ??= p;
  }
  private dotMaterial(vertex: string) {
    return new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: common + 'varying vec3 vC; varying float vWide;' + dot_ + vertex, fragmentShader: dotFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  }
  /** Where the Sun is seen and how large. Looked at through a long lens it is dimmed, as through a filter. */
  private shine(sky: SkyBody[] | null, sun: V3, camera: THREE.PerspectiveCamera, tall: number, gazing: boolean) {
    const s = sky?.find(b => b.name === 'Sun'), u = this.sky.u, far = s ? len(s.to_m) : 1.496e11;
    u.uSunAt.value.copy(s ? s.to_m : sun).normalize();
    const fov = camera.fov * Math.PI / 180;
    u.uSunDisc.value.set(Math.min(SUN_R / far, 1), gazing ? 1.35 / Math.max(u.uEye.value, 0.05) : 300, Math.max(1, 0.78 / fov), fov / tall * 0.7);
  }
  /** Once a frame. `north` is the Earth's axis seen from the pad, `moon` the way from the camera to the Moon if the flight knows it. */
  update(north: V3, sun: V3, up: V3, height: number, moon: V3 | null, exposure: number, ratio: number, redraw: () => void, craft: V3 | null, sky: SkyBody[] | null, camera: THREE.PerspectiveCamera, tall: number, gazing: string | null) {
    this.sky.u.uEye.value = exposure; this.u.uDots.value = ratio;
    const east = cross(north, sun), m = this.u.uSky_.value;
    // On the day of the equinox the Sun marks the spring point, from which all places in the sky are counted.
    m.set(sun.x, east.x, north.x, sun.y, east.y, north.y, sun.z, east.z, north.z);
    this.sky.u.uGal.value.set(...GALAXY).multiply(m.clone().transpose());
    this.shine(sky, this.sky.u.uSun.value, camera, tall, gazing === 'Sun');
    this.planets?.update(sky, camera, tall, SUN / Math.PI);
    // The planets of one day give way to the ones the flight knows.
    this.stars?.geometry.setDrawRange(0, sky ? this.starCount : Infinity);
    const to = moon ?? this.toMoon(), d = len(to), u = this.u;
    u.uMoon.value.set(to.x / d, to.y / d, to.z / d); 
    // It always turns the same side to the Earth. Its north is that of the Earth's path round the Sun, to within a degree and a half.
    const z = unit(scale(add(to, up, EARTH_R + height), -1)), pole = new THREE.Vector3(0, -.3978, .9175).applyMatrix3(m), x = unit(cross(pole, z)), y = cross(z, x);
    u.uMoonX.value.copy(x); u.uMoonY.value.copy(y); u.uMoonZ.value.copy(z);
    this.near.update(to, x, y, z, this.group.parent, craft);
    // While the ground close by is drawn, the round Moon behind it lies lower, so that none of it shows through.
    if (this.round) this.round.visible = !this.near.covers;
    const round = MOON_R - this.near.sink; u.uMoonH.value = Math.max(d - round, 1) / round;
    if (height > 4000 && !this.asked) { this.asked = true; this.load(redraw).catch(() => { this.asked = false; }); }
    this.group.visible = height > 9000;
  }
  /** How far the Moon's ground stands over its smooth ball, m, in this direction from its middle. */
  ground(from: V3): number { return this.near.height(from); }
  /** The Moon from the Earth on the day of the flight, pad axes, m. */
  toMoon(): V3 { const p = this.moonAt.clone().applyMatrix3(this.u.uSky_.value).multiplyScalar(this.far); return { x: p.x, y: p.y, z: p.z }; }
}
