// Sky, clouds, sea and land, all worked out by the graphics card for each pixel: an exactly round Earth at
// full size that looks right from the pad and from orbit, with almost no work for the processor.
import * as THREE from 'three';
import { assetUrl } from '../kit.ts';
import { drawPuffs } from './clouds.ts';
import { SEA, coastGlsl } from './coastline.ts';
import { air, hazeGlsl } from './light.ts';
import { skin } from './surface.ts';

export const EARTH_R = 6_371_000;

const vertex = /* glsl */`
varying vec3 vRay;
void main() {
  vec4 near = inverse(projectionMatrix) * vec4(position.xy, 0.5, 1.0);
  vRay = mat3(inverse(viewMatrix)) * (near.xyz / near.w);
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

/** Everything the sky knows about light, air and ground, also for the hills. */
export const groundGlsl = /* glsl */`
precision highp float;
precision highp int;
varying vec3 vRay;
uniform vec3 uUp, uSun, uPad;   // up at the camera, towards the sun, camera from the pad
uniform vec3 uSunAt; uniform vec4 uSunDisc;   // where the Sun is seen; sine of its radius, its brightness, how tight the glare is, size of one point
uniform float uH, uPix, uTime, uFlat;  // camera height, angle of a pixel, seconds, ground height below the pad's zero
uniform mat3 uPlanet;            // pad axes to planet axes
uniform vec3 uBlue;              // light of the sky on level ground here
uniform bool uAll;               // seen as light for other things: without the sun itself, which is a lamp of its own
uniform sampler2D uDay, uMore;
uniform mat3 uGal;                // pad axes to those of the Milky Way
uniform float uEye;              // how far the camera's eye opens
uniform float uSea;              // how far the sea lies below the ground at the pad
uniform highp sampler2DArray uSkin; uniform float uDetail;
uniform int uLand, uSteps, uOct, uWalk;
uniform sampler2D uClouds, uShafts; uniform vec4 uPix2;
uniform sampler2D uTerra, uTerraN;    // a real place: its colour from above, and its lean, sky and shore
const float R = ${EARTH_R}.0, HR = 8000.0, HM = 1200.0, TOP = 90000.0, DECK = 3200.0;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const float BM = 5.0e-6, SUN = 21.0;
// Ozone takes green and red out of light on long ways through it, which keeps the edge of the Earth blue: a layer
// 30 km thick around 25 km, coefficients as in Bruneton, "Precomputed Atmospheric Scattering" (2017),
// taken at a little over half: with three colours only, the full green share turns the edge violet.
const vec3 BO = vec3(.650e-6, 1.881e-6, .085e-6) * .6;

