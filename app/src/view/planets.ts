// The planets as the flight knows them: each at its true direction, size and brightness. Far off it is a point of
// light like a bright star; once a lens or nearness makes it more than a point wide, a globe grows out of the point,
// drawn by the graphics card with its phase, its turn and, for Saturn, its rings. All surfaces are made up.
import * as THREE from 'three';
import type { SkyBody } from '../contract.ts';

const AU = 1.495978707e11;
/** Brightness at 1 AU from Sun and eye, and colour, in the order of `KINDS`. */
const KINDS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
const V10 = [-0.4, -4.4, -1.5, -9.4, -8.9, -7.2, -6.9];
const TINT: [number, number, number][] = [[0.86, 0.82, 0.78], [1, 0.95, 0.8], [1, 0.62, 0.42], [1, 0.9, 0.76], [1, 0.85, 0.6], [0.66, 0.92, 1], [0.5, 0.66, 1]];
/** Outer edge of Saturn's rings, in its radii. */
const RINGS = 2.28;

const globeVertex = /* glsl */`
uniform vec3 uC, uR, uT; uniform float uFar, uWide; varying vec3 vO;
void main() {
  // Built in the camera's own axes, so that even a very long lens holds it still.
  vO = (uR * position.x + uT * position.y) * uWide; vec3 at = uC * uFar + vO;
  gl_Position = projectionMatrix * vec4(at / uFar, 1.0); gl_Position.z = gl_Position.w * .999999;
}`;
const globeFragment = /* glsl */`
uniform vec3 uC, uX, uP, uZ, uS; uniform float uFar, uFlat, uFade, uBright; uniform int uKind; varying vec3 vO;
float h_(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n_(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h_(i), h_(i + vec3(1, 0, 0)), f.x), mix(h_(i + vec3(0, 1, 0)), h_(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h_(i + vec3(0, 0, 1)), h_(i + vec3(1, 0, 1)), f.x), mix(h_(i + vec3(0, 1, 1)), h_(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float fbm_(vec3 p) { float s = 0.0, a = .5; for (int i = 0; i < 5; i++) { s += a * n_(p); p = p * 2.03 + 11.7; a *= .5; } return s / .97; }
/** An oval storm round a point of the globe, long along the belts. */
float oval_(vec3 q, float lat, float lon, float wide, float tall) {
  float l = atan(q.z, q.x) - lon; l -= 6.2831853 * floor(l / 6.2831853 + .5);
  return 1.0 - smoothstep(.6, 1.0, length(vec2(l * cos(lat) / wide, (asin(q.y) - lat) / tall)));
}
/** Colour of the ground or cloud tops at a point of the unit globe. */
vec3 surface_(vec3 q) {
  float lat = asin(clamp(q.y, -1.0, 1.0)), w = fbm_(q * 4.0);
  if (uKind == 0) {
    float c = .0;
    for (int i = 0; i < 3; i++) { float s = 5.0 * pow(2.7, float(i)); float v = n_(q * s + float(i) * 7.0); c += smoothstep(.66, .7, v) * .14 - smoothstep(.72, .86, v) * .3; }
    return vec3(.16, .145, .132) * (.7 + .6 * fbm_(q * 9.0) + c + .6 * pow(n_(q * 23.0), 8.0));
  }
  if (uKind == 1) return vec3(.82, .70, .47) * (.88 + .2 * fbm_(vec3(q.x * 2.0, q.y * 7.0 + w * 2.0, q.z * 2.0)));
  if (uKind == 2) {
    float dark = smoothstep(.47, .62, fbm_(q * 2.3 + w)) * smoothstep(1.0, .5, abs(lat + .1));
    vec3 col = mix(vec3(.43, .24, .13), vec3(.19, .12, .09), dark) * (.82 + .36 * fbm_(q * 14.0));
    return mix(col, vec3(.85, .83, .80), smoothstep(1.19, 1.24, abs(lat) + .12 * (fbm_(q * 8.0) - .5)));
  }
  if (uKind == 3 || uKind == 4) {
    // Belts of uneven width, their edges torn by eddies.
    float y = q.y + .075 * (fbm_(q * vec3(5.0, 16.0, 5.0)) - .5) + .032 * (fbm_(q * vec3(19.0, 52.0, 19.0) + 3.0) - .5);
    float band = .55 * n_(vec3(y * 8.5, 1.7, .3)) + .3 * n_(vec3(y * 21.0, 4.1, 2.2)) + .15 * n_(vec3(y * 55.0 + 2.0 * w, 2.4, 7.0));
    vec3 col = mix(vec3(.46, .31, .20), vec3(.72, .63, .49), smoothstep(.34, .62, band + .2 * (fbm_(vec3(q.x * 7.0, y * 34.0, q.z * 7.0)) - .5)));
    col = mix(col, vec3(.75, .69, .57), exp(-pow(y / .11, 2.0)) * .65);
    col = mix(col, vec3(.34, .31, .29), smoothstep(.68, .92, abs(y)));
    if (uKind == 4) return mix(vec3(.66, .52, .29), col, .28) * (1.0 - .25 * smoothstep(.8, .95, abs(y)));
    float red = oval_(q, -.38, 1.0, .22, .12), white = oval_(q, -.58, 2.6, .07, .045) + oval_(q, -.58, -1.4, .06, .04) + oval_(q, .3, -2.4, .05, .035);
    col = mix(col, vec3(.78, .72, .62), oval_(q, -.38, 1.0, .31, .17) * (1.0 - red));
    col = mix(col, vec3(.55, .17, .08) * (.85 + .3 * fbm_(q * 30.0)), red);
    return mix(col, vec3(.82, .80, .76), white);
  }
  if (uKind == 5) return vec3(.24, .52, .60) * (.96 + .05 * sin(q.y * 9.0) + .05 * smoothstep(.5, 1.0, q.y));
  vec3 col = vec3(.10, .24, .62) * (.88 + .16 * sin(q.y * 11.0 + w) + .2 * w);
  col = mix(col, vec3(.04, .09, .30), oval_(q, -.35, .5, .2, .11));
  return mix(col, vec3(.75, .8, .9), smoothstep(.62, .75, fbm_(q * vec3(3.0, 16.0, 3.0))) * exp(-pow((q.y + .55) / .08, 2.0)));
}
/** How thick Saturn's rings are at this many radii: the faint inner one, the bright one, the gap, the outer one. */
float ring_(float r, float wide) {
  if (r < 1.23 || r > ${RINGS}) return 0.0;
  float a = r < 1.52 ? .14 : r < 1.95 ? mix(.6, .95, smoothstep(1.52, 1.75, r)) : r < 2.03 ? .05 : .7;
  if (abs(r - 2.21) < .006) a = .08;
  return a * mix(1.0, .72 + .56 * n_(vec3(r * 90.0, 1.0, 2.0)), clamp(1.0 - wide * 60.0, 0.0, 1.0));
}
void main() {
  vec3 d = normalize(uC * uFar + vO);
  // In the globe's own axes, y its pole, squashed to a ball.
  vec3 o = vec3(dot(vO, uX), dot(vO, uP), dot(vO, uZ)), u = vec3(dot(d, uX), dot(d, uP), dot(d, uZ)), s = vec3(dot(uS, uX), dot(uS, uP), dot(uS, uZ));
  vec3 qo = o * vec3(1.0, uFlat, 1.0), qu = u * vec3(1.0, uFlat, 1.0), qs = normalize(s * vec3(1.0, uFlat, 1.0));
  float A = dot(qu, qu), B = dot(qo, qu), miss = sqrt(max(dot(qo, qo) - B * B / A, 0.0)), px = max(fwidth(miss), 1e-5);
  float cover = smoothstep(1.0 + px * .5, 1.0 - px * .5, miss), t = (-B - sqrt(A * max(1.0 - miss * miss, 0.0))) / A;
  vec3 col = vec3(0.0);
  if (cover > 0.0) {
    vec3 q = qo + qu * t, n = normalize(q * vec3(1.0, uFlat, 1.0)); q = normalize(q);
    float mu0 = max(dot(n, s), 0.0), mu = max(-dot(n, u), .02);
    float light = uKind == 0 ? 2.0 * mu0 / (mu0 + mu) : mu0 * (.55 + .45 * pow(mu, .5));
    if (uKind == 1 || uKind == 2) light += .06 * smoothstep(-.2, .1, dot(n, s)) * (1.0 - mu);
    if (uKind == 4 && abs(s.y) > 1e-4) { vec3 p = o + u * t; float k = -p.y / s.y; if (k > 0.0) light *= 1.0 - .85 * ring_(length((p + s * k).xz), px); }
    col = surface_(q) * light;
  }
  float alpha = cover;
  if (uKind == 4) {
    // Seen nearly edge-on they are thinner than a point: then drawn as one smooth line, as faint as they are thin.
    vec3 up_ = normalize(vec3(0.0, 1.0, 0.0) - u * u.y);
    float off = dot(o, up_), along = length(o - up_ * off), wide = ${RINGS} * abs(u.y), thin = 1.0 - smoothstep(1.0, 3.0, wide / px);
    if (thin > 0.0) {
      float a = thin * exp(-off * off / (px * px)) * clamp((wide * 2.0 + .012) / px, 0.0, 1.0) * .7 * smoothstep(px, -px, along - ${RINGS}) * max(1.0 - cover, smoothstep(1.3, 1.0, length(o)));
      col = mix(col * alpha, vec3(.66, .56, .40) * (.3 + .7 * pow(abs(s.y), .35)), a); alpha = a + alpha * (1.0 - a); col /= max(alpha, 1e-4);
    }
    float k = -o.y / (abs(u.y) > 1e-5 ? u.y : 1e-5); vec3 p = o + u * k; float r = length(p.xz), fr = max(fwidth(r), 1e-4), a = ring_(r, fr) * smoothstep(0.0, fr * 1.5, ${RINGS} - r) * (1.0 - thin);
    if (a > 0.0 && (cover <= 0.0 || k < t)) {
      // The globe's shadow on them.
      vec3 po = p * vec3(1.0, uFlat, 1.0); float b = dot(po, qs), lit = b < 0.0 && dot(po, po) - b * b < 1.0 ? .04 : 1.0;
      float through = s.y * o.y < 0.0 ? .35 * (1.0 - a) + .06 : .25 + .75 * pow(abs(s.y), .35);
      vec3 rc = (r < 1.52 ? vec3(.30, .24, .18) : r < 2.0 ? vec3(.74, .62, .44) : vec3(.56, .50, .40)) * through * lit;
      col = mix(col * alpha, rc, a); alpha = a + alpha * (1.0 - a); col /= max(alpha, 1e-4);
    }
  }
  if (alpha <= 0.0) discard;
  gl_FragColor = vec4(col * uBright, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * alpha * uFade, alpha * uFade);
}`;

