// Pad coordinates are metres as 64-bit numbers: x east, y up, z south. The graphics card only has 32 bits,
// so it sees positions relative to a point near the camera.
import type { Quat, V3 } from '../contract.ts';

export const v = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const add = (a: V3, b: V3, k = 1): V3 => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
export const sub = (a: V3, b: V3): V3 => add(a, b, -1);
export const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
export const scale = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1));
export const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const mix = (a: V3, b: V3, k: number): V3 => add(scale(a, 1 - k), b, k);
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function turn(q: Quat, p: V3): V3 {
  const u = { x: q.x, y: q.y, z: q.z }, t = scale(cross(u, p), 2);
  return add(add(p, t, q.w), cross(u, t));
}
/** First `b`, then `a`. */
export const times = (a: Quat, b: Quat): Quat => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
export function blend(a: Quat, b: Quat, k: number): Quat {
  const s = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z < 0 ? -k : k;
  const q = { w: a.w * (1 - k) + b.w * s, x: a.x * (1 - k) + b.x * s, y: a.y * (1 - k) + b.y * s, z: a.z * (1 - k) + b.z * s };
  const n = 1 / Math.hypot(q.w, q.x, q.y, q.z);
  return { w: q.w * n, x: q.x * n, y: q.y * n, z: q.z * n };
}

/** Turned about a unit axis, right-handed, radians. */
export const about = (p: V3, axis: V3, angle: number): V3 => add(add(scale(p, Math.cos(angle)), cross(axis, p), Math.sin(angle)), axis, dot(axis, p) * (1 - Math.cos(angle)));
/** Axes of the pad (east, up, south) in planet coordinates, row by row. */
export function padAxes(lat: number, lon: number): [V3, V3, V3] {
  const a = lat * Math.PI / 180, o = lon * Math.PI / 180, [sa, ca, so, co] = [Math.sin(a), Math.cos(a), Math.sin(o), Math.cos(o)];
  return [v(-so, co, 0), v(ca * co, ca * so, sa), v(sa * co, sa * so, -ca)];
}
/** Straight up at a place on Earth, in pad coordinates. */
export function upAt(pad: [V3, V3, V3], lat: number, lon: number): V3 {
  const u = padAxes(lat, lon)[1];
  return v(dot(pad[0], u), dot(pad[1], u), dot(pad[2], u));
}
