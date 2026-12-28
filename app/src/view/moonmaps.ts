// The maps of the Moon. Its measured colour and heights (see tools/moon.py), shared by the Moon in the sky and the
// ground close by; and height maps made from numbers for what is finer than those: one of craters (used from 16 km to
// 23 m across a tile) and one of clods and pebbles (5 m and less). Both repeat without a seam. Each point holds its height, its two slopes and how
// much paler or darker its dust is; the graphics card and this file read the same numbers.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { dice } from '../field.ts';
import { assetUrl } from '../kit.ts';

const MOON_R = 1_737_400;
export interface Measured { bright: THREE.DataTexture; colour: THREE.Texture; /** Height over the ball, m, and its slope to the east and north. North row first. */ high: THREE.DataTexture; height: (d: V3) => number }
/** Where the maps are read, for both shaders: by the way from the Moon's middle, in its own axes. */
export const moonGlsl = /* glsl */`
uniform sampler2D uColour, uHigh, uBright;
/** The brightness map laid \`km\` to a tile. */
float laid_(vec3 p, float km, float wide) {
  vec3 q = p * (${MOON_R / 1000} / km), a = abs(p); a *= a; a *= a; a = max(a / (a.x + a.y + a.z) - .2, 0.0); a /= a.x + a.y + a.z;
  float lod = log2(max(wide * 1024.0 / (km * 1000.0), 1.0));
  return (a.x > 0.0 ? a.x * textureLod(uBright, q.yz, lod).r : 0.0) + (a.y > 0.0 ? a.y * textureLod(uBright, q.zx, lod).r : 0.0) + (a.z > 0.0 ? a.z * textureLod(uBright, q.xy, lod).r : 0.0);
}
vec2 plain_(vec3 d) { return vec2(atan(d.x, d.z) / 6.2831853 + .5, .5 - asin(clamp(d.y, -1.0, 1.0)) / 3.1415927); }
/** How light the ground is against the mean, from the colour map; \`wide\`: how much of the ground one point covers, m. */
float shade_(vec3 d, float wide) {
  vec2 q = plain_(d); float t = dot(textureLod(uColour, vec2(q.x, 1.0 - q.y), log2(max(wide / 2665.0, 1.0))).rgb, vec3(.3333)) / .27;
  // Dark seas against bright highland; towards the poles the picture is stretched and pale, and the soil's own tone takes over.
  t = mix(clamp(pow(t, 1.3), .25, 2.2), 1.0, .8 * smoothstep(.91, .98, abs(d.y)));
  // Young craters and their rays, at two sizes, each on the three planes turned its own way.
  float young = 1.15 * laid_(mat3(.36, .48, -.8, -.8, .60, .0, .48, .64, .60) * d, 190.0, wide) + .8 * laid_(mat3(.80, -.36, .48, .48, .86, -.16, -.36, .36, .86) * d, 41.0, wide);
  return t * clamp(1.0 + young, .7, 2.1);
}
/** Height and slopes, from the measured map. */
vec3 measured_(vec3 d, float wide) { return textureLod(uHigh, plain_(d), log2(max(wide / 3790.0, 1.0))).rgb; }
/** The slope of the measured land as a vector along the ground. */
vec3 rise_(vec3 d, vec3 m) { vec3 east = normalize(vec3(d.z, 0.0, -d.x + 1e-6)); return east * m.y + cross(d, east) * m.z; }
`;
export let measured: Measured | null = null;
let asked: Promise<Measured> | null = null;
export function loadMeasured(): Promise<Measured> {
  return asked ??= read().then(m => measured = m, e => { asked = null; throw e; });
}
async function read(): Promise<Measured> {
  const [colour, blob] = await Promise.all([new THREE.TextureLoader().loadAsync(assetUrl('sky/moon_colour.webp')), fetch(assetUrl('sky/moon_height.webp')).then(r => r.blob())]);
  colour.colorSpace = THREE.SRGBColorSpace; colour.anisotropy = 4; colour.wrapS = THREE.RepeatWrapping;
  // The two bytes of a height must arrive as they are.
  const img = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), w = img.width, h = img.height;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0);
  const raw = g.getImageData(0, 0, w, h).data, z = new Float32Array(w * h), data = new Uint16Array(w * h * 4), half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < z.length; i++) z[i] = (raw[i * 4]! * 256 + raw[i * 4 + 1]!) / 2 - 10_000;
  const north = Math.PI * MOON_R / h;
  for (let y = 0; y < h; y++) {
    const east = 2 * Math.PI * MOON_R / w * Math.max(Math.cos((0.5 - (y + 0.5) / h) * Math.PI), 0.05);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      data[i * 4] = half(z[i]!); data[i * 4 + 1] = half((z[y * w + (x + 1) % w]! - z[y * w + (x + w - 1) % w]!) / (2 * east));
      data[i * 4 + 2] = half((z[Math.max(y - 1, 0) * w + x]! - z[Math.min(y + 1, h - 1) * w + x]!) / (2 * north));
    }
  }
  const high = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  high.wrapS = THREE.RepeatWrapping; high.magFilter = THREE.LinearFilter; high.minFilter = THREE.LinearMipmapLinearFilter; high.generateMipmaps = true; high.needsUpdate = true;
  const height = (d: V3) => {
    const u = (Math.atan2(d.x, d.z) / (2 * Math.PI) + 0.5) * w - 0.5, v = (0.5 - Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI) * h - 0.5;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, a = (i + w) % w, b = (i + 1) % w, p = Math.max(0, Math.min(h - 1, j)) * w, q = Math.max(0, Math.min(h - 1, j + 1)) * w;
    return (z[p + a]! * (1 - fu) + z[p + b]! * fu) * (1 - fv) + (z[q + a]! * (1 - fu) + z[q + b]! * fu) * fv;
  };
  return { colour, high, height, bright: brightness(1024) };
}

