// The maps of a flight. In space: seen from straight above the plane of the path, with the Earth, the Moon and the way to come.
// Below that: the ground around the pad from above, or the globe once the flight goes far.
import type { Ahead, V3 } from '../contract.ts';
import { assetUrl } from '../kit.ts';
import { far, h } from '../ui.ts';
import type { FlightLog, Sample } from './timeline.ts';
import { cross, dot, len, scale, sub, unit } from '../view/math.ts';

const EARTH = 6_371_000, MOON = 1_737_400, REACH = 66.1e6;

/** A ring with four short marks: where it comes down. */
function target(c: CanvasRenderingContext2D, x: number, y: number, colour: string) {
  c.strokeStyle = colour; c.lineWidth = 1.2; c.beginPath(); c.arc(x, y, 5, 0, 7); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { c.moveTo(x + a * 3, y + b * 3); c.lineTo(x + a * 9, y + b * 9); } c.stroke();
}

/** The picture of the Earth as numbers, 2 to 1, read once. */
let earth: Promise<ImageData> | null = null;
const readEarth = () => earth ??= (async () => { const i = new Image(); i.src = assetUrl('sky/earth_day.jpg'); await i.decode(); const c = h('canvas', { width: 1024, height: 512 }), x = c.getContext('2d')!; x.drawImage(i, 0, 0, 1024, 512); return x.getImageData(0, 0, 1024, 512); })();

/** The ground from above, north up. */
export function groundMap() {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Map of the flight from above' }), words = h('p', { class: 'hint' }), el = h('div', {}, canvas, words), ball = h('canvas'); let made = '', seen: ImageData | null = null;
  const RAD = Math.PI / 180;
  function globe(size: number, lat: number, lon: number) {
    const key = [size, Math.round(lat / 2), Math.round(lon / 2)].join(); if (key === made || !seen) return; made = key; ball.width = ball.height = size;
    const c = ball.getContext('2d')!, out = c.createImageData(size, size), [sa, ca] = [Math.sin(lat * RAD), Math.cos(lat * RAD)], from = seen.data;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const x = (i + 0.5) / size * 2 - 1, y = 1 - (j + 0.5) / size * 2, r = x * x + y * y; if (r > 1) continue;
      const z = Math.sqrt(1 - r), la = Math.asin(y * ca + z * sa), lo = lon * RAD + Math.atan2(x, z * ca - y * sa), u = Math.floor(((lo / (2 * Math.PI) + 0.5) % 1 + 1) % 1 * 1024) & 1023, v = Math.min(511, Math.floor((0.5 - la / Math.PI) * 512)), p = (v * 1024 + u) * 4, q = (j * size + i) * 4, light = 0.45 + 0.65 * z;
      out.data[q] = from[p]! * light + 14; out.data[q + 1] = from[p + 1]! * light + 18; out.data[q + 2] = from[p + 2]! * light + 22; out.data[q + 3] = 255 * Math.min(1, (1 - Math.sqrt(r)) * size / 2);
    }
    c.putImageData(out, 0, 0);
  }
  function draw(log: FlightLog, plan: FlightLog | null, t: number) {
    const w = canvas.clientWidth, H = canvas.clientHeight, k = devicePixelRatio; if (!w || !H || !log.samples.length) return;
    if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(H * k); }
    const x = canvas.getContext('2d')!, st = getComputedStyle(canvas), v = (n: string) => st.getPropertyValue(n), flown = log.samples.filter(s => s.t <= t + 0.01), now = flown.at(-1) ?? log.samples[0]!, way = plan?.samples ?? [], end = plan && ['Landed', 'In the water'].includes(plan.phases.at(-1)?.name ?? '') ? way.at(-1)! : null;
    const out = Math.max(60, ...[...flown, ...way].map(s => Math.hypot(s.x, s.z)));
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, w, H); x.font = '11.5px ' + st.fontFamily; x.lineJoin = 'round';
    let at: (s: Sample) => [number, number] | null;
    if (out < 3e5) {
      // Flat, with round distances as rings.
      const R = Math.min(w, H) / 2 - 8, m = out * 1.12, ten = 10 ** Math.floor(Math.log10(m)), ring = [5, 2, 1].map(q => q * ten).find(q => q <= m)!, cx = w / 2, cy = H / 2;
      x.strokeStyle = v('--rule'); x.fillStyle = v('--soft'); x.lineWidth = 1;
      for (const q of [ring / 2, ring]) { x.beginPath(); x.arc(cx, cy, q / m * R, 0, 7); x.stroke(); }
      x.beginPath(); x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke(); x.fillText('N', cx + 5, cy - R + 9); x.fillText(far(ring), cx + 5, cy + ring / m * R - 5);
      at = s => [cx + s.x / m * R, cy + s.z / m * R];
      x.fillStyle = v('--soft'); x.fillRect(cx - 3, cy - 3, 6, 6);
    } else {
      const all = way.length ? way : [now], dir = (s: Sample) => [Math.cos(s.lat * RAD) * Math.cos(s.lon * RAD), Math.cos(s.lat * RAD) * Math.sin(s.lon * RAD), Math.sin(s.lat * RAD)] as const, mid = all.reduce((a, s) => { const d = dir(s); return [a[0]! + d[0], a[1]! + d[1], a[2]! + d[2]]; }, [0, 0, 0]);
      const lat = Math.round(Math.atan2(mid[2]!, Math.hypot(mid[0]!, mid[1]!)) / RAD / 2) * 2, lon = Math.round(Math.atan2(mid[1]!, mid[0]!) / RAD / 2) * 2, size = Math.min(w, H) - 8, R = size / 2;
      if (!seen) void readEarth().then(d => { seen = d; }, () => {}); globe(Math.round(size * Math.min(k, 1.5)), lat, lon);
      if (made) x.drawImage(ball, (w - size) / 2, (H - size) / 2, size, size); x.strokeStyle = v('--rule'); x.beginPath(); x.arc(w / 2, H / 2, R, 0, 7); x.stroke();
      const [sa, ca] = [Math.sin(lat * RAD), Math.cos(lat * RAD)];
      at = s => { const la = s.lat * RAD, d = (s.lon - lon) * RAD, z = Math.sin(la) * sa + Math.cos(la) * ca * Math.cos(d); return z < 0 ? null : [w / 2 + R * Math.cos(la) * Math.sin(d), H / 2 - R * (Math.sin(la) * ca - Math.cos(la) * sa * Math.cos(d))]; };
    }
    const line = (l: Sample[], colour: string, dash: number[]) => { x.strokeStyle = colour; x.lineWidth = 1.5; x.setLineDash(dash); x.beginPath(); let on = false, px = 0, py = 0; for (const s of l) { const p = at(s); if (!p) { on = false; continue; } if (!on) x.moveTo(...p); else if (Math.hypot(p[0] - px, p[1] - py) < 0.8 && s !== l.at(-1)) continue; else x.lineTo(...p); on = true; [px, py] = p; } x.stroke(); x.setLineDash([]); };
    line(way, v('--ink'), [3, 4]); line(flown, v('--hot'), []);
    const e = end && at(end); if (e) target(x, ...e, v('--ink'));
    const p = at(now); if (p) { x.fillStyle = v('--hot'); x.beginPath(); x.arc(...p, 4, 0, 7); x.fill(); }
    const pad = log.samples[0]!, away = (s: Sample) => { const d = (s.lon - pad.lon) * RAD, a = s.lat * RAD, b = pad.lat * RAD, flat = Math.hypot(s.x, s.z); return flat < 1e5 ? flat : 6_371_000 * Math.acos(Math.min(1, Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d))); };
    const text = `${far(away(now))} from the pad${end ? `. Expected to land at ${far(away(end))}` : ''}.`; if (words.textContent !== text) words.textContent = text;
  }
  return { el, draw };
}