float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int n) { float a = .5, s = 0.0; for (int i = 0; i < 6; i++) { if (i >= n) break; s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s / (1.0 - 2.0 * a * .5); }

${coastGlsl}
// Distance along the ray to a shell h above the ground. Written so that small heights keep their precision.
float shell(float b, float h, bool far) {
  float c = (uH - h) / R * (2.0 + (uH + h) / R), d = b * b - c;
  if (d < 0.0) return -1.0;
  d = sqrt(d);
  if (far) return (b > 0.0 ? -c / (b + d) : -b + d) * R;
  return (b < 0.0 ? c / (-b + d) : -b - d) * R;
}
float heightAt(float b, float t) { float x = t / R, k = uH / R, q = k * (2.0 + k) + 2.0 * x * b + x * x; return R * q / (1.0 + sqrt(max(1.0 + q, 0.0))); }
float airmass(float mu) { float deg = degrees(acos(clamp(mu, -.05, 1.0))); return 1.0 / (max(mu, 0.0) + .15 * pow(max(93.9 - deg, .4), -1.253)); }
vec3 sunlight(float h, float mu) {
  h = max(h, 0.0);
  float shade = smoothstep(-sqrt(2.0 * h / R) - .06, -sqrt(2.0 * h / R) + .04, mu);
  return shade * exp(-(BR * HR * exp(-h / HR) + BM * HM * exp(-h / HM)) * airmass(mu));
}
float phaseM(float c) { return .0597 * (1.0 - .6241) * (1.0 + c * c) / pow(1.6241 - 1.58 * c, 1.5) / .5 ; }

// Two sizes of the same picture of the ground, turned against each other. Slope, then brightness.
vec3 bare(vec2 p, float kind, float foot) {
  float lod = log2(max(foot * 512.0, 1e-3)); vec4 a = textureLod(uSkin, vec3(p / 2.3, kind), max(lod - 1.2, 0.0)), b = textureLod(uSkin, vec3(mat2(.8, .6, -.6, .8) * p / 13.0, kind), max(lod - 3.7, 0.0));
  return vec3((a.xy - .5) * 1.5 + (b.xy - .5) * .9, (a.w + b.w * .8) / .9);
}

${hazeGlsl}
// How far the ground leans out of level here.
vec3 tilt_ = vec3(0.0);
// How shallow the sea is here, 0 to 1, and foam on it.
float shoal_ = 0.0, foam_ = 0.0;
vec3 ground(vec3 p, vec3 n, vec3 up, vec3 d, float t, out float water) {
  float lat = asin(clamp(n.z, -1.0, 1.0)), lon = atan(n.y, n.x);
  float away = length(p.xz), foot = t * uPix;
  float rough = fbm(n * 160.0, uOct);
  // Pictures of the Earth by day and by night. Closer than their dots, noise adds what is missing.
  vec2 at_ = vec2(lon / 6.2831853 + .5, lat / 3.1415927 + .5); float lod_ = log2(max(foot / max(-dot(d, up), .08) / 19546.0, 1.0));
  vec3 day = textureLod(uDay, at_, lod_).rgb; vec2 more_ = textureLod(uMore, at_, lod_).rg;
  float land = smoothstep(.42, .58, more_.g + (rough - .5) * .3 * (1.0 - smoothstep(8000.0, 40000.0, foot)));
  // From high up the pictures are taken as they are: lifting their darks made sea and land pale.
  float high_ = smoothstep(12000.0, 70000.0, uH);
  if (high_ > 0.0) land = mix(land, smoothstep(.47, .53, more_.g + (fbm(n * 700.0, uOct - 2) - .5) * .45 * (1.0 - smoothstep(1500.0, 9000.0, foot))), high_);
  vec3 seen_ = pow(day, vec3(.98)) * .95;
  // Land a little stronger in its colours, so that the haze does not make it one with the sea.
  seen_ = max(mix(vec3(dot(seen_, vec3(.3, .55, .15))), seen_, 1.35), 0.0) * vec3(1.12, 1.05, .9);
  vec3 col = mix(pow(day, vec3(.72)) * .78, seen_, high_) * mix(.75 + .5 * rough, 1.0, smoothstep(8000.0, 40000.0, foot));
  // Around the pad, where the map is far too coarse.
  float near = 1.0 - smoothstep(18000.0, 70000.0, away + (rough - .5) * 20000.0);
  if (uLand == 5) near = 1.0 - smoothstep(22000.0, 55000.0, away + (rough - .5) * 12000.0);
  vec3 slope = vec3(0.0);
  if (near > 0.0) {
    float k1 = 1.0 - smoothstep(.2, 1.4, foot / 8.0), k2 = 1.0 - smoothstep(.1, .9, foot);
    vec3 q = vec3(p.xz, 3.0);
    float big = fbm(q / 420.0, uOct), mid = mix(.5, fbm(q / 23.0, 4), k1), fine = mix(.5, noise(q * 1.7) * .6 + noise(q * 5.3) * .4, k2);
    // Grit and blades of grass, only for a camera close to the ground.
    float k3 = 1.0 - smoothstep(.006, .05, foot);
    if (k3 > 0.0) fine = mix(fine, fine * .45 + noise(q * 13.0) * .25 + noise(q * 41.0) * .3, k3);
    float here = 1.0; vec3 c;
    if (uLand == 0) {          // Florida coast: scrub, lagoons, a beach and the Atlantic
      float shore = 1250.0 + 90.0 * sin(p.z / 410.0 + .4) + 60.0 * sin(p.z / 1130.0 + 2.0) + p.z * .12;   // as in core/src/sea.rs
      here = 1.0 - smoothstep(-4.0, 4.0, p.x - shore);
      // Lagoons keep away from the pad and from the beach.
      float wet = fbm(vec3(p.xz / 2600.0, 9.0), uOct) - .4 * (1.0 - smoothstep(700.0, 1500.0, away)) - .4 * smoothstep(-420.0, -120.0, p.x - shore), lagoon = smoothstep(.57, .575, wet);
      here *= 1.0 - lagoon;
      c = mix(vec3(.052, .076, .030), vec3(.135, .148, .066), big * .6 + mid * .5 - .05);
      // Loose sand with the last plants on it, then wet sand, then foam that comes and goes with each wave.
      float out_ = p.x - shore, tide = 5.0 * sin(uTime * .32 + 5.0 * noise(vec3(p.z / 60.0, 2.0, uTime * .05)));
      c = mix(c, vec3(.48, .41, .30), smoothstep(-150.0, -20.0, out_ + (mid - .5) * 130.0));
      c = mix(c, vec3(.23, .185, .13), smoothstep(-16.0, -7.0, out_ - tide * .6) * .85);
      c = mix(c, vec3(.17, .145, .09), smoothstep(.545, .57, wet) * .8);
      shoal_ = near * exp(-max(out_, 0.0) / 90.0);
      if (out_ > -30.0 && out_ < 130.0) { float wave_ = fract(out_ / 34.0 + uTime * .055 + noise(vec3(p.z / 45.0, out_ / 60.0, 4.0)) * .9); foam_ = near * smoothstep(.45, .7, noise(vec3(p.xz / 3.1, uTime * .25)) * .6 + smoothstep(.0, .08, wave_) * smoothstep(.45, .08, wave_) * .62) * smoothstep(130.0, 20.0, out_); foam_ = max(foam_, near * (1.0 - smoothstep(1.5, 5.0, abs(out_ - tide))) * .8); }
      float track = (1.0 - smoothstep(22.0, 28.0, abs(p.z) + (mid - .5) * 9.0 + (fine - .5) * 7.0)) * smoothstep(-22.0, -34.0, p.x + (mid - .5) * 12.0) * step(-5200.0, p.x);
      c = mix(c, vec3(.36, .31, .24), track * .9);
    } else if (uLand == 1) {   // dry lake bed
      float crack = smoothstep(.0, .05, abs(noise(q / 1.6) - .5));
      c = mix(vec3(.42, .385, .33), vec3(.50, .47, .41), mid) * mix(1.0, .82 + .18 * crack, k2);
      c = mix(c, vec3(.20, .17, .11), smoothstep(3200.0, 5200.0, away + (big - .5) * 2600.0));
    } else if (uLand == 2) {   // desert
      c = mix(vec3(.27, .185, .112), vec3(.38, .28, .18), big * .6 + mid * .4);
      c = mix(c, vec3(.12, .125, .06), smoothstep(.60, .74, mid) * .6);
    } else if (uLand == 4) {   // the cliff coast: its land is drawn as a mesh, this is what lies beyond and beneath
      float out_ = offshore_(p.xz);
      // Only well inland: nearer the edge the mesh has cliffs, and sea below them.
      here = 1.0 - smoothstep(-58.0, -48.0, inland_(p.xz));
      c = mix(vec3(.024, .046, .016), vec3(.078, .092, .033), big * .7 + mid * .3);
      shoal_ = near * exp(-max(out_, 0.0) / 38.0);
      // Surf: a broken wash against the rocks, and fine lace drifting out, thinner the further from them.
      if (out_ > -4.0 && out_ < 140.0) {
        float swell_ = sin(uTime * .8 + noise(vec3(p.xz / 40.0, 3.0)) * 6.0);
        vec2 q_ = p.xz + (vec2(noise(vec3(p.xz / 9.0, uTime * .12)), noise(vec3(p.xz / 9.0 + 31.0, uTime * .12))) - .5) * 5.0 + (vec2(noise(vec3(p.xz / 1.7, 5.0)), noise(vec3(p.xz / 1.7, 11.0))) - .5) * 1.3;
        // The lines are where noise crosses its middle, drawn out along the shore. Too small to see, they are an even haze.
        float a_ = 1.0 - abs(noise(vec3(q_.x / 2.6, q_.y / 4.4, uTime * .2)) * 2.0 - 1.0), b_ = 1.0 - abs(noise(vec3(q_.x / .9 + 7.0, q_.y / 1.4, uTime * .35)) * 2.0 - 1.0);
        // Torn into flecks, so that no line runs on for long.
        float lace = mix(max(smoothstep(.80, .99, a_), smoothstep(.83, .99, b_) * .7) * smoothstep(.25, .72, noise(vec3(p.xz / .55, uTime * .5)) * .5 + noise(vec3(p.xz / 2.3, uTime * .25)) * .5) * 1.25, .16, smoothstep(.3, 1.4, foot));
        float wash = (1.0 - smoothstep(.5, 7.0, out_ - 2.5 * swell_)) * smoothstep(.3, .8, noise(vec3(q_ / 1.7, uTime * .6)) * .55 + a_ * .45);
        foam_ = near * max(lace * (.08 + .92 * smoothstep(.38, .72, noise(vec3(q_ / 17.0, uTime * .07)))) * exp(-max(out_, 0.0) / (20.0 + 8.0 * swell_)), wash * .8) * smoothstep(120.0, 10.0, out_);
      }
    } else if (uLand == 5) {   // a real place: beyond its square its own picture goes on, mirrored, so that no seam shows
      vec2 m = 1.0 - abs(mod(p.xz / 40960.0 + .5, 2.0) - 1.0);
      float lod = log2(max(foot / sqrt(max(-dot(d, up), .05)) / 10.0, 1.0));
      c = textureLod(uTerra, m, lod).rgb * .5;
      float s_ = (textureLod(uTerraN, m, max(lod - 1.7, 0.0)).a - .5) * 2.0;
      if (s_ > 0.0) { here = 0.0; shoal_ = near * exp(-s_ * s_ * 1000.0 / 160.0); }
    } else { here = 0.0; c = vec3(.3); }
    if (uDetail > 0.0 && foot < .35 && uLand < 3) {
      // Close by, real soil, sand, cracked mud or turf.
      float flatly = foot / sqrt(max(-d.y, .06)), show = 1.0 - smoothstep(.05, .35, foot); vec3 s;
      if (uLand == 0) { float dune = smoothstep(150.0, 20.0, 1250.0 - p.x); s = mix(bare(p.xz, 10.0, flatly), bare(p.xz, 8.0, flatly), dune); }
      else if (uLand == 1) s = bare(p.xz, 9.0, flatly);
      else s = mix(bare(p.xz, 7.0, flatly), bare(p.xz, 8.0, flatly), smoothstep(.45, .6, big));
      c *= mix(1.0, s.z, show); slope = vec3(s.x, 0.0, s.y) * show; fine = mix(fine, .5, show * .7);
    }
    c *= .72 + .56 * fine;
    // Bare rock where it is steep.
    c = mix(c, vec3(.24, .185, .14) * (.7 + .6 * fine), smoothstep(.16, .42, length(tilt_)) * .8);
    col = mix(col, c, near); land = mix(land, here, near);
  }
  water = 1.0 - land;
  float mu = dot(up, uSun); vec3 sunny = sunlight(0.0, mu) * SUN * (uVol > .5 && uH < 30000.0 && !uAll ? mix(1.0, gaps_(p, uSun), smoothstep(500.0, 1800.0, away) * smoothstep(60000.0, 30000.0, away)) : 1.0), blue = uBlue * smoothstep(-.12, .1, mu);
  vec3 deep_ = mix(vec3(.004, .018, .036), vec3(.007, .030, .046), rough), shallow = vec3(.05, .13, .12);
  if (uLand == 5) { deep_ = vec3(.004, .024, .052); shallow = vec3(.012, .085, .095); }
  if (uLand == 4) { deep_ = mix(vec3(.005, .034, .048), vec3(.010, .058, .066), noise(vec3(p.xz / 260.0, 1.0)) * .7 + rough * .3); shallow = vec3(.030, .175, .150); }
  if (uLand == 4) { float patch_ = fbm(vec3(p.xz / 1900.0 + 17.0, 0.0), 3); deep_ *= .55 + .9 * smoothstep(.3, .7, patch_); foam_ *= .25 + 1.3 * smoothstep(.32, .68, noise(vec3(p.xz / 83.0, uTime * .02))); float windy = smoothstep(.55, .72, noise(vec3(p.xz / 230.0, uTime * .02))) * (1.0 - smoothstep(1.0, 5.0, foot));
    if (windy > 0.0) { vec2 q = mat2(.8, -.6, .6, .8) * p.xz; q += (vec2(noise(vec3(q / 3.7, 3.0)), noise(vec3(q / 3.7, 8.0))) - .5) * 5.0;
      float crest = noise(vec3(q.x / 3.2, q.y / 11.0, uTime * .35)) * .66 + noise(vec3(q / 1.3, uTime * .6)) * .34; foam_ = max(foam_, smoothstep(.70, .86, crest) * windy * .55); } }
  vec3 sea = mix(mix(deep_, shallow, shoal_), vec3(.62, .64, .64), foam_) * (sunny * max(mu, 0.0) + blue) / 3.1416;
  // Small waves near by, a broad shine from afar.
  vec3 wave = vec3(noise(vec3(p.xz / 5.0, uTime * .6)) - .5, 0.0, noise(vec3(p.zx / 5.0, uTime * .5 + 9.0)) - .5) * .35 / (1.0 + foot * .5);
  // A long swell from the open sea.
  if (uLand == 4 && foot < 12.0) { float k = 1.0 - smoothstep(2.0, 12.0, foot); vec2 q = vec2(p.x * .9 + p.z * .44, p.z * .9 - p.x * .44) / vec2(13.0, 34.0); float a = noise(vec3(q.x + uTime * .22, q.y, 2.0)); wave += vec3(a - noise(vec3(q.x + uTime * .22 + .35, q.y, 2.0)), 0.0, a - noise(vec3(q.x + uTime * .22, q.y + .35, 2.0))) * .55 * k; }
  if (uLand == 4) {
    // Gusts darken and roughen the water in long patches, and nowhere do two waves repeat.
    float gust = fbm(vec3(p.xz / 830.0, uTime * .006), 3), k = 1.0 - smoothstep(10.0, 70.0, foot);
    wave *= .2 + 2.6 * smoothstep(.32, .68, gust);
    wave += vec3(noise(vec3(p.xz / 47.0 + 3.0, uTime * .12)) - .5, 0.0, noise(vec3(p.zx / 61.0, uTime * .1)) - .5) * .16 * k;
  }
  // Ripples close by, so that the water is never smooth glass.
  if (uLand == 4 && foot < .25) { float k = 1.0 - smoothstep(.03, .25, foot); vec3 q = vec3(p.xz / 1.3, uTime * 1.3), r_ = vec3(p.zx / .47, uTime * 1.9); wave += vec3(noise(q) - noise(q + vec3(.4, .0, .0)) + (noise(r_) - .5) * .5, 0.0, noise(q) - noise(q + vec3(.0, .4, .0)) + (noise(r_ + 7.0) - .5) * .5) * .22 * k; }
  vec3 nn = normalize(up + wave);
  float graze = pow(1.0 - max(dot(-d, nn), 0.0), 5.0);
  vec3 shine = blue / 3.1416 * (1.0 + 1.4 * graze) * (.02 + .98 * graze) + sunny * .55 * (.02 + .98 * graze) * pow(max(dot(reflect(d, nn), uSun), 0.0), 90.0);
  if (high_ > 0.0 && water > .01) {
    // The glint seen from far up is the sum of all the little waves: their slopes spread with the wind (Cox and Munk
    // 1954), here gentle to fresh from place to place, so that it has calm streaks and rough patches.
    float s2 = .003 + .00512 * (1.0 + 11.0 * smoothstep(.3, .7, fbm(n * 55.0 + 4.0, uOct - 2)));
    vec3 h = normalize(uSun - d); float c = max(dot(h, up), .05), D = exp((c * c - 1.0) / (c * c * s2)) / (3.1416 * s2 * c * c * c * c);
    vec3 glint = sunny * (.02 + .98 * pow(1.0 - max(dot(h, uSun), 0.0), 5.0)) * D / (4.0 * max(dot(-d, up), .15));
    shine = mix(shine, blue / 3.1416 * (.02 + .98 * graze) + glint, high_);
  }
  col *= (sunny * max(dot(normalize(up + slope * near + tilt_), uSun), 0.0) + blue) / 3.1416;
  sea *= 1.0 - .28 * high_;
  // Towns light up after sunset.
  if (mu < .05 && !uAll && more_.r > .02) {
    // The picture's dots are 20 km wide: gather the light into towns and villages, with roads in between.
    float k = 1.0 - smoothstep(2500.0, 14000.0, foot), town = pow(noise(n * 520.0), 3.0) * 4.0, lamp = pow(noise(n * 2900.0), 5.0) * 5.0 * (.3 + 1.4 * noise(n * 9000.0));
    col += mix(vec3(1.0, .60, .26), vec3(1.0, .82, .58), rough) * more_.r * more_.r * mix(1.0, town * lamp * 2.2 + .015, k) * 1.1 * smoothstep(.03, -.12, mu) * (1.0 - near);
  }
  return mix(sea + shine, col, land);
}
`;

const fragment = groundGlsl + /* glsl */`
// Weather seen from orbit, all on the planet's own axes, so that it stays where it is.
// Cyclones: the air turns round a few middles and draws what lies on it into spiral arms, the other way round in the south.
float storm_;
vec3 swirl_(vec3 n) {
  storm_ = 0.0;
  for (int i = 0; i < 6; i++) {
    float f = float(i), la = (i < 3 ? 1.0 : -1.0) * (.55 + .28 * fract(f * .618)), lo = f * 2.21 + 1.3;
    vec3 c = vec3(cos(la) * cos(lo), cos(la) * sin(lo), sin(la)); if (i == 0) c = normalize(vec3(.46, -.72, .52));
    float d2 = 2.0 - 2.0 * dot(n, c); if (d2 > .12) continue;
    float a = sign(c.z) * 2.8 * exp(-d2 / .016), ca = cos(a), sa = sin(a);
    n = n * ca + cross(c, n) * sa + c * dot(c, n) * (1.0 - ca);
    // Arms wound into the middle, with clear lanes between them, round a small clear eye.
    vec3 east = normalize(cross(vec3(0.0, 0.0, 1.0), c)), north = cross(c, east);
    float arm = cos(2.0 * atan(dot(n, north), dot(n, east)) + sign(c.z) * 5.5 * log(d2 + 2e-5) + f * 2.0);
    storm_ += (.28 + .62 * arm) * exp(-d2 / .014) * smoothstep(.00003, .00016, d2) - exp(-d2 / .00005) + .9 * exp(-d2 / .0007) * smoothstep(.00003, .00016, d2);
  }
  return n;
}
// Where there is much cloud, 0 to 1: great slow masses, the belts of rain and calm, and long fronts.
float cover_(vec3 n, vec3 m, out vec3 w) {
  w = vec3(noise(m * 8.0), noise(m * 8.0 + 7.0), noise(m * 8.0 + 13.0)) - .5;
  float lat = abs(n.z), belt = .09 * exp(-pow(lat / .12, 2.0)) - .12 * exp(-pow((lat - .40) / .14, 2.0)) + .08 * smoothstep(.55, .8, lat);
  float big = fbm(m * vec3(5.0, 5.0, 8.0) + w * 2.4, 4) + belt, front = smoothstep(.84, 1.0, 1.0 - abs(noise(m * vec3(4.0, 4.0, 7.0) + w * 2.0 + 31.0) * 2.0 - 1.0));
  return clamp(smoothstep(.40, .68, big) + front * .7 * smoothstep(.2, .45, lat) + storm_, 0.0, 1.0);
}
// The clouds themselves, from fields of small heaps to closed decks: how thick, below 0 where there is none. Only the
// larger lumps go round with a cyclone: the small ones would be torn into streaks.
float heaps_(vec3 m, vec3 n, vec3 w, float cover, float foot) {
  float s = fbm(m * 62.0 + w * 3.5, uOct - 1) * .58 + mix(.5, noise(n * 330.0 + w * 11.0), 1.0 - smoothstep(3000.0, 16000.0, foot)) * .24;
  if (uOct > 3) s += mix(.5, noise(n * 1500.0 + w * 34.0), 1.0 - smoothstep(700.0, 3500.0, foot)) * .12;
  if (uOct > 4) s += mix(.5, noise(n * 6500.0 + w * 110.0), 1.0 - smoothstep(150.0, 800.0, foot)) * .06;
  if (uOct <= 4) s += .03 * float(5 - uOct);
  float thick = (s - (.70 - cover * .34)) * 2.7;
  // Where the cover is broken it stands in separate heaps with sea between them.
  float cells = (1.0 - smoothstep(1500.0, 6000.0, foot)) * (1.0 - smoothstep(.15, .8, thick)) * smoothstep(-.75, -.1, thick);
  if (cells > 0.0) {
    // Two sizes, the second turned against the first, so that they do not line up into a net.
    float c = noise(n * 1300.0 + w * 90.0) * .55 + noise(n.zxy * 3100.0 + w.yzx * 160.0) * .45;
    // Here small and close, there few and large.
    c += (noise(m * 420.0 + w * 26.0) - .5) * .42;
    thick += (smoothstep(.40, .74, c) - .5) * .72 * cells;
  }
  return thick;
}
/** The Sun: its true size, darker towards the edge, grains and a few spots once it is large enough to show them; and
 *  the glare that only comes from the lens. 5,772 K, which is white above the air. */
vec3 sun_(vec3 d) {
  float along = dot(d, uSunAt); if (along <= 0.0) return vec3(0.0);
  // The edge is softened over a point and a half of the picture it is drawn in, which may be smaller than the screen's.
  vec3 off = cross(d, uSunAt); float s = length(off), r = s / uSunDisc.x, px = max(uSunDisc.w, uPix * 1.5) / uSunDisc.x;
  vec3 col = vec3(1.0, .95, .91) * exp(-s * s * 900.0 * uSunDisc.z * uSunDisc.z) * 4.0 * min(uSunDisc.y / 30.0, 1.0);
  float disc = smoothstep(1.0 + px, 1.0 - px, r);
  if (disc > 0.0) {
    float mu = sqrt(max(1.0 - r * r, 0.0)), dim = 1.0 - .6 * (1.0 - mu);
    if (px < .08) {
      vec3 x = normalize(cross(uSunAt, vec3(.3, .9, .2))), y = cross(uSunAt, x), q = vec3(dot(d, x), dot(d, y), 0.0) / uSunDisc.x; q.z = mu;
      float grain = fbm(q * 55.0, 3) - .5, spot = smoothstep(.73, .78, fbm(q * 4.5 + 2.0, 3)) * smoothstep(.62, .2, abs(q.y));
      dim *= (1.0 + .35 * grain * smoothstep(.02, .006, px)) * (1.0 - .75 * spot) * (1.0 + .25 * pow(fbm(q * 14.0 + 9.0, 3), 4.0) * (1.0 - mu) * 4.0);
    }
    col = mix(col, vec3(1.0, .97 - .15 * (1.0 - mu), .94 - .32 * (1.0 - mu)) * dim * uSunDisc.y, disc);
  }
  return col;
}
void main() {
  vec3 d = normalize(vRay);
  float b = dot(d, uUp) * (1.0 + uH / R), muS = dot(uUp, uSun), cs = dot(d, uSun);
  float tg = uH > -uSea && b < 0.0 ? shell(b, -uSea, false) : -1.0;
  bool hit = tg > 0.0;
  float t1 = hit ? tg : shell(b, TOP, true), t0 = uH > TOP ? max(shell(b, TOP, false), 0.0) : 0.0;
  bool air = t1 > 0.0 && (uH < TOP || hit || shell(b, TOP, false) > 0.0);
  vec3 col = vec3(0.0), T = vec3(1.0), S = vec3(0.0);

  // Light scattered by the air along the ray.
  if (air) {
    float sr = 0.0, sm = 0.0, so = 0.0, last = t0, up_ = smoothstep(12000.0, 70000.0, uH), shaft = uVol > .5 && uSteps > 12 && uH < 60000.0 && !uAll ? texture2D(uShafts, gl_FragCoord.xy * uPix2.xy).r : 1.0;
    for (int i = 0; i < 24; i++) {
      if (i >= uSteps) break;
      float u = (float(i) + 1.0) / float(uSteps); if (uH < TOP) u *= u;
      float e = t0 + (t1 - t0) * u, dt = e - last, t = last + dt * .5; last = e;
      float h = max(heightAt(b, t), 0.0), r = exp(-h / HR) * dt, m = exp(-h / HM) * dt;
      float o = max(1.0 - abs(h - 25000.0) / 15000.0, 0.0) * dt * up_;
      vec3 Ti = exp(-(BR * (sr + r * .5) + BM * (sm + m * .5) + BO * (so + o * .5)));
      sr += r; sm += m; so += o;
      float mu = (muS * (R + uH) + t * cs) / (R + h);
      vec3 L = sunlight(h, mu);
      if (up_ > 0.0) L *= exp(-BO * 15000.0 * clamp((40000.0 - h) / 30000.0, 0.0, 1.0) / sqrt(mu * mu + .012) * up_);
      // Shafts of light between the clouds.
      if (h < LOW_ && t < 40000.0) L *= shaft;
      S += Ti * (L * (BR * r * .0597 * (1.0 + cs * cs) + BM * m * phaseM(cs)) + BR * r * .045 * (1.0 - .6 * up_) * smoothstep(-.1, .2, mu));
    }
    T = exp(-(BR * sr + BM * sm + BO * so));
    S *= SUN;
  }
  if (hit) {
    vec3 p = uPad + d * t1, up = normalize(uUp * (R + uH) + d * t1); float w;
    col = ground(p, uPlanet * up, up, d, t1, w) * T;
  } else {
    float dark = 1.0 - smoothstep(.0, .12, S.g);
    // The Milky Way: a band of stars too faint to see one by one, brightest towards its middle, with dark clouds of dust along it.
    vec3 milky = vec3(0.0);
    if (dark > 0.0 && !uAll) {
      // Above the air it stands out as broad grey-brown clouds, never as bright as the stars in front of it.
      float out_ = smoothstep(20000.0, 90000.0, uH);
      vec3 g = uGal * d; float mid = .5 + .5 * g.x / max(length(g.xy), .01), knots = fbm(g * 7.0, uOct), fine = fbm(g * 26.0 + 3.0, 4);
      float band = exp(-pow(g.z / (mix(.10, .20, mid * mid) * (1.0 + .45 * out_)), 2.0)) * (.25 + 1.1 * mid * mid * mid) * (.45 + 1.1 * knots);
      float dust = smoothstep(.42, .7, fbm(g * vec3(5.0, 5.0, 11.0) + 9.0, uOct) + .22 * exp(-pow((g.z - .015) / .045, 2.0)) + (fine - .5) * .3) * exp(-pow(g.z / .11, 2.0));
      milky = mix(mix(vec3(.66, .76, 1.0), vec3(1.0, .90, .78), mid * mid), vec3(1.0, .86, .72) * (.75 + .5 * knots), out_) * mix(band * band, band * (.55 + .45 * band), out_) * 1.3 * (1.0 - .88 * dust) * (.35 + 1.3 * smoothstep(.3, .75, fine)) * mix(.042, .085 * mix(.67, 1.0, smoothstep(.22, 1.0, uEye)), out_) * dark / uEye;
    }
    col = milky + (uAll ? vec3(0.0) : sun_(d) * T);
  }
  col += S;
  // For the light on the rocket only: what stars, glowing air and towns give on the night side. Very little.
  if (uAll) col += vec3(.005, .006, .009) * smoothstep(20000.0, 90000.0, uH) * smoothstep(.02, -.15, dot(uUp, uSun));
  // Night side, seen from high up: the thin green line of glowing air, and the northern and southern lights.
  if (uH > 15000.0 && !uAll) {
    if (b < 0.0 && uH > 90000.0) {
      float far = -b * R, low = heightAt(b, far), night = smoothstep(.02, -.18, dot(normalize(uUp * (R + uH) + d * far), uSun));
      if (night > 0.0) col += night * (vec3(.20, .55, .16) * exp(-pow((low - 93000.0) / 7000.0, 2.0)) + vec3(.30, .06, .03) * exp(-pow((low - 230000.0) / 60000.0, 2.0)) + vec3(.03, .07, .03) * smoothstep(93000.0, 60000.0, low) * exp(-max(60000.0 - low, 0.0) / 40000.0)) * .05 / uEye;
    }
    for (int i = 0; i < 6; i++) {
      float h = 100000.0 + 28000.0 * float(i), ta = uH < h ? (hit ? -1.0 : shell(b, h, true)) : (b < 0.0 ? shell(b, h, false) : -1.0); if (ta <= 0.0 || ta > 6.0e6) continue;
      vec3 up = normalize(uUp * (R + uH) + d * ta); float night = smoothstep(-.02, -.2, dot(up, uSun)); if (night <= 0.0) continue;
      vec3 n = uPlanet * up; float mag = abs(degrees(asin(clamp(dot(n, vec3(.0481, -.1543, .9869)), -1.0, 1.0)))), wind = noise(n * 9.0 + uTime * .004) * 5.0;
      float ring = exp(-pow((mag - 65.5 - wind + 2.5) / 1.1, 2.0)); if (ring < .01) continue;
      float rays = smoothstep(.25, .8, noise(n * 260.0 + vec3(0.0, 0.0, uTime * .03))) * (.4 + noise(n * 30.0 + uTime * .02));
      col += mix(vec3(.10, .75, .28), vec3(.50, .10, .30), float(i) / 5.0) * ring * (.15 + rays) * night * exp(-float(i) * .55) * .16 / uEye / max(abs(dot(d, up)), .15);
    }
  }

  // One layer of clouds, seen from below or above.
  float tc = uH < DECK ? (hit ? -1.0 : shell(b, DECK, true)) : (b < 0.0 ? shell(b, DECK, false) : -1.0);
  if (tc > 0.0 && tc < 9.0e6) {
    vec3 up = normalize(uUp * (R + uH) + d * tc), n = uPlanet * up;
    float foot = tc * uPix / max(abs(dot(d, up)), .08), afar = smoothstep(25000.0, 90000.0, uH), mu = dot(up, uSun);
    float a = 0.0, bright = 0.0;
    if (afar < 1.0) {
      float much = fbm(n * 14.0 + 2.0, 4) * .62 + fbm(n * 90.0 + 5.0, 3) * .38, k = 1.0 - smoothstep(300.0, 9000.0, tc * uPix);
      vec3 q = n * 1500.0 + uTime * .0015;
      // Near by, the clouds with depth take over.
      float puff = mix(.5, fbm(q, uOct), k);
      a = smoothstep(.635, .82, much * .62 + puff * .62) * (uVol > .5 && !uAll ? smoothstep(38000.0, 70000.0, tc) : 1.0);
      a *= smoothstep(20.0, 500.0, abs(uH - DECK)) * (uH < DECK ? smoothstep(.0, .09, dot(d, uUp)) : 1.0);
      if (a > .003) bright = (uH < DECK ? .55 : .75) * (1.0 + (puff - mix(.5, fbm(q + uPlanet * uSun * .7, max(uOct - 2, 2)), k)) * 1.6);
    }
    if (afar > 0.0) {
      vec3 m = swirl_(n), w, sn = uPlanet * uSun, side = sn - n * dot(sn, n);
      float cover = cover_(n, m, w), thick = heaps_(m, n, w, cover, foot);
      // Seen aslant, what is thick stands up out of the layer: it is met sooner, on the way towards the eye.
      float aslant = 1.0 - smoothstep(.2, .6, abs(dot(d, up)));
      if (uSteps > 12 && aslant > 0.0 && thick > -.35) {
        vec3 to = uPlanet * d, level_ = to - n * dot(to, n), lift = -level_ * clamp(thick + .35, 0.0, 1.0) * 9000.0 / R * min(1.0 / max(abs(dot(d, up)), .25), 3.0) * aslant;
        thick = max(thick, heaps_(m + lift, n + lift, w, cover, foot) - .1);
      }
      // Thin at the edges and seen through there; grey where thin, white only where it is piled up.
      float deep = smoothstep(-.1, 1.0, thick), dense = smoothstep(-.24, .7, thick);
      dense *= .4 + .6 * smoothstep(-.15, .55, thick);
      float light_ = .34 + .52 * deep;
      if (uOct > 3) light_ *= .8 + .4 * noise(m * 240.0 + w * 15.0);
      // Sides towards the sun are bright, the far sides shaded, more so as the sun sinks.
      if (uSteps > 8 && thick > -.3) light_ += clamp(thick - heaps_(m + side * .0009 / max(mu + .25, .25), n + side * .0009 / max(mu + .25, .25), w, cover, foot), -.55, .55) * .45;
      float thin = 0.0;
      if (uOct > 3) {
        // High streaks of ice, drawn out from west to east.
        float streak = noise(m * vec3(34.0, 34.0, 80.0) + w * 6.0) * .55 + noise(m * vec3(110.0, 110.0, 420.0) + w * 16.0) * .3 + noise(m * vec3(400.0, 400.0, 1500.0) + w * 40.0) * .15;
        thin = smoothstep(.47, .80, streak) * smoothstep(.34, .66, noise(n * 9.0 + 3.0)) * (.62 + .3 * storm_);
        // Veils between the heaps.
        float veil = smoothstep(.46, .78, noise(m * vec3(46.0, 46.0, 66.0) + w * 5.0) * .68 + noise(m * 170.0 + w * 17.0) * .32);
        thin = max(thin, veil * (.14 + .32 * smoothstep(.04, .5, cover)));
      }
      float both = dense + thin * (1.0 - dense);
      a = mix(a, both, afar); bright = mix(bright, (light_ * dense + .5 * thin * (1.0 - dense)) / max(both, .001), afar);
      // Their shadows on sea and land, long where the sun is low.
      if (hit && uSteps > 8 && mu > -.02 && !uAll) col *= 1.0 - .34 * afar * smoothstep(-.1, .8, heaps_(m + side * .0011 / max(mu, .06), n + side * .0011 / max(mu, .06), w, cover, foot)) * smoothstep(-.02, .12, mu);
    }
    if (a > .003) {
      vec3 c = sunlight(DECK, mu) * SUN / 3.1416 * bright * mix(vec3(1.0), mix(vec3(.80, .89, 1.08), vec3(1.0), smoothstep(.3, .78, bright)), afar) + uBlue * .28 * smoothstep(-.1, .2, mu);
      vec3 haze = pow(T, vec3(clamp(tc / max(t1, 1.0), 0.0, 1.0)));
      if (!hit) haze = exp(-(BR * HR + BM * HM) * .33 / max(abs(b), .03));
      col = mix(col, c * haze + S * (1.0 - haze.b) , a * .93);
    }
  }
  if (uVol > .5 && !uAll) {
    vec4 c = texture2D(uClouds, gl_FragCoord.xy * uPix2.xy - .5 * uPix2.zw);
    col = col * (1.0 - c.a) + c.rgb;
  }
  // Mist and haze lie low. Seen from orbit their last traces must be gone: they drew a disc on the night side.
  if (uH < 40000.0 && (uMist > 0.0 || uVol > .5 || uMurk > 0.0)) col = mix(veil_(col, d * (hit ? t1 : 9000.0), uSun, uAirSun), col, smoothstep(20000.0, 40000.0, uH));
  gl_FragColor = vec4(min(col, vec3(300.0)), 1.0);
}`;

/** How much sunlight reaches the air along the way, below the clouds. It has no sharp edges, so it is drawn smaller still. */
const shafts = groundGlsl + /* glsl */`
void main() {
  vec3 d = normalize(vRay); float b = dot(d, uUp) * (1.0 + uH / R), tg = b < 0.0 ? shell(b, 0.0, false) : -1.0, t0 = 0.0, t1;
  if (uH < LOW_) t1 = tg > 0.0 ? tg : shell(b, LOW_, true); else { t0 = b < 0.0 ? shell(b, LOW_, false) : -1.0; t1 = tg > 0.0 ? tg : shell(b, LOW_, true); }
  gl_FragColor = vec4(1.0); t1 = min(t1, 40000.0); if (t0 < 0.0 || t1 <= t0) return;
  ivec2 at = ivec2(gl_FragCoord.xy) & 3; int k = at.x ^ at.y; float off = (float(((k & 1) << 3) | ((at.y & 1) << 2) | (k & 2) | ((at.y & 2) >> 1)) + .5) / 16.0, s = 0.0;
  for (int i = 0; i < 8; i++) { float t = mix(t0, t1, (float(i) + off) / 8.0); vec3 g = uPad + d * t; g.y = heightAt(b, t); s += gaps_(g, uSun); }
  gl_FragColor = vec4(s / 8.0);
}`;

/** The clouds near by, drawn small. A walk through them in steps, and at each a short walk towards the sun. */
const clouds = groundGlsl + /* glsl */`
void main() {
  vec3 d = normalize(vRay); gl_FragColor = vec4(0.0);
  float b = dot(d, uUp) * (1.0 + uH / R), tg = b < 0.0 ? shell(b, 0.0, false) : -1.0, t0, t1;
  if (uH < LOW_) { if (tg > 0.0) return; t0 = shell(b, LOW_, true); t1 = shell(b, HIGH_, true); }
  else { float under = b < 0.0 ? shell(b, LOW_, false) : -1.0; t0 = uH > HIGH_ ? shell(b, HIGH_, false) : 0.0; t1 = under > 0.0 ? under : shell(b, HIGH_, true); }
  if (t0 < 0.0 || t0 > 70000.0 || t1 <= t0 || uH > HIGH_ && b >= 0.0) return;
  t1 = min(t1, t0 + (uH > LOW_ && uH < HIGH_ ? 16000.0 : 14000.0));
  // Each of 4 x 4 neighbours starts a little further along.
  ivec2 at = ivec2(gl_FragCoord.xy) & 3; int k = at.x ^ at.y; float off = (float(((k & 1) << 3) | ((at.y & 1) << 2) | (k & 2) | ((at.y & 2) >> 1)) + .5) / 16.0;
  float many = float(uWalk), cs = dot(d, uSun), T = 1.0, mean = 0.0, sum = 0.0, last = t0; vec3 S = vec3(0.0);
  // Forwards, clouds are bright around the sun. Seen from the sun's side they are plain white.
  float phase = mix(.0597 * 1.44 / pow(1.36 - 1.2 * cs, 1.5) * .7, .11, .55);
  vec3 L = sunlight(LOW_, dot(uUp, uSun)) * SUN, blue = mix(vec3(dot(uBlue, vec3(.3, .5, .2))), uBlue, .55) / 3.1416 + L * max(uSun.y, 0.0) * .012;
  bool among = t0 == 0.0;
  for (int i = 0; i < 48; i++) {
    if (i >= uWalk || T < .03) break;
    float u = (float(i) + 1.0) / many; if (among) u *= u; float e = t0 + (t1 - t0) * u, dt = e - last, t = last + dt * off; last = e;
    vec3 p = uPad + d * t; p.y = heightAt(b, t); float c = cloud_(p, true); if (c <= 0.0) continue;
    float deep = 0.0, h = (p.y - LOW_) / (HIGH_ - LOW_); for (int j = 0; j < 3; j++) { float s = 60.0 + 190.0 * float(j * j); deep += cloud_(p + uSun * s, false) * (110.0 + 190.0 * float(j)); }
    deep *= THICK_; vec3 lit = L * phase * (exp(-deep) + .45 * exp(-deep * .22)) * (1.0 - .55 * exp(-c * 6.0)) * 1.7 + blue * (.45 + .75 * h);
    float a = 1.0 - exp(-c * THICK_ * dt); S += T * a * lit; mean += T * a * t; sum += T * a; T *= 1.0 - a;
  }
  if (sum < .004) return;
  float a = (1.0 - T) * (1.0 - smoothstep(38000.0, 70000.0, t0)); mean /= sum;
  // The air in front of them.
  vec3 way = d * mean; float cloudy = uH + dot(way, uUp), dh = cloudy - uH; vec2 H = vec2(HR, HM), lo = exp(-uH / H), hi = exp(-cloudy / H), much = (abs(dh) < 30.0 ? lo : (lo - hi) * H / dh) * mean;
  vec3 br = BR * much.x, all = br + BM * much.y, Ta = exp(-all), Sa = uAirSun * (br * .0597 * (1.0 + cs * cs) + BM * much.y * phaseM(cs)) + br * uAirDim;
  gl_FragColor = vec4((S / sum * Ta + Sa * (1.0 - Ta) / max(all, vec3(1e-7))) * a, a);
}`;

const lands: Record<string, number> = { coast: 0, dry_lakebed: 1, desert_soil: 2, cliffs: 4 };

/** Drawn at its own, coarser size first, because it covers every pixel. Then laid behind everything else. */
export class Sky {
  readonly mesh: THREE.Mesh;
  private own = new THREE.Scene();
  private target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private grain = 1; private clear = false;
  private near = new THREE.Scene();
  /** Light of the clouds near by, and how much they hide. */
  private clouds = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }); private rough = this.clouds.clone();
  /** Adds up blocks of 4 x 4, which wipes out the grain of the coarse steps. */
  private shafts = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }); private roughShafts = this.shafts.clone(); private rays = new THREE.Scene(); private sun = false;
  private wipe = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1.0, 1.0); }', depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { uT: { value: this.rough.texture }, uS: { value: new THREE.Vector2() } },
    fragmentShader: 'varying vec2 vU; uniform sampler2D uT; uniform vec2 uS; void main() { gl_FragColor = (texture2D(uT, vU + uS * vec2(-.5, -.5)) + texture2D(uT, vU + uS * vec2(1.5, -.5)) + texture2D(uT, vU + uS * vec2(-.5, 1.5)) + texture2D(uT, vU + uS * 1.5)) * .25; }' }); private sheet = new THREE.Scene();
  readonly u = {
    uUp: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Vector3() }, uSunAt: { value: new THREE.Vector3(0, 1, 0) }, uSunDisc: { value: new THREE.Vector4(.00465, 300, 1, .001) }, uPad: { value: new THREE.Vector3() },
    uH: { value: 10 }, uPix: { value: 0.001 }, uTime: { value: 0 }, uFlat: { value: 0 }, uPlanet: { value: new THREE.Matrix3() },
    uBlue: { value: new THREE.Vector3() }, uAll: { value: false },
    uDay: { value: null as THREE.Texture | null }, uMore: { value: null as THREE.Texture | null }, uGal: { value: new THREE.Matrix3() }, uEye: { value: 1 }, uSea: { value: 0 }, uLand: { value: 0 }, uSteps: { value: 14 }, uOct: { value: 5 }, uWalk: { value: 24 }, uClouds: { value: this.clouds.texture as THREE.Texture }, uShafts: { value: this.shafts.texture as THREE.Texture }, uPix2: { value: new THREE.Vector4() }, uTerra: { value: null as THREE.Texture | null }, uTerraN: { value: null as THREE.Texture | null }, uSkin: skin.uSkin, uDetail: skin.uDetail, ...air,
  };
  constructor(redraw: () => void) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const full = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: this.u, depthWrite: false, depthTest: false }));
    full.frustumCulled = false;
    this.own.add(full);
    const c = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: clouds, uniforms: this.u, depthWrite: false, depthTest: false, blending: THREE.NoBlending })); c.frustumCulled = false; this.near.add(c);
    const y = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: shafts, uniforms: this.u, depthWrite: false, depthTest: false, blending: THREE.NoBlending })); y.frustumCulled = false; this.rays.add(y);
    const s = new THREE.Mesh(g, this.wipe); s.frustumCulled = false; this.sheet.add(s);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: 'varying vec2 vU; uniform sampler2D uSky; void main() { gl_FragColor = vec4(texture2D(uSky, vU).rgb, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
      uniforms: { uSky: { value: this.target.texture } }, depthWrite: false, depthTest: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    const get = (path: string) => { const t = new THREE.TextureLoader().load(assetUrl(path), redraw); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
    this.u.uDay.value = get('sky/earth_day.jpg'); this.u.uDay.value.colorSpace = THREE.SRGBColorSpace; this.u.uMore.value = get('sky/earth_more.jpg');
  }
  /** The picture of the sky as it was drawn last. Stars look at it to see whether they can be seen. */
  get picture() { return this.target.texture; }
  /** `surface`: what the flight core lands on, or the kind of scenery where a site has its own. */
  setSurface(surface: string) { const cliffs = surface === 'cliffs'; this.u.uLand.value = lands[surface] ?? 3; this.u.uSea.value = cliffs ? SEA : 0; air.uMurk.value = cliffs ? 9e-5 : 0; }
  /** A real place whose map has arrived. */
  setLand() { this.u.uLand.value = 5; }
  quality(q: number) { this.u.uSteps.value = [8, 12, 16][q]!; this.u.uOct.value = [3, 4, 5][q]!; this.grain = [0.38, 0.7, 1][q]!; this.u.uWalk.value = [0, 14, 26][q]!; air.uVol.value = q ? 1 : 0; this.sun = q > 1; }
  /** Draw something small, and wipe out its grain. */
  private small(r: THREE.WebGLRenderer, camera: THREE.Camera, what: THREE.Scene, rough: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
    r.setRenderTarget(rough); r.render(what, camera); const u = this.wipe.uniforms; u.uT!.value = rough.texture; (u.uS!.value as THREE.Vector2).set(1 / rough.width, 1 / rough.height); r.setRenderTarget(to); r.render(this.sheet, camera);
  }
  private cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, depthBuffer: false });
  private around = new THREE.CubeCamera(0.1, 10, this.cube);
  private soften: THREE.PMREMGenerator | null = null; private soft: THREE.WebGLCubeRenderTarget | null = null;
  private side = 0;
  /**
   * The whole sky and ground as seen from here, as light and reflections for everything else. One side of the
   * surrounding cube a call, so that no single picture takes long, and null until all are done. `atOnce` does it all.
   */
  capture(r: THREE.WebGLRenderer, atOnce: boolean): THREE.Texture | null {
    // An empty look around first: it points the six cameras the right way.
    if (!this.soften) { this.soften = new THREE.PMREMGenerator(r); this.around.update(r, new THREE.Scene()); }
    if (atOnce) this.side = 0;
    if (this.side < 6) {
      const u = this.u, was = [u.uSteps.value, u.uOct.value, u.uPix.value] as const;
      u.uSteps.value = 8; u.uOct.value = 3; u.uPix.value = Math.PI / 512; u.uAll.value = true;
      do { r.setRenderTarget(this.cube, this.side); r.render(this.own, this.around.children[this.side] as THREE.Camera); } while (++this.side < 6 && atOnce);
      r.setRenderTarget(null); u.uAll.value = false;
      [u.uSteps.value, u.uOct.value, u.uPix.value] = was;
      if (!atOnce) return null;
    }
    this.side = 0; this.soft = this.soften.fromCubemap(this.cube.texture, this.soft);
    return this.soft.texture;
  }
  render(r: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, w: number, h: number) {
    const W = Math.round(w * this.grain), H = Math.round(h * this.grain);
    if (this.target.width !== W || this.target.height !== H) this.target.setSize(W, H);
    this.u.uPix.value = camera.fov * Math.PI / 180 / H;
    if (air.uVol.value) {
      drawPuffs(r); const a = Math.ceil(W * 0.42), b = Math.ceil(H * 0.42), high = this.u.uH.value;
      if (this.clouds.width !== a || this.clouds.height !== b) { this.clouds.setSize(a, b); this.rough.setSize(a, b); this.shafts.setSize(a >> 1, b >> 1); this.roughShafts.setSize(a >> 1, b >> 1); }
      this.u.uPix2.value.set(1 / W, 1 / H, 1 / a, 1 / b);
      // From far above, the flat sheet does.
      if (high < 60_000) { this.small(r, camera, this.near, this.rough, this.clouds); if (this.sun) this.small(r, camera, this.rays, this.roughShafts, this.shafts); this.clear = false; } else if (!this.clear) { const was = r.getClearAlpha(); r.setClearAlpha(0); r.setRenderTarget(this.clouds); r.clear(); r.setClearAlpha(was); this.clear = true; }
    }
    r.setRenderTarget(this.target); r.render(this.own, camera); r.setRenderTarget(null);
  }
}