export interface HeightMap { size: number; /** Heights in tile widths. */ high: Float32Array; texture: THREE.DataTexture }

/** Smooth random numbers that repeat over the tile, `n` to a side. */
function noise(size: number, n: number, rnd: () => number, add: (i: number, v: number) => void) {
  const g = Float32Array.from({ length: n * n }, () => rnd() * 2 - 1);
  for (let y = 0; y < size; y++) {
    const fy = y / size * n, j = Math.floor(fy), v = (fy - j) * (fy - j) * (3 - 2 * (fy - j)), a = j % n * n, b = (j + 1) % n * n;
    for (let x = 0; x < size; x++) {
      const fx = x / size * n, i = Math.floor(fx), u = (fx - i) * (fx - i) * (3 - 2 * (fx - i)), k = (i + 1) % n;
      add(y * size + x, (g[a + i % n]! * (1 - u) + g[a + k]! * u) * (1 - v) + (g[b + i % n]! * (1 - u) + g[b + k]! * u) * v);
    }
  }
}

/** Every point within `reach` of a middle, repeating at the edges: its index and how far off it is, in units of `r`. */
function around(size: number, cx: number, cy: number, r: number, reach: number, each: (i: number, q: number, way: number) => void) {
  const R = r * reach, y0 = Math.floor(cy - R), y1 = Math.ceil(cy + R);
  for (let y = y0; y <= y1; y++) for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x++) {
    const q = Math.hypot(x - cx, y - cy) / r; if (q < reach) each(((y % size + size) % size) * size + (x % size + size) % size, q, Math.atan2(y - cy, x - cx));
  }
}
const step = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Craters by the power law of the real ones (twice as small, four times as many), old ones first and worn flat. */
function craters(size: number): [Float32Array, Float32Array] {
  const h = new Float32Array(size * size), pale = new Float32Array(size * size), rnd = dice(7741);
  // Low ground and high, and wrinkles.
  for (const [n, a] of [[3, 0.006], [7, 0.003], [17, 0.0011], [41, 0.0005], [113, 0.00018], [271, 0.00007]] as const) noise(size, n, rnd, (i, v) => { h[i]! += v * a; });
  noise(size, 9, rnd, (i, v) => { h[i]! += 0.0016 * (1 - Math.abs(v)) ** 6; });
  const low = 5 / size, big = 0.22, count = Math.round(0.13 / (low * low));
  // Sizes from the law, ages at random; the oldest are stamped first.
  const all = Array.from({ length: count }, () => ({ D: Math.min(big, low / Math.sqrt(1 - rnd() * (1 - (low / big) ** 2))), age: rnd() ** 0.55, x: rnd() * size, y: rnd() * size, turn: rnd() * 6.283, lumps: rnd() }));
  for (let i = 0; i < 5; i++) all.push({ D: big * (0.55 + rnd() * 0.5), age: 0.55 + rnd() * 0.4, x: rnd() * size, y: rnd() * size, turn: rnd() * 6.283, lumps: rnd() });
  all.sort((a, b) => b.age - a.age);
  for (const c of all) {
    const r = c.D * size / 2, fresh = 1 - step(0.04, 0.2, c.age), deep = c.D * 0.2 * (1 - 0.82 * c.age), rim = c.D * 0.042 * (1 - 0.75 * c.age), large = c.D > 0.07;
    let ground = 0, n = 0; around(size, c.x, c.y, r, 0.8, i => { ground += h[i]!; n++; }); ground = n ? ground / n : h[Math.floor(c.y) * size + Math.floor(c.x)]!;
    around(size, c.x, c.y, r, 2.4, (i, q0, way) => {
      // No rim is a true circle.
      const q = q0 * (1 + 0.05 * Math.sin(way * 3 + c.turn) + 0.035 * Math.sin(way * 7 + c.turn * 4) + 0.02 * Math.sin(way * 17 + c.lumps * 40));
      let z: number;
      if (q < 1) {
        const bowl = large ? step(0.55, 1, q) : q * q * (0.6 + 0.4 * q);
        z = -deep * (large ? 0.72 : 1) + (deep * (large ? 0.72 : 1) + rim) * bowl;
        // Big ones have a flat floor, a peak in the middle and walls that slid down in steps.
        if (large) { if (q > 0.55) z += deep * 0.11 * Math.sin((q - 0.55) * 31 + Math.sin(way * 5 + c.turn) * 1.5) * step(0.55, 0.68, q) * step(1, 0.9, q) * (1 - c.age); z += deep * 0.5 * Math.exp(-((q / 0.17) ** 2)) * (0.7 + 0.3 * Math.sin(way * 4 + c.turn)) * (1 - 0.7 * c.age); }
      } else z = rim * q ** -3.2 * step(2.4, 1.5, q) * (1 + 0.35 * fresh * Math.sin(way * 23 + q * 9 + c.turn));
      // Inside, what was there before is gone.
      const wipe = step(1.35, 0.85, q);
      h[i] = h[i]! + (ground - h[i]!) * wipe * 0.85 + z;
      if (fresh > 0) {
        const ray = 0.5 + 0.5 * Math.sin(way * 11 + c.turn * 3) * Math.sin(way * 5 + c.turn);
        pale[i] = pale[i]! + fresh * (q < 1 ? 0.35 * step(0.3, 0.95, q) + 0.1 : 0.55 * Math.exp(-(q - 1) * 2.2) + 0.3 * ray * ray * step(2.4, 1.2, q));
      } else pale[i] = pale[i]! * (1 - wipe * 0.5) + (q < 0.7 ? -0.04 * c.age : 0);
    });
  }
  return [h, pale];
}