export class Planets {
  readonly group = new THREE.Group();
  private at = new Float32Array(21); private look = new Float32Array(28);
  private points: THREE.Points; private globe: THREE.Mesh;
  private u = { uC: { value: new THREE.Vector3() }, uR: { value: new THREE.Vector3() }, uT: { value: new THREE.Vector3() }, uX: { value: new THREE.Vector3() }, uP: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() }, uS: { value: new THREE.Vector3() },
    uFar: { value: 1 }, uWide: { value: 1 }, uFlat: { value: 1 }, uFade: { value: 1 }, uBright: { value: 1 }, uKind: { value: 0 } };
  /** `points`: a material that draws a dot per planet from `position` and `aLook` (brightness left, colour). */
  constructor(points: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.at, 3)); g.setAttribute('aLook', new THREE.BufferAttribute(this.look, 4));
    this.points = new THREE.Points(g, points); this.points.frustumCulled = false; this.points.renderOrder = -99;
    this.globe = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: globeVertex, fragmentShader: globeFragment, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    this.globe.frustumCulled = false; this.globe.renderOrder = -98.5;
    this.group.add(this.points, this.globe); this.group.visible = false;
  }
  /** `sky`: pad axes, as seen now; `tall`: the picture's height in points; `bright`: what a white sunlit ground shows. */
  update(sky: SkyBody[] | null, camera: THREE.PerspectiveCamera, tall: number, bright: number) {
    this.group.visible = !!sky; this.globe.visible = false; if (!sky) return;
    const fov = camera.fov * Math.PI / 180, ahead = camera.getWorldDirection(new THREE.Vector3()), corner = Math.atan(Math.tan(fov / 2) * Math.hypot(1, camera.aspect));
    let widest = 1.5, shown = -1;
    const wide = KINDS.map((name, k) => {
      const b = sky.find(s => s.name === name);
      if (!b) { this.look[k * 4] = 99; return 0; }
      const d = Math.hypot(b.to_m.x, b.to_m.y, b.to_m.z), r = Math.hypot(b.lit_from_sun.x, b.lit_from_sun.y, b.lit_from_sun.z);
      // A ball lit from the side gives less back.
      const a = Math.acos(Math.max(-1, Math.min(1, (b.to_m.x * b.lit_from_sun.x + b.to_m.y * b.lit_from_sun.y + b.to_m.z * b.lit_from_sun.z) / (d * r))));
      const phase = Math.max((Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI, 0.003);
      this.at.set([b.to_m.x / d, b.to_m.y / d, b.to_m.z / d], k * 3);
      this.look.set([V10[k]! + 5 * Math.log10(r / AU * d / AU) - 2.5 * Math.log10(phase), ...TINT[k]!], k * 4);
      const px = 2 * Math.asin(Math.min(1, b.radius_m[0] / d)) / fov * tall * (k === 4 ? 1.6 : 1);
      // The one globe goes to the widest of those in the picture.
      const off = Math.acos(Math.max(-1, Math.min(1, (b.to_m.x * ahead.x + b.to_m.y * ahead.y + b.to_m.z * ahead.z) / d)));
      if (px > widest && off < corner + px / tall * fov) { widest = px; shown = k; }
      return px;
    });
    if (shown >= 0) {
      const b = sky.find(s => s.name === KINDS[shown])!, fade = Math.min(1, (wide[shown]! - 1.5) / 2.5);
      // The point gives way to the globe.
      this.look[shown * 4]! += -2.5 * Math.log10(Math.max(1 - fade, 1e-6));
      const view = (v: { x: number; y: number; z: number }) => new THREE.Vector3(v.x, v.y, v.z).normalize().applyMatrix3(new THREE.Matrix3().setFromMatrix4(camera.matrixWorldInverse));
      const u = this.u, c = view(b.to_m), pole = view(b.pole), d = Math.hypot(b.to_m.x, b.to_m.y, b.to_m.z);
      u.uC.value.copy(c); u.uFar.value = Math.max(d / b.radius_m[0], 1.2);
      u.uR.value.crossVectors(c, Math.abs(c.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(); u.uT.value.crossVectors(u.uR.value, c);
      // Its turn: from a direction fixed among the stars, about its pole.
      const p = new THREE.Vector3(b.pole.x, b.pole.y, b.pole.z).normalize(), first = new THREE.Vector3().crossVectors(p, Math.abs(p.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize().applyAxisAngle(p, b.turned_deg * Math.PI / 180);
      u.uX.value.copy(view(first)); u.uP.value.copy(pole); u.uZ.value.crossVectors(u.uX.value, pole);
      u.uS.value.copy(view(b.lit_from_sun)).negate();
      u.uWide.value = shown === 4 ? RINGS * 1.02 : 1.03 + 3 / wide[shown]!; u.uFlat.value = b.radius_m[0] / b.radius_m[1];
      u.uKind.value = shown; u.uFade.value = fade; u.uBright.value = bright * 0.8;
      this.globe.visible = true;
    }
    for (const a of Object.values(this.points.geometry.attributes)) a.needsUpdate = true;
  }
}