/** The core walks the path in long steps, so its last point lies under the Moon's ground. Put it where the path meets the ground. */
function touch(a: Ahead): Ahead {
  if (a.hits !== 'moon' || a.track.length < 2) return a;
  const [p, q] = a.track.slice(-2) as [Ahead['track'][0], Ahead['track'][0]], from = (t: Ahead['track'][0]) => [t[1].x - t[2].x, t[1].y - t[2].y, t[1].z - t[2].z] as const, u = from(p), w = from(q), T = q[0] - p[0], h0 = Math.hypot(...u) - MOON, h1 = Math.hypot(...w) - MOON;
  const along = Math.hypot(...u.map((x, i) => x / (h0 + MOON) - w[i]! / (h1 + MOON))) * MOON / T, g = 4.9028e12 / MOON ** 2 - along ** 2 / MOON, v0 = (h1 - h0) / T + g * T / 2, root = v0 * v0 + 2 * g * Math.max(0, h0);
  const t = Math.min(T, Math.max(0, Math.abs(g) < 1e-3 || root < 0 ? T * h0 / (h0 - h1) : (v0 + Math.sqrt(root)) / g));
  const at = (t: number): Ahead['track'][0] => { const k = t / T, d = u.map((x, i) => x + (w[i]! - x) * k), s = (MOON + Math.max(0, h0 + v0 * t - g * t * t / 2)) / Math.hypot(...d), m = { x: p[2].x + (q[2].x - p[2].x) * k, y: p[2].y + (q[2].y - p[2].y) * k, z: p[2].z + (q[2].z - p[2].z) * k }; return [p[0] + t, { x: m.x + d[0]! * s, y: m.y + d[1]! * s, z: m.z + d[2]! * s }, m]; };
  return { ...a, track: [...a.track.slice(0, -1), ...[1, 2, 3, 4, 5, 6].map(i => at(t * i / 6))] };
}