/** Soil: clods and pebbles half sunk in dust, and pits of the smallest strikes. */
function soil(size: number): [Float32Array, Float32Array] {
  const h = new Float32Array(size * size), pale = new Float32Array(size * size), rnd = dice(1009);
  for (const [n, a] of [[6, 0.006], [15, 0.003], [37, 0.0017], [89, 0.0008], [211, 0.0004]] as const) noise(size, n, rnd, (i, v) => { h[i]! += v * a; });
  const low = 3 / size, big = 0.1, pick = () => Math.min(big, low / Math.sqrt(1 - rnd() * (1 - (low / big) ** 2)));
  for (let k = 0; k < 420; k++) { const D = pick() * 1.6, r = D * size / 2; around(size, rnd() * size, rnd() * size, r, 1.6, (i, q) => { h[i]! += D * 0.09 * (q < 1 ? -1 + 1.3 * q * q : 0.3 * step(1.6, 1, q)); }); }
  for (let k = 0; k < Math.round(0.05 / (low * low)); k++) {
    const D = pick(), r = D * size / 2, tall = D * (0.16 + 0.22 * rnd()), tone = (rnd() - 0.4) * 0.5, turn = rnd() * 6.283, long = 0.75 + rnd() * 0.5;
    around(size, rnd() * size, rnd() * size, r, 1.4, (i, q0, way) => {
      const q = q0 * (1 + 0.22 * Math.sin(way * 2 + turn) * (long - 0.75) * 2 + 0.12 * Math.sin(way * 5 + turn * 3)); if (q >= 1) return;
      h[i] = Math.max(h[i]!, h[i]! * 0.4 + tall * Math.sqrt(1 - q * q) * (1 + 0.18 * Math.sin(way * 3 + q * 7 + turn)));
      pale[i] = tone * (1 - q * q);
    });
  }
  return [h, pale];
}

