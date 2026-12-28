// Where the sun stands, how bright it is after its way through the air, and how much light the sky adds.
// The same numbers as in the sky's shader. Worked out only when the light changes, never per frame.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';
import { cloudGlsl, puffs } from './clouds.ts';
import { clamp, dot, smooth, unit, v } from './math.ts';

/** Sunlight before it meets the air. Every brightness in the picture is counted in this unit. */
export const SUN = 21;
export type RGB = [number, number, number];
const R = 6_371_000, HR = 8000, HM = 1200, BR: RGB = [5.8e-6, 13.5e-6, 33.1e-6], BM = 5e-6;

export type TimeOfDay = 'early' | 'morning' | 'midday' | 'evening';
export const times: [TimeOfDay, string][] = [['early', 'Early morning'], ['morning', 'Morning'], ['midday', 'Midday'], ['evening', 'Evening']];
const hour: Record<TimeOfDay, number> = { early: 6.7, morning: 9, midday: 12, evening: 17.3 };
/** Mist on the ground at that time, 1/m, before the sun has dried it. Thinner where the land is dry. */
export const mist = (t: TimeOfDay, surface: string) => (t === 'early' ? 0.0016 : t === 'morning' ? 0.00012 : 0) * (surface === 'coast' ? 1 : 0.3);
const KEY = 'superior.light.v1';
export function savedTime(): TimeOfDay { try { const t = localStorage.getItem(KEY); return times.find(x => x[0] === t)?.[0] ?? 'morning'; } catch { return 'morning'; } }
export function saveTime(t: TimeOfDay) { try { localStorage.setItem(KEY, t); } catch { /* not allowed here */ } }

/** Towards the sun (x east, y up, z south) by sun time, on a day when day and night are equally long. */
export function sunAt(latitude_deg: number, t: TimeOfDay, low = false): V3 {
  // The cliff coast is seen in the early, slanting light off the sea unless the player chooses another time.
  const a = latitude_deg * Math.PI / 180, h = ((low && t === 'morning' ? 7.5 : hour[t]) - 12) * Math.PI / 12;
  return unit(v(-Math.sin(h), Math.cos(a) * Math.cos(h), Math.sin(a) * Math.cos(h)));
}

/** Where on Earth the Sun stands highest at that time of day. It says how the whole sky is turned. */
export const sunLongitude = (longitude_deg: number, t: TimeOfDay, low = false) => longitude_deg - ((low && t === 'morning' ? 7.5 : hour[t]) - 12) * 15;

function airmass(mu: number) { const deg = Math.acos(clamp(mu, -0.05, 1)) * 180 / Math.PI; return 1 / (Math.max(mu, 0) + 0.15 * Math.max(93.9 - deg, 0.4) ** -1.253); }
/** The share of sunlight left at a height, red, green and blue. `mu` is the sine of the sun's height in the sky. */
export function sunlight(h: number, mu: number): RGB {
  h = Math.max(h, 0);
  const dip = -Math.sqrt(2 * h / R), shade = smooth(dip - 0.06, dip + 0.04, mu), m = airmass(mu);
  return BR.map(b => shade * Math.exp(-(b * HR * Math.exp(-h / HR) + BM * HM * Math.exp(-h / HM)) * m)) as RGB;
}
/** Light from the whole clear sky on level ground. */
export function skylight(h: number, mu: number): RGB {
  const out: RGB = [0, 0, 0], ups = 5, rounds = 8, steps = 10, sun = v(Math.sqrt(Math.max(0, 1 - mu * mu)), mu, 0);
  for (let i = 0; i < ups; i++) for (let j = 0; j < rounds; j++) {
    const s = Math.sqrt((i + 0.5) / ups), up = Math.sqrt(1 - s * s), a = (j + 0.5) / rounds * Math.PI * 2, d = v(s * Math.cos(a), up, s * Math.sin(a)), cs = dot(d, sun);
    const far = Math.min((60_000 - Math.min(h, 59_000)) / Math.max(up, 0.05), 6e5), ray = 0.0597 * (1 + cs * cs), haze = 0.0597 * (1 - 0.6241) * (1 + cs * cs) / (1.6241 - 1.58 * cs) ** 1.5 / 0.5;
    let sr = 0, sm = 0, last = 0;
    for (let k = 1; k <= steps; k++) {
      const e = far * (k / steps) ** 2, dt = e - last, y = h + (last + dt / 2) * up, r = Math.exp(-y / HR) * dt, m = Math.exp(-y / HM) * dt, L = sunlight(y, mu), dim = smooth(-0.1, 0.2, mu); last = e;
      for (let c = 0; c < 3; c++) out[c]! += SUN * Math.PI / (ups * rounds) * Math.exp(-(BR[c]! * (sr + r / 2) + BM * (sm + m / 2))) * (L[c]! * (BR[c]! * r * ray + BM * m * haze) + BR[c]! * r * 0.045 * dim);
      sr += r; sm += m;
    }
  }
  return out;
}

