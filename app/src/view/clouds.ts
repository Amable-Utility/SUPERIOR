// Clouds with depth, and mist over the ground. Their shape comes from one small block of noise, drawn once by the
// graphics card, so that a look into a cloud costs one or two reads instead of a long calculation.
import * as THREE from 'three';

const SIZE = 64;
/** Between these heights above the ground, m. */
export const CLOUDS = [1700, 3300] as const;
export const puffs = {
  uPuff: { value: null as THREE.Data3DTexture | THREE.Texture | null },
  /** 0: the old flat sheet. 1: with depth. */
  uVol: { value: 0 },
  /** How far the wind has moved them, m. */
  uDrift: { value: new THREE.Vector2() },
  /** How thick the mist is on the ground, 1/m. */
  uMist: { value: 0 },
  /** Sea haze lying over a coast, 1/m. */
  uMurk: { value: 0 },
  /** The camera, from the ground at the pad. */
  uAirAt: { value: new THREE.Vector3() }, uAirBlue: { value: new THREE.Vector3() },
};

/** Lumps like cauliflower in red, finer ones in green, slow waves in blue. All repeat without a seam. */
export function drawPuffs(r: THREE.WebGLRenderer) {
  if (puffs.uPuff.value) return;
  const t = new THREE.WebGL3DRenderTarget(SIZE, SIZE, SIZE, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  t.texture.wrapR = THREE.RepeatWrapping;
  const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { uZ: { value: 0 } }, vertexShader: 'varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: /* glsl */`
varying vec2 vU; uniform float uZ;
vec3 dice(vec3 p, float n) { p = mod(p, n); p = fract(p * vec3(.1031, .1030, .0973) + .07); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float cells(vec3 p, float n) { p *= n; vec3 i = floor(p), f = p - i; float d = 9.0; for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) { vec3 o = vec3(x, y, z), q = o + dice(i + o, n) - f; d = min(d, dot(q, q)); } return 1.0 - min(sqrt(d), 1.0); }
float waves(vec3 p, float n) { p *= n; vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); float s = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2), w = mix(1.0 - f, f, o); s += w.x * w.y * w.z * dice(i + o, n).x; } return s; }
void main() {
  vec3 p = vec3(vU, uZ);
  float wave = waves(p, 4.0) * .55 + waves(p + .3, 8.0) * .3 + waves(p + .6, 16.0) * .15, lump = cells(p, 4.0) * .6 + cells(p + .2, 9.0) * .27 + cells(p, 18.0) * .13;
  gl_FragColor = vec4(clamp(wave * .5 + lump * .62, 0.0, 1.0), cells(p + .4, 6.0) * .55 + cells(p, 13.0) * .3 + cells(p + .1, 24.0) * .15, wave, 1.0);
}` });
  const full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), room = new THREE.Scene(), cam = new THREE.Camera(); full.frustumCulled = false; room.add(full);
  for (let k = 0; k < SIZE; k++) { m.uniforms.uZ!.value = (k + 0.5) / SIZE; r.setRenderTarget(t, k); r.render(room, cam); }
  r.setRenderTarget(null); m.dispose(); full.geometry.dispose(); puffs.uPuff.value = t.texture;
}

export const cloudGlsl = /* glsl */`
uniform highp sampler3D uPuff; uniform float uVol, uMist, uMurk; uniform vec2 uDrift; uniform vec3 uAirAt, uAirBlue;
const float LOW_ = ${CLOUDS[0]}.0, HIGH_ = ${CLOUDS[1]}.0, THICK_ = .022;
/** How thick the cloud is here, 0 to 1. p: metres from the pad, y above the ground. */
float cloud_(vec3 p, bool fine) {
  float h = (p.y - LOW_) / (HIGH_ - LOW_); if (h <= 0.0 || h >= 1.0) return 0.0;
  p.xz -= uDrift; p.x += p.y * .25;
  float cover = textureLod(uPuff, vec3(p.xz / 41000.0, .3), 0.0).b, shape = textureLod(uPuff, p / vec3(6900.0, 5200.0, 6900.0), 0.0).r;
  // Flat below, round on top. Where little water is about, only small ones grow.
  float d = shape - mix(.78, .43, smoothstep(.34, .66, cover)) - .30 * h * h - .25 * (1.0 - smoothstep(0.0, .10, h));
  if (d <= 0.0) return 0.0;
  if (fine) d -= textureLod(uPuff, p / 1150.0, 0.0).g * .17 * (1.0 - smoothstep(.0, .25, d));
  return clamp(d * 7.0, 0.0, 1.0);
}
/** The share of sunlight that gets through the clouds to a place below them. */
float gaps_(vec3 p, vec3 sun) {
  float k = max(sun.y, .08); return 1.0 - .55 * cloud_(p + sun * (LOW_ + 260.0 - p.y) / k, false) - .4 * cloud_(p + sun * (LOW_ + 700.0 - p.y) / k, false);
}
/** Mist and the inside of clouds, on the way to something. */
vec3 veil_(vec3 col, vec3 way, vec3 sun, vec3 glow) {
  float t = length(way), dy = way.y, a = max(uAirAt.y, 0.0), b = max(a + dy, 0.0), cs = dot(way, sun) / t, thick = 0.0;
  if (uMist > 0.0 && min(a, b) < 160.0) {
    const float H = 14.0; float much = uMist * (abs(b - a) < .5 ? exp(-a / H) * t : H * (exp(-a / H) - exp(-b / H)) / (b - a) * t);
    if (much > .002 && uMist < .0004) thick += much; else if (much > .002) { vec3 q = uAirAt + way * min(1.0, 160.0 / t); q.xz -= uDrift; thick += much * (.35 + 1.3 * textureLod(uPuff, q / vec3(420.0, 160.0, 420.0), 0.0).b); }
  }
  if (uVol > .5 && a > LOW_ - 400.0 && a < HIGH_ + 400.0) thick += THICK_ * .5 * min(t, 900.0) * (cloud_(uAirAt + way * min(.2, 60.0 / t), false) + cloud_(uAirAt + way * min(.7, 300.0 / t), false));
  if (thick > 0.0) { float T = exp(-thick); col = col * T + (1.0 - T) * (glow * (.03 + .045 / pow(1.36 - 1.2 * cs, 1.5)) + uAirBlue * .30); }
  // Haze off the sea: nothing close by, then every row of hills paler and bluer than the one before.
  if (uMurk > 0.0) {
    const float H = 420.0; float T = exp(-uMurk * max(min(t, 30000.0) - 500.0, 0.0) * (abs(b - a) < 1.0 ? exp(-a / H) : H * (exp(-a / H) - exp(-b / H)) / (b - a)));
    col = col * T + (1.0 - T) * (glow * (.02 + .028 / pow(1.36 - 1.2 * cs, 1.5)) + uAirBlue * vec3(.36, .46, .62));
  }
  return col;
}
`;