/** Where young strikes have laid bright dust: craters with rays, and a speckle of small ones. 0 changes nothing. */
function brightness(size: number): THREE.DataTexture {
  const v = new Float32Array(size * size), rnd = dice(5167);
  noise(size, 11, rnd, (i, x) => { v[i]! += x * 0.06; }); noise(size, 47, rnd, (i, x) => { v[i]! += x * 0.05; });
  for (let k = 0; k < 11; k++) {
    const r = size * (0.004 + 0.012 * rnd() ** 2), strength = 0.5 + 0.5 * rnd(), rays = Array.from({ length: 9 + Math.floor(rnd() * 8) }, () => ({ way: rnd() * 6.283 - 3.1416, wide: 0.03 + 0.09 * rnd(), far: 4 + 14 * rnd() ** 2 })), grain = rnd() * 40;
    around(size, rnd() * size, rnd() * size, r, 18, (i, q, way) => {
      // Dark floor, bright wall, a halo that fades, and streaks that run far out, broken along their length.
      let x = q < 1 ? 0.25 + 0.6 * step(0.4, 0.95, q) : 0.75 * Math.exp(-(q - 1) * 0.9);
      if (q > 1) for (const l of rays) { const off = Math.abs(((way - l.way + 9.4248) % 6.2832) - 3.1416); if (off < l.wide * 2) x += 0.55 * Math.exp(-((off / l.wide) ** 2)) * step(l.far, l.far * 0.3, q) * (0.65 + 0.35 * Math.sin(q * 3.1 + grain)); }
      v[i]! += x * strength * step(18, 12, q);
    });
  }
  for (let k = 0; k < 1500; k++) { const r = 1 + 3 * rnd() ** 4, strength = 0.12 + 0.55 * rnd() ** 2; around(size, rnd() * size, rnd() * size, r, 2.5, (i, q) => { v[i]! += strength * Math.exp(-q * q); }); }
  let mean = 0; for (const x of v) mean += x; mean /= v.length;
  const data = new Uint16Array(size * size); for (let i = 0; i < v.length; i++) data[i] = THREE.DataUtils.toHalfFloat(Math.min(v[i]! - mean, 1.4));
  const t = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

function pack(size: number, [h, pale]: [Float32Array, Float32Array]): HeightMap {
  let mean = 0; for (const v of h) mean += v; mean /= h.length; for (let i = 0; i < h.length; i++) h[i]! -= mean;
  const data = new Uint16Array(size * size * 4), half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, l = y * size + (x + size - 1) % size, r = y * size + (x + 1) % size, d = (y + size - 1) % size * size + x, u = (y + 1) % size * size + x;
    data[i * 4] = half(h[i]!); data[i * 4 + 1] = half((h[r]! - h[l]!) * size / 2); data[i * 4 + 2] = half((h[u]! - h[d]!) * size / 2); data[i * 4 + 3] = half(Math.max(-0.5, Math.min(1, pale[i]!)));
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.anisotropy = 2; texture.needsUpdate = true;
  return { size, high: h, texture };
}

/** The two maps, made when the Moon first comes near. */
let made: [HeightMap, HeightMap] | null = null;
export function moonMaps(): [HeightMap, HeightMap] { return made ??= [pack(1024, craters(1024)), pack(512, soil(512))]; }

/** The height at a point of the tile (in tiles), as the graphics card reads it at the finest level. */
export function heightAt(m: HeightMap, u: number, v: number): number {
  const n = m.size, x = u * n - 0.5, y = v * n - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, a = (i % n + n) % n, b = (a + 1) % n, c = (j % n + n) % n * n, d = ((j + 1) % n + n) % n * n, h = m.high;
  return (h[c + a]! * (1 - fx) + h[c + b]! * fx) * (1 - fy) + (h[d + a]! * (1 - fx) + h[d + b]! * fx) * fy;
}
