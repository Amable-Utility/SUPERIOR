// The land of the real places: measured heights and the colour seen from above, on tiles that get finer towards the
// camera. The heights are the flight core's own (`Grid::rise` in core/src/land.rs), so what is seen is what is hit.
import * as THREE from 'three';
import type { Site } from '../contract.ts';
import { terrain } from '../terrain.ts';
import { MOUNDS } from '../ground.ts';
import { FAR_M, NEAR_M, marks, paint } from './base.ts';
import { groundGlsl, type Sky } from './sky.ts';

const colours = import.meta.glob<string>('@assets/terrain/*_colour.webp', { query: '?url', import: 'default', eager: true });

/** Measured heights on a square round a site, above the level of its pad. Columns go east, rows go south. */
export class Heights {
  readonly cells: number; readonly span: number; readonly step: number; readonly h: Float32Array; readonly wet: Uint8Array;
  constructor(t: { span_m: number; cells: number; unit_m: number; pad_m: number; steps: string }) {
    this.cells = t.cells; this.span = t.span_m; this.step = t.span_m / t.cells;
    const n = t.cells + 1, bytes = atob(t.steps), h = this.h = new Float32Array(n * n);
    let first = 0, last = 0;
    for (let k = 0; k < n * n; k++) {
      const s = (bytes.charCodeAt(2 * k) | bytes.charCodeAt(2 * k + 1) << 8) << 16 >> 16;
      if (k % n === 0) last = first += s; else last += s;
      h[k] = last * t.unit_m;
    }
    // The sea is what lies at zero and reaches the edge, as the core has it.
    const wet = this.wet = new Uint8Array(n * n), next: number[] = [];
    for (let k = 0; k < n; k++) next.push(k, n * (n - 1) + k, n * k, n * k + n - 1);
    while (next.length) {
      const at = next.pop()!; if (wet[at] || Math.abs(h[at]!) > 0.05) continue;
      wet[at] = 1; const r = Math.floor(at / n), c = at % n;
      if (r > 0) next.push(at - n); if (r + 1 < n) next.push(at + n); if (c > 0) next.push(at - 1); if (c + 1 < n) next.push(at + 1);
    }
    for (let k = 0; k < n * n; k++) h[k] = h[k]! - t.pad_m;
  }
  /** The raised pad standing there, which the yard lies below; null at the drone's field. */
  mound: (typeof MOUNDS)['big'] | null = null;
  /** Height above the top of the pad, m, this far east and south of it. */
  rise(east: number, south: number): number {
    const x = east / this.step + this.cells / 2, z = south / this.step + this.cells / 2;
    const m = this.mound, out = m ? Math.max(Math.abs(east) - m.x, Math.abs(south) - m.z) : 0, drop = m ? m.high * Math.min(1, Math.max(0, out / m.spread)) : 0;
    if (!(x >= 0 && z >= 0 && x < this.cells && z < this.cells)) return 0;
    const c = Math.floor(x), r = Math.floor(z), u = x - c, v = z - r, n = this.cells + 1, h = this.h;
    const row = (r: number) => h[r * n + c]! + (h[r * n + c + 1]! - h[r * n + c]!) * u;
    const ramp = (a: number, b: number, t: number) => { const s = Math.min(1, Math.max(0, (t - a) / (b - a))); return s * s * (3 - 2 * s); };
    // The pad stands on made ground, and at the edge the land goes over into the level planet.
    return ((row(r) + (row(r + 1) - row(r)) * v) * ramp(260, 560, Math.hypot(east, south)) - drop) * ramp(0, 2500, this.span / 2 - Math.max(Math.abs(east), Math.abs(south)));
  }
}

/** For each point the steps to the nearest point of the other kind: a two-pass measure, good to a few per cent. */
function apart(wet: Uint8Array, n: number): Float32Array {
  const d = new Float32Array(n * n).fill(1e4);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const k = r * n + c; if (c + 1 < n && wet[k] !== wet[k + 1]) d[k] = d[k + 1] = 0.5; if (r + 1 < n && wet[k] !== wet[k + n]) d[k] = d[k + n] = 0.5; }
  const look = (k: number, j: number, far: number) => { if (d[j]! + far < d[k]!) d[k] = d[j]! + far; };
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const k = r * n + c; if (c) look(k, k - 1, 1); if (r) { look(k, k - n, 1); if (c) look(k, k - n - 1, 1.414); if (c + 1 < n) look(k, k - n + 1, 1.414); } }
  for (let r = n - 1; r >= 0; r--) for (let c = n - 1; c >= 0; c--) { const k = r * n + c; if (c + 1 < n) look(k, k + 1, 1); if (r + 1 < n) { look(k, k + n, 1); if (c) look(k, k + n - 1, 1.414); if (c + 1 < n) look(k, k + n + 1, 1.414); } }
  return d;
}

