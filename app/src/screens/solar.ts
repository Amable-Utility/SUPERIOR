// The Sun and its planets on their real paths, to scale. Only the dots are larger than life.
import type { App } from '../main.ts';
import type { MapPlanet, V3 } from '../contract.ts';
import { h, num, short } from '../ui.ts';

const AU_KM = 149_597_870.7, SUN_MU = 1.32712e20, DAY = 86_400, FIRST = Date.UTC(2025, 2, 20, 9, 1);
const COLOUR: Record<string, string> = { Mercury: '#a39c92', Venus: '#d9c08c', Earth: '#6f9dc4', Mars: '#c0694a', Jupiter: '#cda983', Saturn: '#d8c69a', Uranus: '#9cc7cc', Neptune: '#6684c2' };

export function solarWindow(app: App, now: () => number) {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Map of the Sun and its planets' }), facts = h('dl', { class: 'facts' }), title = h('h2', {}, 'Earth'), when = h('span', {}), picks = h('div', { class: 'row picks' });
  const d = h('dialog', { class: 'wide solar', 'aria-label': 'Solar system' });
  let all: MapPlanet[] = [], rocket: V3 | null = null, picked = 'Earth', days = 0, from = 0, reach = 1.8, tilt = 0.9, turn = 0, pace = 0, last = 0, drag: [number, number] | null = null;
  const day = h('input', { type: 'range', min: '0', max: '4400', step: '1', 'aria-label': 'Days ahead', oninput: () => { days = Number(day.value); draw(); } });
  const play = h('button', { type: 'button', onclick: () => { pace = pace ? 0 : reach < 5 ? 20 : 200; play.textContent = pace ? 'Stop' : 'Play'; last = 0; if (pace) requestAnimationFrame(tick); } }, 'Play');
  const wide = h('button', { type: 'button', onclick: () => { reach = reach < 5 ? 32 : 1.8; wide.textContent = reach < 5 ? 'Show all' : 'Show inner'; draw(); } }, 'Show all');
  d.append(h('div', { class: 'row' }, title, h('span', { class: 'hint' }, when)), h('div', { class: 'split' }, canvas, h('div', {}, picks, facts)), h('div', { class: 'row' }, play, day, wide), h('p', { class: 'hint' }, 'Paths and distances are to scale. The planets are drawn larger than they are, or none could be seen.'), h('div', { class: 'row ends' }, h('button', { type: 'button', onclick: () => d.close() }, 'Close')));
  document.body.append(d);
  d.addEventListener('click', e => { if (e.target === d) d.close(); }); d.addEventListener('close', () => { pace = 0; play.textContent = 'Play'; });
  // Each path is one round in equal times, so a place on it is a matter of the date.
  const at = (p: MapPlanet): V3 => { const n = p.path_au.length - 1, k = ((days - from) / p.year_days % 1 + 1) % 1 * n, i = Math.min(Math.floor(k), n - 1), f = k - i, a = p.path_au[i]!, b = p.path_au[i + 1]!; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }; };
  let size = 1, W = 1, H = 1;
  const flat = (p: V3): [number, number] => { const x = p.x * Math.cos(turn) - p.y * Math.sin(turn), y = p.x * Math.sin(turn) + p.y * Math.cos(turn); return [W / 2 + x * size, H / 2 - (y * Math.sin(tilt) + p.z * Math.cos(tilt)) * size]; };
  function draw() {
    W = canvas.clientWidth; H = canvas.clientHeight; const k = devicePixelRatio; if (!W || !all.length) return;
    if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(W * k); canvas.height = Math.round(H * k); }
    size = Math.min(W / 2 - 10, (H / 2 - 10) / Math.max(Math.sin(tilt), .3)) / reach;
    const x = canvas.getContext('2d')!, st = getComputedStyle(document.documentElement), ink = st.getPropertyValue('--ink'), soft = st.getPropertyValue('--soft'), hot = st.getPropertyValue('--hot');
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, W, H); x.font = '12px ' + getComputedStyle(document.body).fontFamily;
    const glow = x.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, 16); glow.addColorStop(0, '#fff6df'); glow.addColorStop(.3, '#ffe2a6'); glow.addColorStop(1, '#ffe2a600'); x.fillStyle = glow; x.fillRect(W / 2 - 16, H / 2 - 16, 32, 32);
    for (const p of all) {
      const on = p.name === picked; x.strokeStyle = on ? ink : soft; x.globalAlpha = on ? .9 : .35; x.lineWidth = 1; x.beginPath(); p.path_au.forEach((q, i) => { const [a, b] = flat(q); if (i) x.lineTo(a, b); else x.moveTo(a, b); }); x.stroke(); x.globalAlpha = 1;
      const spot = at(p), away = Math.hypot(spot.x, spot.y) * size; if (away < 14 && !on) continue;
      const [a, b] = flat(spot); x.fillStyle = COLOUR[p.name]!; x.beginPath(); x.arc(a, b, p.radius_m > 2e7 ? 6 : 4, 0, 7); x.fill(); if (away > 26 || on) { x.fillStyle = on ? ink : soft; const long = x.measureText(p.name).width; x.fillText(p.name, a + 9 + long > W - 4 ? a - 9 - long : a + 9, b + 4); }
    }
    if (rocket && Math.abs(days - from) < 1) { const [a, b] = flat(rocket); x.strokeStyle = hot; x.lineWidth = 1.5; x.beginPath(); x.arc(a, b, 9, 0, 7); x.stroke(); x.fillStyle = hot; x.fillText('Your rocket', a + 12, b - 9); }
    when.textContent = new Date(FIRST + days * DAY * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); day.value = String(days); words();
  }
  function words() {
    const p = all.find(q => q.name === picked)!, s = at(p), r = Math.hypot(s.x, s.y, s.z), a = (p.closest_au + p.farthest_au) / 2, speed = Math.sqrt(SUN_MU * (2 / r - 1 / a) / (AU_KM * 1000)), km = (au: number) => `${num(au * AU_KM / 1e6, au < 2 ? 1 : 0)} million km`;
    title.textContent = p.name;
    facts.replaceChildren(...([['Speed now', `${num(speed / 1000, 2)} km/s`], ['From the Sun now', km(r)], ['Closest to the Sun', km(p.closest_au)], ['Farthest from it', km(p.farthest_au)], ['Off a circle by', num(p.roundness, 4)], ['Path tilted by', `${num(p.path_tilt_deg, 2)}°`], ['Axis tilted by', `${num(p.axis_tilt_deg, 1)}°`],
      ['One year', p.year_days > 1000 ? `${num(p.year_days / 365.25, 1)} Earth years` : `${num(p.year_days, 1)} days`], ['Turns once in', p.turn_h > 100 ? `${num(p.turn_h / 24, 1)} days` : `${num(p.turn_h, 2)} hours`], ['Radius', `${num(p.radius_m / 1000)} km`], ['Gravity', `${short(p.gravity_m_s2)} m/s²`]] as [string, string][]).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  }
  const pick = (name: string) => { picked = name; const p = all.find(q => q.name === name)!; if (p.farthest_au > reach) { reach = 32; wide.textContent = 'Show inner'; } for (const b of picks.children) b.setAttribute('aria-pressed', String(b.textContent === name)); draw(); };
  function tick(t: number) { if (!pace || !d.open) return; if (last) { days = Math.min(days + pace * (t - last) / 1000, 4400); if (days >= 4400) { pace = 0; play.textContent = 'Play'; } draw(); } last = t; if (pace) requestAnimationFrame(tick); }
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (!drag) return; turn += (e.clientX - drag[0]) * .006; tilt = Math.min(Math.PI / 2, Math.max(.12, tilt + (e.clientY - drag[1]) * .005)); drag = [e.clientX, e.clientY]; draw(); });
  for (const end of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(end, () => { drag = null; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); reach = Math.min(40, Math.max(.4, reach * Math.exp(e.deltaY * .0012))); wide.textContent = reach < 5 ? 'Show all' : 'Show inner'; draw(); }, { passive: false });
  addEventListener('resize', () => { if (d.open) draw(); });
  return { async open() {
    days = from = now() / DAY; [all, rocket] = await Promise.all([app.core.solarSystem(days), days > 0 ? app.core.onMap('live').catch(() => null) : null]);
    picks.replaceChildren(...all.map(p => h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => pick(p.name) }, p.name))); d.showModal(); pick(picked);
  } };
}