/** The air between the camera and what it looks at, for everything that is not drawn by the sky itself. */
export const air = { uAirSun: { value: new THREE.Vector3() }, uAirTo: { value: new THREE.Vector3(0, 1, 0) }, uAirUp: { value: new THREE.Vector3(0, 1, 0) }, uAirH: { value: 0 }, uAirDim: { value: 1 }, ...puffs };
/** The same scattering as in the sky, in one step instead of many. Good for the short distances at which things are seen. */
export const hazeGlsl = cloudGlsl + /* glsl */`
uniform vec3 uAirSun, uAirTo, uAirUp; uniform float uAirH, uAirDim;
vec3 haze_(vec3 col, vec3 way) {
  float t = length(way); if (t < 1.5) return col;
  float a = max(uAirH, 0.0), b = max(uAirH + dot(way, uAirUp) + t * t / 1.2742e7, 0.0), dh = b - a, cs = dot(way, uAirTo) / t;
  vec2 H = vec2(8000.0, 1200.0), lo = exp(-a / H), hi = exp(-b / H), much = (abs(dh) < 30.0 ? (lo + hi) * .5 : (lo - hi) * H / dh) * t;
  vec3 br = vec3(5.8e-6, 13.5e-6, 33.1e-6) * much.x, all = br + 5.0e-6 * much.y, T = exp(-all);
  vec3 S = uAirSun * (br * .0597 * (1.0 + cs * cs) + 5.0e-6 * much.y * .0597 * .3759 * (1.0 + cs * cs) / pow(1.6241 - 1.58 * cs, 1.5) / .5) + br * uAirDim;
  col = col * T + S * (1.0 - T) / max(all, vec3(1e-7));
  return uVol > .5 || uMist > 0.0 || uMurk > 0.0 ? veil_(col, way, uAirTo, uAirSun) : col;
}
`;

export interface Light {
  /** Strength of the sun on something that faces it, and of the sky on level ground. */
  sun: RGB; sky: RGB;
  /** How far the camera's eye opens. */
  exposure: number;
  /** How much of the light on level ground comes straight from the sun: 0 to 1. The rest is left in a shadow. */
  share: number;
  /** Light that something soft and white, like smoke, gives back. */
  white: RGB;
}
const bright = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export function lightAt(h: number, mu: number): Light {
  const sun = sunlight(h, mu).map(x => x * SUN) as RGB, sky = skylight(h, mu), s = bright(sun), k = bright(sky), level = s * Math.max(mu, 0);
  // Eyes and cameras open up when it gets darker, but not all the way: an evening still looks darker than noon.
  const seen = s * (0.35 + 0.4 * Math.max(mu, 0)) + k;
  return { sun, sky, share: level / Math.max(level + k, 1e-6), exposure: clamp(0.33 * (12.8 / Math.max(seen, 0.01)) ** 0.9 * (1 - 0.42 * smooth(2e4, 1.2e5, h)), 0.2, 2), white: sun.map((x, i) => (x * 0.6 + sky[i]!) / Math.PI) as RGB };
}
/** What to lay over a picture that is already finished, so that this share of its light is gone. */
export const veil = (share: number) => 1 - Math.max(1 - share, 0) ** (1 / 2.2);