/** For each point: which way the ground leans, how much of the sky it sees, and how far the shore is (above a half: sea). */
function measure(g: Heights): Uint8Array {
  const n = g.cells + 1, h = g.h, out = new Uint8Array(n * n * 4), shore = apart(g.wet, n);
  const at = (r: number, c: number) => h[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))]!;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const k = r * n + c, dx = (at(r, c + 1) - at(r, c - 1)) / (2 * g.step), dz = (at(r + 1, c) - at(r - 1, c)) / (2 * g.step), l = Math.hypot(dx, 1, dz);
    // Ground that lies below what is round it sees less of the sky.
    const round = (at(r - 5, c) + at(r + 5, c) + at(r, c - 5) + at(r, c + 5) + at(r - 4, c - 4) + at(r + 4, c + 4) + at(r - 4, c + 4) + at(r + 4, c - 4)) / 8;
    const far = Math.min(1, shore[k]! * g.step / 1000);
    out[k * 4] = Math.round((-dx / l) * 127 + 128); out[k * 4 + 1] = Math.round((-dz / l) * 127 + 128);
    out[k * 4 + 2] = Math.round(255 * Math.min(1, Math.max(0.35, 1 - (round - h[k]!) / 110)));
    out[k * 4 + 3] = Math.round(127.5 + (g.wet[k] ? 127.5 : -127.5) * Math.sqrt(far));
  }
  return out;
}

/** Which points the sun reaches, given the mountains towards it: swept once across the map, away from the sun. */
function shadows(g: Heights, sx: number, sy: number, sz: number, out: Uint8Array) {
  const n = g.cells + 1, h = g.h, flat = Math.hypot(sx, sz);
  if (sy <= 0 || flat < 1e-6) { out.fill(sy > 0 ? 255 : 0); return; }
  const along = Math.abs(sx) >= Math.abs(sz), main = along ? sx : sz, side = (along ? sz : sx) / Math.abs(main);
  const drop = g.step * Math.hypot(1, side) * sy / flat, ceil = new Float32Array(n * n);
  const index = (i: number, j: number) => along ? j * n + i : i * n + j;
  for (let s = 0; s < n; s++) {
    const i = main > 0 ? n - 1 - s : s, from = i + (main > 0 ? 1 : -1);
    for (let j = 0; j < n; j++) {
      const k = index(i, j);
      let c = -1e9;
      if (s > 0) {
        const q = Math.min(n - 1, Math.max(0, j + side)), a = Math.floor(q), b = Math.min(n - 1, a + 1), f = q - a, ka = index(from, a), kb = index(from, b);
        c = Math.max(h[ka]!, ceil[ka]!) * (1 - f) + Math.max(h[kb]!, ceil[kb]!) * f - drop;
      }
      ceil[k] = c;
      out[k] = Math.round(255 * Math.min(1, Math.max(0, 1 + (h[k]! - c) / 9)));
    }
  }
}

/** Squares along one side of a tile, and how close the camera must be for a tile to be split, in its own widths. */
const PATCH = 24, NEAR = 1.5, SMALLEST = 128, TILES = 160;

function patch(): THREE.InstancedBufferGeometry {
  const pos: number[] = [], ix: number[] = [], n = PATCH + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(i / PATCH, 0, j / PATCH);
  for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) { const a = j * n + i; ix.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  // A hem hangs down all round, which closes what would gape between tiles of different fineness.
  const rim = [...Array.from({ length: PATCH }, (_, i) => i), ...Array.from({ length: PATCH }, (_, i) => i * n + PATCH), ...Array.from({ length: PATCH }, (_, i) => n * n - 1 - i), ...Array.from({ length: PATCH }, (_, i) => (PATCH - i) * n)];
  const first = n * n; for (const k of rim) pos.push(pos[k * 3]!, 1, pos[k * 3 + 2]!);
  rim.forEach((a, i) => { const j = (i + 1) % rim.length, b = rim[j]!; ix.push(a, b, first + i, b, first + j, first + i); });
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix);
  g.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(TILES * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = 0;
  return g;
}

const vertex = /* glsl */`
uniform highp sampler2D uRise; uniform float uDeep, uSpan, uStep; uniform mat4 uShift;
attribute vec3 aTile; varying vec3 vAt; varying float vRise;
float rise_(vec2 p) {
  vec2 g = p / uStep + uSpan / uStep * .5; float most = uSpan / uStep; if (min(g.x, g.y) < 0.0 || max(g.x, g.y) >= most) g = clamp(g, vec2(0.0), vec2(most - .001));
  ivec2 i = ivec2(g); vec2 f = g - vec2(i);
  float a = texelFetch(uRise, i, 0).r, b = texelFetch(uRise, i + ivec2(1, 0), 0).r, c = texelFetch(uRise, i + ivec2(0, 1), 0).r, d = texelFetch(uRise, i + 1, 0).r;
  // uDeep is the yard, below the pad's top; at the map's edge all goes over into the level of the top.
  float edge_ = smoothstep(0.0, 2500.0, uSpan * .5 - max(abs(p.x), abs(p.y)));
  return (mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * smoothstep(260.0, 560.0, length(p)) + uDeep) * edge_ - uDeep;
}
void main() {
  vec2 p = aTile.xy + position.xz * aTile.z;
  float h = rise_(p); vRise = h;
  vAt = vec3(p.x, h + uDeep - dot(p, p) / ${2 * 6_371_000}.0 - position.y * (4.0 + aTile.z * .03), p.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0);
}`;

