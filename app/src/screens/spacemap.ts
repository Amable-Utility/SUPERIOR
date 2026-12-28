// The map of a flight in space, seen from straight above the plane of the path: the Earth, the Moon, the way to come.
import type { Ahead, V3 } from '../contract.ts';
import { far, h } from '../ui.ts';
import { cross, dot, len, scale, sub, unit } from '../view/math.ts';

const EARTH = 6_371_000, MOON = 1_737_400, REACH = 66.1e6;

export function spaceMap() {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Map of the path to come' }), words = h('p', { class: 'hint' });
  let shown: Ahead | null = null;
  const el = h('section', { class: 'panel spacemap', hidden: true }, canvas, words);
  function draw() {
    const w = canvas.clientWidth, H = canvas.clientHeight, k = devicePixelRatio, a = shown; if (!w || !a || a.track.length < 3) return;
    if (canvas.width !== Math.round(w * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(H * k); }
    const x = canvas.getContext('2d')!, st = getComputedStyle(document.documentElement), ink = st.getPropertyValue('--ink'), soft = st.getPropertyValue('--soft'), hot = st.getPropertyValue('--hot');
    const [, r0, m0] = a.track[0]!, home = len(sub(r0, m0)) > REACH, from = (r: V3, m: V3) => home ? r : sub(r, m);
    const first = from(r0, m0), next = from(a.track[2]![1], a.track[2]![2]), n = unit(cross(first, next)), meets = home && !!a.closest;
    // The Moon to the right when it matters, else the rocket at the top.
    const flat = (p: V3) => sub(p, scale(n, dot(p, n))), aim = unit(flat(meets ? a.track[a.track.reduce((b, t, i) => Math.abs(t[0] - a.closest![0]) < Math.abs(a.track[b]![0] - a.closest![0]) ? i : b, 0)]![2] : first)), side = cross(n, aim);
    const e1 = meets ? aim : scale(side, -1), e2 = meets ? side : aim, at = (p: V3): [number, number] => [dot(p, e1), dot(p, e2)];
    const body = home ? EARTH : MOON, path = a.track.map(t => at(from(t[1], t[2]))), moons = home && (meets || path.some(p => Math.hypot(...p) > 1e8)) ? a.track.map(t => at(t[2])) : [], all = [...path, ...moons, [-body, -body], [body, body]] as [number, number][];
    const [x0, x1, y0, y1] = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))];
    const s = Math.min((w - 36) / (x1 - x0), (H - 36) / (y1 - y0)), X = (p: number) => w / 2 + (p - (x0 + x1) / 2) * s, Y = (p: number) => H / 2 - (p - (y0 + y1) / 2) * s;
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, w, H);
    const line = (p: [number, number][], color: string, wide: number, dash: number[] = []) => { x.strokeStyle = color; x.lineWidth = wide; x.setLineDash(dash); x.beginPath(); p.forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.stroke(); x.setLineDash([]); };
    const ball = (p: [number, number], r: number, color: string, least: number) => { x.fillStyle = color; x.beginPath(); x.arc(X(p[0]), Y(p[1]), Math.max(least, r * s), 0, 7); x.fill(); };
    const name = (p: [number, number], r: number, t: string) => { x.fillStyle = soft; x.font = '12px ' + getComputedStyle(document.body).fontFamily; const wide = x.measureText(t).width, px = X(p[0]) + Math.max(4, r * s) + 6; x.fillText(t, px + wide > w - 4 ? X(p[0]) - Math.max(4, r * s) - 6 - wide : px, Y(p[1]) + 4); };
    ball([0, 0], body, home ? '#4f7fa8' : '#a9a49b', 4); if (body * s < 60) name([0, 0], body, home ? 'Earth' : 'Moon');
    if (moons.length) { line(moons, soft, 1, [3, 4]); ball(moons[0]!, MOON, '#a9a49b', 3); name(moons[0]!, MOON, 'Moon now'); if (a.closest) { const i = a.track.findIndex(t => t[0] >= a.closest![0]); if (i > 0) { ball(moons[i]!, MOON, '#a9a49b', 3); name(moons[i]!, MOON, 'Closest'); } } }
    line(path, ink, 1.5); ball(path[0]!, 0, hot, 4.5);
    const days = (t: number) => t > 86400 ? `${(t / 86400).toFixed(1)} days` : t > 3600 ? `${(t / 3600).toFixed(1)} hours` : `${Math.round(t / 60)} min`;
    words.textContent = a.hits === 'earth' ? `Reaches the ground in ${days(a.track.at(-1)![0])}.` : a.hits === 'moon' ? `Hits the Moon in ${days(a.track.at(-1)![0])}.` : a.closest && home ? `Passes ${far(a.closest[1])} above the Moon in ${days(a.closest[0])}.`  : !home && len(sub(a.track.at(-1)![1], a.track.at(-1)![2])) > REACH ? `Closest in ${days(a.closest?.[0] ?? 0)}, ${far(a.closest?.[1] ?? 0)} up. Brake there, or it flies out again.` : `Once round in ${days(a.track.at(-1)![0])}.`;
  }
  return { el, set(a: Ahead | null) { shown = a; draw(); }, draw };
}