export function spaceMap() {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Map of the path to come' }), words = h('p', { class: 'hint' });
  let shown: Ahead | null = null;
  const el = h('div', { hidden: true }, canvas, words); let burning = false;
  function draw() {
    const w = canvas.clientWidth, H = canvas.clientHeight, k = devicePixelRatio, a = shown; if (!w || !a || a.track.length < 2) return;
    if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(H * k); }
    const x = canvas.getContext('2d')!, st = getComputedStyle(document.documentElement), ink = st.getPropertyValue('--ink'), soft = st.getPropertyValue('--soft'), hot = st.getPropertyValue('--hot');
    const [, r0, m0] = a.track[0]!, home = len(sub(r0, m0)) > REACH, from = (r: V3, m: V3) => home ? r : sub(r, m);
    const first = from(r0, m0), later = a.track[Math.min(2, a.track.length - 1)]!, next = from(later[1], later[2]), n = unit(cross(first, next)), meets = home && !!a.closest;
    // The Moon to the right when it matters, else the rocket at the top.
    const flat = (p: V3) => sub(p, scale(n, dot(p, n))), aim = unit(flat(meets ? a.track[a.track.reduce((b, t, i) => Math.abs(t[0] - a.closest![0]) < Math.abs(a.track[b]![0] - a.closest![0]) ? i : b, 0)]![2] : first)), side = cross(n, aim);
    const e1 = meets ? aim : scale(side, -1), e2 = meets ? side : aim, at = (p: V3): [number, number] => [dot(p, e1), dot(p, e2)];
    const body = home ? EARTH : MOON, path = a.track.map(t => at(from(t[1], t[2]))), moons = home && (meets || path.some(p => Math.hypot(...p) > 1e8)) ? a.track.map(t => at(t[2])) : [], down = a.hits && Math.hypot(path.at(-1)![0] - path[0]![0], path.at(-1)![1] - path[0]![1]) < body * 0.5, foot = path.at(-1)!, room = Math.max(40, Math.hypot(foot[0] - path[0]![0], foot[1] - path[0]![1]) * 0.25);
    // Close to the end of a descent only the last stretch and the ground below it are of use.
    const all = (down ? [...path, [foot[0] - room, foot[1] - room], [foot[0] + room, foot[1] + room]] : [...path, ...moons, [-body, -body], [body, body]]) as [number, number][];
    const [x0, x1, y0, y1] = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))];
    const s = Math.min((w - 36) / (x1 - x0), (H - 36) / (y1 - y0)), X = (p: number) => w / 2 + (p - (x0 + x1) / 2) * s, Y = (p: number) => H / 2 - (p - (y0 + y1) / 2) * s;
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, w, H);
    const line = (p: [number, number][], color: string, wide: number, dash: number[] = []) => { x.strokeStyle = color; x.lineWidth = wide; x.setLineDash(dash); x.beginPath(); p.forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.stroke(); x.setLineDash([]); };
    const ball = (p: [number, number], r: number, color: string, least: number) => { x.fillStyle = color; x.beginPath(); x.arc(X(p[0]), Y(p[1]), Math.max(least, r * s), 0, 7); x.fill(); };
    const name = (p: [number, number], r: number, t: string) => { x.fillStyle = soft; x.font = '12px ' + getComputedStyle(document.body).fontFamily; const wide = x.measureText(t).width, px = X(p[0]) + Math.max(4, r * s) + 6; x.fillText(t, px + wide > w - 4 ? X(p[0]) - Math.max(4, r * s) - 6 - wide : px, Y(p[1]) + 4); };
    ball([0, 0], body, home ? '#4f7fa8' : '#6d7178', 4); if (body * s < 60) name([0, 0], body, home ? 'Earth' : 'Moon');
    if (moons.length) { line(moons, soft, 1, [3, 4]); ball(moons[0]!, MOON, '#8a8c8f', 3); name(moons[0]!, MOON, 'Moon now'); if (a.closest) { const i = a.track.findIndex(t => t[0] >= a.closest![0]); if (i > 0) { ball(moons[i]!, MOON, '#8a8c8f', 3); name(moons[i]!, MOON, 'Closest'); } } }
    line(path, ink, 1.5); ball(path[0]!, 0, hot, 4.5); if (down) target(x, X(foot[0]), Y(foot[1]), ink);
    const days = (t: number) => t > 86400 ? `${(t / 86400).toFixed(1)} days` : t > 3600 ? `${(t / 3600).toFixed(1)} hours` : t > 120 ? `${Math.round(t / 60)} min` : `${Math.round(t)} s`;
    words.textContent = a.hits && burning ? `Without the engine it would hit ${a.hits === 'moon' ? 'the Moon' : 'the ground'} in ${days(a.track.at(-1)![0])}.` : a.hits === 'earth' ? `Reaches the ground in ${days(a.track.at(-1)![0])}.` : a.hits === 'moon' ? `Hits the Moon in ${days(a.track.at(-1)![0])}.` : a.closest && home ? `Passes ${far(a.closest[1])} above the Moon in ${days(a.closest[0])}.`  : !home && len(sub(a.track.at(-1)![1], a.track.at(-1)![2])) > REACH ? `Closest in ${days(a.closest?.[0] ?? 0)}, ${far(a.closest?.[1] ?? 0)} up. Brake there, or it flies out again.` : `Once round in ${days(a.track.at(-1)![0])}.`;
  }
  return { el, /** `on`: an engine burns, so the way to come is only what would be without it. */ set(a: Ahead | null, on = false) { shown = a && touch(a); burning = on; draw(); }, draw };
}