const fragment = groundGlsl + /* glsl */`
uniform sampler2D uTerraShade, uMarks, uMarksNear, uStill; uniform vec2 uLean; uniform float uDeep, uSpan, uStep, uMarked; uniform int uPlace;
varying vec3 vAt; varying float vRise;
/* Shadows of what stands still out here, from the shadow picture of the launch place, followed along the sun's rays to
   the height of the ground. Closer in, the level sheet over the yard lays them. */
float still_(vec3 at) {
  float out_ = smoothstep(240.0, 300.0, max(abs(at.x), abs(at.z)));
  vec2 q = (at.xz - uLean * at.y) / 2100.0 + .5;
  vec4 s = texture(uStill, q);
  // Ground that stands higher than what throws the shadow is not in it.
  float top = s.b / max(s.r, .004) * 256.0;
  return 1.0 - out_ * s.r * (1.0 - smoothstep(top - 1.0, top + 1.0, at.y)) * step(max(abs(q.x - .5), abs(q.y - .5)), .5);
}
/* Distance between the edges of cells of about unit size, and a number for the cell: cracked mud. */
vec2 cracks_(vec2 p) {
  vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0, own = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), c = i + o; float h = hash(vec3(c, 3.0)); vec2 q = o + vec2(h, fract(h * 37.0)) * .9 + .05 - f; float d = dot(q, q);
    if (d < a) { b = a; a = d; own = h; } else if (d < b) b = d;
  }
  return vec2(sqrt(b) - sqrt(a), own);
}
void main() {
  vec3 at = vAt - vec3(0.0, uDeep, 0.0), way = at - uPad, up = normalize(vec3(at.x, R, at.z)); float t = length(way), foot = t * uPix;
  vec2 uv = at.xz / uSpan + .5, uvN = (at.xz / uStep + uSpan / uStep * .5 + .5) / (uSpan / uStep + 1.0);
  vec4 m = texture(uTerraN, uvN);
  float flat_ = smoothstep(260.0, 560.0, length(at.xz)) * smoothstep(0.0, 2500.0, uSpan * .5 - max(abs(at.x), abs(at.z)));
  vec2 lean = (m.xy - .5) * 2.0;
  vec3 n = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(lean.x, sqrt(max(1.0 - dot(lean, lean), .02)), lean.y), flat_));
  vec3 c = texture(uTerra, uv).rgb * .5;
  float luma = dot(c, vec3(.3, .6, .1));
  // Very bright faces on steep ground are a fault of the picture.
  if (n.y < .85 && luma > .2) c *= mix(1.0, .2 / luma, smoothstep(.85, .65, n.y));
  // Close to the camera the picture's 10 m dots are too coarse: patches of its own colour, lighter and darker.
  float mid_ = 1.0 - smoothstep(1.5, 12.0, foot), near_ = 1.0 - smoothstep(.25, 1.6, foot), fine_ = 1.0 - smoothstep(.03, .25, foot);
  float a_ = mid_ > 0.0 ? mix(.5, noise(at / 23.0 + 3.0), mid_) : .5, b_ = near_ > 0.0 ? mix(.5, noise(at / 5.3), near_) : .5;
  c *= .55 + .45 * a_ + .45 * b_;
  // Wobbled, so that no shore runs straight from one measured point to the next.
  float shore = (m.a - .5) * 2.0; shore = shore * abs(shore) * 1000.0 + (noise(at / 27.0) - .5) * 16.0 * mid_ + (noise(at / 6.0) - .5) * 5.0 * near_;
  float sea = uPlace == 0 ? step(0.0, shore) : 0.0;
  // Far out the sky layer draws the same water, and on beyond the map.
  if (sea > .5 && shore > 900.0) discard;
  float rock = smoothstep(.83, .62, n.y + (b_ - .5) * .12) * (1.0 - sea);
  vec3 bump = vec3(0.0);
  float green = smoothstep(-.004, .016, c.g - c.r);
  if (sea < .5 && rock < 1.0) {
    // Clumps of scrub and tufts where the picture is green, stains and washed-out soil where it is not.
    vec2 q = at.xz + vec2(noise(at / 3.1), noise(at / 3.1 + 9.0)) * 2.2;
    float off_ = smoothstep(.02, .09, foot), clump = near_ > 0.0 ? smoothstep(.52, .74, noise(vec3(q / 2.9, 1.0))) * near_ * off_ : 0.0, patch_ = mid_ > 0.0 ? smoothstep(.45, .7, noise(vec3(q / 14.0, 2.0))) : 0.0;
    // Stones and small bushes, each to itself, with its shadow side: what makes a ground look sharp from a few hundred metres.
    float grain = (1.0 - smoothstep(.3, 1.1, foot)) * off_;
    if (grain > 0.0 && uPlace != 0) {
      vec2 p_ = q / 1.6; float v = noise(vec3(p_, 7.0)), w = noise(vec3(p_ - uSun.xz * .3, 7.0)), dot_ = smoothstep(.68, .76, v), thick = smoothstep(.35, .65, noise(vec3(q / 19.0, 9.0)));
      c *= 1.0 - grain * (1.0 - rock) * thick * (.55 * dot_ + .25 * smoothstep(.68, .76, w) * (1.0 - dot_) - .15 * smoothstep(.3, .2, v));
    }
    vec3 other = mix(c * vec3(1.25, 1.02, .82), c * vec3(.62, .92, .6), smoothstep(.3, .7, noise(vec3(q / 37.0, 4.0)) + green * .35 - .15));
    c = mix(c, other, patch_ * mid_ * (1.0 - rock) * (uPlace == 1 ? .35 : .65));
    c *= 1.0 - (uPlace == 0 ? .5 : .25) * clump * (.35 + .65 * green) * (1.0 - rock);
  }
  if (rock > 0.0) {
    // Faces of rock: layers that lie level, joints that stand upright, broken into blocks.
    float along = at.x + at.z * .7, high = at.y + (noise(at / 90.0) - .5) * 25.0;
    float far_ = 1.0 - smoothstep(4.0, 30.0, foot), layer = noise(vec3(high / (uPlace == 2 ? 11.0 : 6.0), 1.0, 1.0)), thin = noise(vec3(high / 1.7, 4.0, 2.0)), joint = noise(vec3(along / (uPlace == 1 ? 3.0 : 9.0) + noise(at / 11.0), high / 55.0, 3.0));
    float banded = uPlace == 2 ? .62 + .76 * layer : .8 + .4 * layer;
    float cut = smoothstep(.0, .09, abs(joint - .5));
    vec3 stone = c * mix(1.0, banded * (.72 + .28 * cut) * mix(1.0, .8 + .4 * thin, mid_), far_);
    // Green still hangs on the ledges of the wet island.
    if (uPlace == 0) stone = mix(stone, vec3(.020, .040, .012), smoothstep(.45, .7, noise(vec3(along / 14.0, high / 7.0, 5.0))) * .6 * far_);
    c = mix(c, stone, rock);
    if (near_ > 0.0) { vec3 q = at / vec3(3.0, 1.1, 3.0); float o = noise(q); bump += vec3(noise(q + vec3(.4, 0, 0)) - o, noise(q + vec3(0, .4, 0)) - o, noise(q + vec3(0, 0, .4)) - o) * 2.2 * near_ * rock; }
    else if (far_ > 0.0) { vec3 q = at / vec3(14.0, 6.0, 14.0); float o = noise(q); bump += vec3(noise(q + vec3(.4, 0, 0)) - o, noise(q + vec3(0, .4, 0)) - o, noise(q + vec3(0, 0, .4)) - o) * 1.2 * far_ * rock; }
  }
  // Gullies run down the steeper slopes, seen from far off as ribs and furrows.
  float steep = smoothstep(.95, .75, n.y) * (1.0 - smoothstep(14.0, 60.0, foot)) * (1.0 - sea);
  if (steep > 0.0) {
    vec3 across = normalize(vec3(-n.z, 0.0, n.x) + vec3(1e-4)); float s = dot(at.xz, across.xz) + (noise(at / 70.0) - .5) * 60.0;
    float a = noise(vec3(s / 46.0, at.y / 320.0, 6.0)), b = noise(vec3((s + 7.0) / 46.0, at.y / 320.0, 6.0)), small_ = 1.0 - smoothstep(4.0, 16.0, foot);
    float e = noise(vec3(s / 13.0, at.y / 90.0, 8.0)), f = noise(vec3((s + 2.0) / 13.0, at.y / 90.0, 8.0));
    bump += across * ((b - a) * 2.6 + (f - e) * 1.4 * small_) * steep;
    c *= mix(1.0, .72 + .56 * a, steep);
  }
  // The coastal plain about the pad: grass over most of it, red earth in patches and tracks.
  if (uPlace == 0 && sea < .5) {
    float plain = smoothstep(.93, .985, n.y) * (1.0 - smoothstep(1100.0, 2000.0, length(at.xz))) * (1.0 - smoothstep(-55.0, -32.0, shore));
    if (plain > 0.0) {
      float w = noise(at / 29.0) * .6 + noise(at / 7.7) * .4, cover = smoothstep(.30, .42, w);
      float tone = mix(.5, noise(at / 2.3), 1.0 - smoothstep(.4, 2.0, foot)) * .6 + mix(.5, noise(at / 9.0), mid_) * .4;
      vec3 land_ = mix(vec3(.11, .066, .032), mix(vec3(.036, .058, .015), vec3(.082, .092, .034), tone), cover);
      float track = (1.0 - smoothstep(.006, .014 + foot * .004, abs(noise(at / 210.0 + 3.0) + .09 * noise(at / 27.0) - .55))) * smoothstep(900.0, 1500.0, length(at.xz));
      land_ = mix(land_, vec3(.17, .105, .058), track);
      c = mix(c, land_ * (.82 + .36 * tone), plain * .88);
    }
    // Crowns of low trees and scrub, seen from above: lit on the side of the sun, with their shadow beside them.
    float crowns = (1.0 - smoothstep(1.2, 5.0, foot)) * smoothstep(.08, .25, foot) * (1.0 - rock) * smoothstep(-30.0, -70.0, shore);
    if (crowns > 0.0) {
      vec2 p_ = at.xz / 6.5 + (vec2(noise(at / 4.0), noise(at / 4.0 + 5.0)) - .5) * .7, to = uSun.xz / max(uSun.y, .35) * .3;
      float grove_ = smoothstep(.50, .68, noise(at / 73.0 + 7.0) + .35 * (green - .4));
      float here_ = smoothstep(.52, .70, noise(vec3(p_, 1.0))), lit_ = noise(vec3(p_ + to * .5, 1.0)) - noise(vec3(p_ - to * .5, 1.0)), shadow_ = smoothstep(.55, .72, noise(vec3(p_ + to * 1.6, 1.0))) * (1.0 - here_);
      vec3 leaf = vec3(.028, .050, .016) * (1.0 - 1.6 * lit_) * (.75 + .5 * noise(at / 1.1));
      c = mix(c, c * .45, shadow_ * grove_ * crowns);
      c = mix(c, leaf, here_ * grove_ * crowns);
    }
  }
  float soft = 1.0 - rock;
  if (sea < .5 && soft > 0.0 && foot < .5 && uDetail > 0.0) {
    float show = (1.0 - smoothstep(.07, .5, foot)) * soft, flatly = foot / sqrt(max(-way.y / t, .06));
    if (uPlace == 1 && luma > .13 && n.y > .97) {
      // The dry lake: plates of cracked mud, curled a little at their edges.
      float fine = 1.0 - smoothstep(.015, .08, foot); vec2 big = cracks_(at.xz / 2.6), small_ = fine > 0.0 ? cracks_(at.xz / .55 + 7.0) : vec2(1.0, .5);
      float gap = (1.0 - smoothstep(.0, .045 + foot * .5, big.x)) * .55 + (1.0 - smoothstep(.0, .09, small_.x)) * .4 * fine;
      c *= mix(1.0, (1.06 - gap) * (.9 + .2 * big.y), show);
      vec3 s = bare(at.xz, 9.0, flatly); bump += vec3(s.x, 0.0, s.y) * show * .5; c *= mix(1.0, s.z, show * .5);
    } else {
      // Turf where the picture is green, earth where it is not, sand by the sea and in the red valley.
      // The red sand has ripples of its own, below: only a little of the grain is taken for it.
      float sandy = uPlace == 2 ? .2 : uPlace == 0 ? smoothstep(-70.0, -35.0, shore) : 0.0;
      vec3 s = bare(at.xz, 7.0, flatly);
      if (green > 0.0) s = mix(s, bare(at.xz, 10.0, flatly), green);
      if (sandy > 0.0) s = mix(s, bare(at.xz, 8.0, flatly), sandy);
      bump += vec3(s.x, 0.0, s.y) * show * (uPlace == 0 ? .45 : 1.0); c *= mix(1.0, s.z, show * (uPlace == 0 ? .6 : 1.0));
      float ripple = uPlace == 2 ? 1.0 - smoothstep(.012, .05, foot) : 0.0;
      if (ripple > 0.0) {
        // Ripples that the wind leaves in the sand, across it, bent and broken.
        float phase = dot(at.xz, vec2(.91, .42)) * 24.0 + noise(at / 1.9) * 9.0 + noise(at / 7.0) * 14.0, w = sin(phase), k = ripple * smoothstep(.3, .6, noise(at / 13.0));
        bump += vec3(.91, 0.0, .42) * cos(phase) * .28 * k; c *= 1.0 + .08 * w * k;
      }
    }
  }
  // Sand is bare and bright along the water; where the waves reach it is wet and dark.
  if (uPlace == 0 && sea < .5 && vRise < 12.0) {
    float beach = smoothstep(-48.0, -26.0, shore) * smoothstep(.9, .97, n.y);
    c = mix(c, vec3(.36, .29, .18) * (.85 + .3 * b_), beach * .85);
    c *= 1.0 - .55 * smoothstep(-13.0, -5.0, shore + 2.5 * sin(uTime * .5 + noise(at / 40.0) * 7.0)) * beach;
  }
  // The launch place, marked on the land.
  float pond = 0.0;
  if (uMarked > .5) {
    vec2 a = abs(at.xz);
    vec4 k = mix(texture(uMarksNear, at.xz / ${NEAR_M}.0 + .5), texture(uMarks, at.xz / ${FAR_M}.0 + .5), smoothstep(${NEAR_M * 0.42}, ${NEAR_M * 0.48}, max(a.x, a.y))) * (1.0 - step(${FAR_M / 2}.0, max(a.x, a.y)));
    // Edges that no ruler drew.
    float rough_ = mix(.5, noise(at / 3.1), 1.0 - smoothstep(.6, 3.0, foot)), coarse = noise(at / 17.0);
    float mown = clamp(1.0 - abs(k.a - .5) * 2.2, 0.0, 1.0), road = smoothstep(.08, .62, k.r + (rough_ - .5) * .35 * step(.02, k.r)), earth_ = smoothstep(.08, .7, k.g * (.55 + .9 * coarse) + (rough_ - .5) * .3 * step(.02, k.g)), soot = k.b * (.6 + .8 * noise(at / 6.0));
    pond = smoothstep(.66, .9, k.a);
    float stripe = sin(at.x * 1.9) * (1.0 - smoothstep(.25, 1.0, foot)) + sin(at.z * .23 + noise(at / 40.0) * 4.0) * .6;
    c = mix(c, mix(vec3(.040, .068, .017), vec3(.085, .10, .034), coarse) * (1.0 + .07 * stripe) * (.85 + .3 * rough_), mown);
    vec3 bare_ = uPlace == 0 ? vec3(.17, .10, .052) : uPlace == 1 ? vec3(.17, .125, .075) : vec3(.42, .25, .14), stone = uPlace == 0 ? vec3(.36, .31, .23) : uPlace == 1 ? vec3(.36, .32, .25) : vec3(.36, .24, .155);
    c = mix(c, bare_ * (.78 + .44 * rough_), earth_);
    c = mix(c, stone * (.68 + .3 * rough_ + .16 * coarse + .2 * (mix(.5, noise(at / .45), 1.0 - smoothstep(.08, .4, foot)) - .5)), road);
    c *= 1.0 - .82 * clamp(soot, 0.0, 1.0);
    bump *= 1.0 - .8 * max(max(road, earth_), mown * .6);
  }
  n = normalize(n + bump);
  float mu = dot(up, uSun);
  vec3 sunny = sunlight(max(at.y, 0.0), mu) * SUN * (uVol > .5 && uH < 30000.0 ? mix(1.0, gaps_(at, uSun), smoothstep(400.0, 1500.0, length(at.xz))) : 1.0), blue = uBlue * smoothstep(-.12, .1, mu);
  float lit = texture(uTerraShade, uvN).r; lit = mix(1.0, lit, flat_);
  float kit = still_(vAt - vec3(0.0, uDeep, 0.0));
  vec3 col;
  if (sea > .5) {
    vec3 d = way / t;
    // Clear water over the reef shows the bottom; further out the deep takes its place.
    float deep = smoothstep(30.0, 650.0, shore + (noise(at / 61.0) - .5) * 160.0);
    vec3 body = mix(mix(c * vec3(.7, 1.15, 1.2), vec3(.03, .19, .17), .45 * (1.0 - smoothstep(0.0, 260.0, shore))), vec3(.004, .024, .052), deep);
    float k = 1.0 - smoothstep(.5, 9.0, foot), k2 = 1.0 - smoothstep(.05, .7, foot);
    vec3 wave = vec3(0.0);
    if (k > 0.0) { vec3 q = vec3(at.xz / 11.0, uTime * .32); wave += vec3(noise(q) - noise(q + vec3(.5, 0, 0)), 0.0, noise(q) - noise(q + vec3(0, .5, 0))) * .22 * k; }
    if (k2 > 0.0) { vec3 q = vec3(at.zx / 1.9, uTime * .9); wave += vec3(noise(q) - noise(q + vec3(.4, 0, 0)), 0.0, noise(q) - noise(q + vec3(0, .4, 0))) * .2 * k2; }
    vec3 nn = normalize(up + wave);
    float graze = .02 + .98 * pow(1.0 - max(dot(-d, nn), 0.0), 5.0);
    vec3 back = reflect(d, nn);
    // The same shine as the sky's water, which this goes over into.
    col = body * (sunny * max(mu, 0.0) * lit + blue) / 3.1416 + blue / 3.1416 * (1.0 + 1.4 * graze) * graze + sunny * lit * .55 * graze * pow(max(dot(back, uSun), 0.0), 90.0);
    // Surf: a line at the sand, and a few crests that run in and break over the reef.
    float run = noise(vec3(at.xz / 60.0, uTime * .05)), crest = fract(shore / 42.0 + uTime * .075 + run * .8);
    float lace = smoothstep(.35, .7, noise(vec3(at.xz / 2.6, uTime * .6)) * .6 + noise(vec3(at.xz / .8, uTime * .9)) * .4);
    float foam = max((1.0 - smoothstep(2.0, 9.0 + foot, shore + 3.0 * sin(uTime * .5 + noise(at / 40.0) * 7.0))) * mix(.6, lace, k2),
      smoothstep(.02, .1, crest) * smoothstep(.32, .1, crest) * smoothstep(230.0, 90.0, shore) * smoothstep(.45, .65, run) * mix(.5, lace, k2));
    col = mix(col, vec3(.55, .57, .57) * (sunny * max(mu, 0.0) * lit + blue) / 3.1416, clamp(foam, 0.0, 1.0));
  } else {
    float sky = mix(1.0, m.z, flat_);
    col = c * (sunny * max(dot(n, uSun), 0.0) * lit * kit + blue * (.55 + .45 * n.y) * sky + sunny * c * .12 * (1.0 - n.y)) / 3.1416;
    if (pond > 0.0) {
      vec3 d = way / t, nn = normalize(up + vec3(noise(vec3(at.xz / 2.0, uTime * .4)) - .5, 0.0, noise(vec3(at.zx / 2.0, uTime * .4)) - .5) * .05);
      float graze = .02 + .98 * pow(1.0 - max(dot(-d, nn), 0.0), 5.0);
      col = mix(col, vec3(.005, .016, .012) * (sunny * max(mu, 0.0) * lit + blue) / 3.1416 + blue / 3.1416 * (1.0 + 1.4 * graze) * graze * 2.0 + sunny * lit * .5 * graze * pow(max(dot(reflect(d, nn), uSun), 0.0), 200.0), pond);
    }
  }
  // The air of each place: moist on the island, clear and dry over the dry lake, warm with dust in the red valley.
  // Towards the edge of the square it is the sky's air again, or the edge would show from high up.
  float mine = 1.0 - smoothstep(uSpan * .2, uSpan * .48, max(abs(at.x), abs(at.z)));
  vec3 seen = haze_(col, way * (1.0 - mine * (uPlace == 1 ? .5 : uPlace == 2 ? .45 : 0.0)));
  if (uPlace == 2) seen *= mix(vec3(1.0), vec3(1.09, .98, .85), (1.0 - exp(-t / 9000.0)) * mine);
  gl_FragColor = vec4(seen, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Terra {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  heights: Heights | null = null;
  onReady = () => {};
  private key = ''; private sky: Sky; private lit = new THREE.Vector3();
  private u = { uRise: { value: null as THREE.Texture | null }, uMarks: { value: null as THREE.DataTexture | null }, uMarksNear: { value: null as THREE.DataTexture | null }, uMarked: { value: 0 }, uTerraShade: { value: null as THREE.DataTexture | null }, uDeep: { value: 0 }, uStill: { value: null as THREE.Texture | null }, uLean: { value: new THREE.Vector2() }, uSpan: { value: 40960 }, uStep: { value: 32 }, uPlace: { value: 0 } };
  /** Lowest and highest ground in squares of 128 m, and in squares twice, four times ... as wide. */
  private range: [Float32Array, number][] = [];
  private frustum = new THREE.Frustum(); private clip = new THREE.Matrix4(); private box = new THREE.Box3(); private eye = new THREE.Vector3(); private quality = -1; private map: ImageBitmap | null = null; private rgb: Uint8ClampedArray | null = null; private shore: Uint8Array | null = null;

  constructor(sky: Sky) {
    this.sky = sky;
    const m = new THREE.ShaderMaterial({ uniforms: { ...sky.u, ...this.u }, vertexShader: vertex, fragmentShader: fragment, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 6 });
    this.mesh = new THREE.Mesh(patch(), m); this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  /** What is marked on the land, as two pictures and as bytes for whatever grows there. */
  private painted: [Uint8Array, Uint8Array] | null = null; private paintedFor: object | null = null;
  private lay() {
    const list = marks(this), sheet = (span: number, size: number) => {
      const t = new THREE.DataTexture(paint(list, span, size), size, size); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true; return t;
    };
    const near = sheet(NEAR_M, 1024), far = sheet(FAR_M, this.quality === 0 ? 1024 : 2048);
    this.u.uMarksNear.value?.dispose(); this.u.uMarks.value?.dispose(); this.u.uMarksNear.value = near; this.u.uMarks.value = far;
    this.painted = [near.image.data as Uint8Array, far.image.data as Uint8Array];
  }
  /** What is marked there: road, earth, soot (0 to 1), and mown turf (a half) or water (1). */
  marked(x: number, z: number): [number, number, number, number] {
    const near = Math.abs(x) < NEAR_M / 2 && Math.abs(z) < NEAR_M / 2, span = near ? NEAR_M : FAR_M, d = this.painted?.[near ? 0 : 1];
    if (!d || Math.abs(x) >= span / 2 || Math.abs(z) >= span / 2) return [0, 0, 0, 0];
    const size = Math.sqrt(d.length / 4), k = (Math.floor((z / span + 0.5) * size) * size + Math.floor((x / span + 0.5) * size)) * 4;
    return [d[k]! / 255, d[k + 1]! / 255, d[k + 2]! / 255, d[k + 3]! / 255];
  }
  /** The launch place's still shadows, for the ground to read beyond the yard. */
  shadows(map: THREE.Texture, lean: THREE.Vector2) { this.u.uStill.value = map; this.u.uLean.value = lean; }
  get on() { return this.mesh.visible; }
  /** The colour of the ground there as the picture has it, and how far the shore is, m, positive at sea. */
  look(x: number, z: number): { r: number; g: number; b: number; shore: number } {
    const g = this.heights!, at = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor((v / g.span + 0.5) * n))), k = (at(z, 1024) * 1024 + at(x, 1024)) * 4;
    const n = g.cells + 1, s = this.shore![(Math.round(z / g.step + g.cells / 2) * n + Math.round(x / g.step + g.cells / 2)) * 4 + 3]! / 127.5 - 1;
    const lin = (v: number) => (v / 255) ** 2.2 * 0.5, c = this.rgb!;
    return { r: lin(c[k]!), g: lin(c[k + 1]!), b: lin(c[k + 2]!), shore: s * Math.abs(s) * 1000 };
  }
  get colour() { return this.sky.u.uTerra.value; }
  /** 0 the island coast, 1 the dry lake, 2 the red valley. */
  get place() { return this.u.uPlace.value; }
  at(x: number, z: number) { const g = this.heights; return g ? g.rise(x, z) + (g.mound?.high ?? 0) : 0; }

  async set(site: Site, quality: number) {
    const id = site.terrain ?? '', key = id && id + (quality ? '' : ' small');
    if (key === this.key) return; this.key = key;
    this.mesh.visible = false; this.heights = null; this.drop();
    if (!id) return;
    const url = Object.entries(colours).find(([k]) => k.endsWith(`/${id}_colour.webp`))?.[1]; if (!url) return;
    const [t, blob] = await Promise.all([terrain(id), fetch(url).then(r => r.blob())]);
    const picture = await createImageBitmap(blob, quality ? {} : { resizeWidth: 2048, resizeHeight: 2048, resizeQuality: 'high' });
    if (key !== this.key) { picture.close(); return; }
    const g = new Heights(t), n = g.cells + 1;
    const rise = new THREE.DataTexture(g.h, n, n, THREE.RedFormat, THREE.FloatType); rise.needsUpdate = true;
    const small = new OffscreenCanvas(1024, 1024).getContext('2d', { willReadFrequently: true })!; small.drawImage(picture, 0, 0, 1024, 1024); this.rgb = small.getImageData(0, 0, 1024, 1024).data;
    const data = new THREE.DataTexture(this.shore = measure(g), n, n); data.generateMipmaps = true; data.minFilter = THREE.LinearMipmapLinearFilter; data.magFilter = THREE.LinearFilter; data.needsUpdate = true;
    const shade = new THREE.DataTexture(new Uint8Array(n * n).fill(255), n, n, THREE.RedFormat); shade.magFilter = shade.minFilter = THREE.LinearFilter; shade.needsUpdate = true;
    const colour = new THREE.Texture(picture); colour.flipY = false; colour.colorSpace = THREE.SRGBColorSpace; colour.anisotropy = 4; colour.needsUpdate = true;
    this.map = picture; this.u.uRise.value = rise; this.u.uTerraShade.value = shade; this.sky.u.uTerra.value = colour; this.sky.u.uTerraN.value = data;
    this.u.uSpan.value = g.span; this.u.uStep.value = g.step; this.u.uPlace.value = site.surface === 'coast' ? 0 : site.surface === 'dry_lakebed' ? 1 : 2;
    this.heights = g; this.lit.set(0, 0, 0); this.ranges(g);
    this.sky.setLand(); this.mesh.visible = true; this.onReady();
  }
  private drop() {
    for (const t of [this.u.uRise.value, this.u.uTerraShade.value, this.sky.u.uTerra.value, this.sky.u.uTerraN.value]) t?.dispose();
    this.u.uRise.value = this.u.uTerraShade.value = this.sky.u.uTerra.value = this.sky.u.uTerraN.value = null; this.map?.close(); this.map = null; this.rgb = this.shore = null; this.painted = null;
  }
  private ranges(g: Heights) {
    const n = g.cells + 1, per = Math.round(SMALLEST / g.step);
    let wide = Math.round(g.cells / per), v = new Float32Array(wide * wide * 2);
    for (let r = 0; r < wide; r++) for (let c = 0; c < wide; c++) {
      let lo = 1e9, hi = -1e9;
      for (let j = r * per; j <= (r + 1) * per; j++) for (let i = c * per; i <= (c + 1) * per; i++) { const x = g.h[j * n + i]!; if (x < lo) lo = x; if (x > hi) hi = x; }
      v.set([lo, hi], (r * wide + c) * 2);
    }
    this.range = [[v, wide]];
    while (wide % 2 === 0) {
      const w = wide / 2, o = new Float32Array(w * w * 2);
      for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) {
        const k = [0, 1, wide, wide + 1].map(d => (r * 2 * wide + c * 2 + d) * 2);
        o.set([Math.min(...k.map(i => v[i]!)), Math.max(...k.map(i => v[i + 1]!))], (r * w + c) * 2);
      }
      v = o; wide = w; this.range.push([v, w]);
    }
  }
  /** `ground`: the height of the ground at the pad, from the rocket's tail. `origin`: the point of the pad frame that the scene is drawn round. */
  update(camera: THREE.PerspectiveCamera, origin: { x: number; y: number; z: number }, ground: number, sun: { x: number; y: number; z: number }) {
    const g = this.heights; if (!g) return;
    g.mound = Object.values(MOUNDS).find(m => m.high === -ground) ?? null;
    // The launch place belongs to the rocket's pad, not to the drone's field. It is painted once the land is known.
    this.u.uMarked.value = g.mound ? 1 : 0;
    if (g.mound && (!this.painted || this.paintedFor !== g.mound)) { this.paintedFor = g.mound; this.lay(); }
    this.u.uDeep.value = ground; this.mesh.position.set(-origin.x, -origin.y, -origin.z);
    if (this.lit.lengthSq() === 0 || this.lit.x * sun.x + this.lit.y * sun.y + this.lit.z * sun.z < 0.9998) {
      this.lit.set(sun.x, sun.y, sun.z);
      const t = this.u.uTerraShade.value!; shadows(g, sun.x, sun.y, sun.z, t.image.data as Uint8Array); t.needsUpdate = true;
    }
    this.eye.set(camera.position.x + origin.x, camera.position.y + origin.y, camera.position.z + origin.z);
    this.clip.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse).multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z)); this.frustum.setFromProjectionMatrix(this.clip);
    const at = this.mesh.geometry.attributes.aTile as THREE.InstancedBufferAttribute, a = at.array as Float32Array, half = g.span / 2, root = this.range.length - 1;
    let count = 0, near = NEAR;
    const visit = (level: number, c: number, r: number) => {
      const size = SMALLEST << level, x = -half + c * size, z = -half + r * size, [v, wide] = this.range[level]!, k = (r * wide + c) * 2;
      const fx = Math.max(Math.abs(x), Math.abs(x + size)), fz = Math.max(Math.abs(z), Math.abs(z + size)), nx = Math.max(x, -x - size, 0), nz = Math.max(z, -z - size, 0);
      this.box.min.set(x, Math.min(0, v[k]!) + ground - (fx * fx + fz * fz) / 12_742_000 - 60, z); this.box.max.set(x + size, Math.max(0, v[k + 1]!) + ground - (nx * nx + nz * nz) / 12_742_000, z + size);
      if (!this.frustum.intersectsBox(this.box)) return;
      if (level > 0 && this.box.distanceToPoint(this.eye) < near * size) { for (let i = 0; i < 4; i++) visit(level - 1, c * 2 + (i & 1), r * 2 + (i >> 1)); return; }
      if (count < TILES) { a[count * 3] = x; a[count * 3 + 1] = z; a[count * 3 + 2] = size; }
      count++;
    };
    // Coarser until the tiles can be afforded.
    for (;;) {
      count = 0; const wide = this.range[root]![1];
      for (let r = 0; r < wide; r++) for (let c = 0; c < wide; c++) visit(root, c, r);
      if (count <= (this.quality === 0 ? 36 : this.u.uPlace.value === 0 ? 38 : 56) || near < 0.3) break;
      near *= 0.85;
    }
    this.mesh.geometry.instanceCount = Math.min(count, TILES); at.clearUpdateRanges(); at.addUpdateRange(0, this.mesh.geometry.instanceCount * 3); at.needsUpdate = true;
  }
  setQuality(q: number) { this.quality = q; }
}
