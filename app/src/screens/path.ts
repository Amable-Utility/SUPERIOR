// Path: say where to go, let the core estimate the curve, then shape it by hand. Every change is test-flown.
import { rulesWindow } from './rules.ts';
import { weatherWindow } from './tables.ts';
import type { Start, Gusts, Estimate, Path, Wind } from '../contract.ts';
import type { App } from '../main.ts';
import { timePick } from './time.ts';
import { sites } from '../kit.ts';
import { choice, far, h, num, short, clock } from '../ui.ts';
import { cleanProgram } from '../rules.ts';
import { flyTest, request, type TestFlight } from '../flight.ts';

type P = [number, number];
type Tool = 'move' | 'lasso' | 'draw';
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/** Fewest points that keep a hand-drawn line's shape, in screen pixels. */
export function thin(line: P[], slack: number): P[] {
  if (line.length < 3) return line;
  const [a, b] = [line[0]!, line.at(-1)!], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let worst = 0, at = 0;
  line.forEach((p, i) => { const e = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / d; if (e > worst) { worst = e; at = i; } });
  return worst <= slack ? [a, b] : [...thin(line.slice(0, at + 1), slack).slice(0, -1), ...thin(line.slice(at), slack)];
}
export function insideLoop(p: P, loop: P[]): boolean {
  let c = false;
  loop.forEach((a, i) => { const b = loop[(i || loop.length) - 1]!; if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; });
  return c;
}

export function pathScreen(app: App, root: HTMLElement) {
  const { store, core, view } = app;
  let tool: Tool = 'move', curve: P[] = [], test: TestFlight | null = null, est: Estimate | null = null;
  let chosen = new Set<number>(), stroke: P[] | null = null, box = { x0: 0, x1: 1, y0: 0, y1: 1 }, ownView = false, run = 0, drag: Path | null = null;

  // ---- settings ----
  const goal = choice<'orbit' | 'height'>('Aim', [['orbit', 'Orbit'], ['height', 'Up and down']], aim => void store.edit('the aim', d => { d.goal = aim === 'orbit' ? { aim, height_m: Math.max(d.goal.height_m, 160_000) } : { aim, height_m: d.goal.height_m }; }).then(guess));
  const field = (id: string, label: string, unit: string, attrs: object, set: (x: number) => void) => {
    const i = h('input', { type: 'number', id, ...attrs, onchange: () => { const x = Number(i.value); if (i.value !== '' && Number.isFinite(x)) set(Math.min(Number(i.max), Math.max(Number(i.min), x))); refresh(); } });
    return { i, el: h('label', { class: 'field', for: id }, h('span', {}, label), i, h('em', {}, unit)) };
  };
  /** Any lower and the air drags it down within hours, or at once. */
  const lowest = (km: number) => { if (km < 150) app.say('An orbit needs at least 150 km, to stay clear of the air.'); return Math.max(km, 150) * 1000; };
  const height = field('goal-height', 'Height', 'km', { min: 1, max: 2000, step: 5 }, x => void store.edit('the height', d => { d.goal = { aim: d.goal.aim, height_m: d.goal.aim === 'orbit' ? lowest(x) : x * 1000 }; }).then(guess));
  const head = field('heading', 'Compass heading', '°', { min: 0, max: 360, step: 0.1 }, x => void store.edit('the heading', d => { d.azimuth_deg = x; }).then(guess));
  const toMoon = h('button', { type: 'button', title: 'Turn the launch so that the orbit leads past the Moon. From any other orbit the way there costs far more.', onclick: async () => {
    const to = await app.core.moonHeading(request(app).site); if (to === null) return;
    await store.edit('the heading', d => { d.azimuth_deg = Math.round(to * 10) / 10; if (d.goal.aim !== 'orbit') d.goal = { aim: 'orbit', height_m: 190_000 }; }); void guess(); app.say('Heading set for the Moon. In orbit, choose “Fly on”, then “To the Moon”.');
  } }, 'To the Moon');
  const moonHint = h('p', { class: 'hint' }, 'Going to the Moon? Press this before the launch.');
  const limit = field('crew-limit', 'Most g allowed', 'g', { min: 1.5, max: 20, step: 0.5 }, x => void store.edit('the g limit', d => { d.limit_g = x; }).then(guess));
  const noLimit = h('input', { type: 'checkbox', id: 'no-limit', onchange: () => void store.edit('the g limit', d => { d.limit_g = noLimit.checked ? null : 4; }).then(guess) });
  const rail = field('rail', 'Angle of the launch rail', '° (90 is straight up)', { min: 60, max: 90, step: 0.5 }, x => void store.edit('the launch rail', d => { d.rail_elevation_deg = x; }).then(fly));
  // In the air there is no rail to lean on: any direction will do.
  const from = h('select', { id: 'start-from', onchange: () => void setStart(from.value === 'air' ? { at: 'air', height_m: 10_000, speed_m_s: 200 } : from.value === 'pad' ? null : { at: from.value as 'moon_orbit', height_m: from.value === 'moon_orbit' ? 100_000 : 300_000 }) }, h('option', { value: 'pad' }, 'the launch pad'), h('option', { value: 'air' }, 'an aircraft in the air'), h('option', { value: 'earth_orbit' }, 'an orbit round the Earth'), h('option', { value: 'moon_orbit' }, 'an orbit round the Moon'));
  const orbit = field('start-orbit', 'Height of the orbit', 'km', { min: 10, max: 20000, step: 10 }, x => void setStart({ at: from.value as 'moon_orbit', height_m: x * 1000 }));
  const fromHigh = field('start-height', 'Let go at', 'm above the site', { min: 10, max: 60000, step: 100 }, x => void setStart({ ...airStart(), height_m: x })), fromFast = field('start-speed', 'Flying at', 'm/s', { min: 0, max: 1500, step: 5 }, x => void setStart({ ...airStart(), speed_m_s: x }));
  const airStart = () => store.design.program!.start as Start & { at: 'air' };
  const setStart = (start: Start | null) => store.edit('the start', d => { const p = cleanProgram({ ...d.program, start }); if (p) d.program = p; else delete d.program; if (!start) d.rail_elevation_deg = Math.max(60, d.rail_elevation_deg); }).then(refresh).then(fly);
  const fromRow = h('label', { class: 'field', for: 'start-from' }, h('span', {}, 'It starts from'), from);
  const rules = rulesWindow(app, () => void refresh().then(fly)), ownRules = h('button', { type: 'button', class: 'wide', onclick: () => rules.open() }, 'Control rules');
  const site = h('select', { id: 'site', onchange: () => void store.edit('the launch site', d => { d.site = site.value; }).then(guess) }, sites.map(s => h('option', { value: s.id }, s.name)));
  const wind = h('select', { id: 'wind', onchange: () => void store.edit('the wind', d => { d.wind = wind.value as Wind; }).then(guess) }, ([['calm', 'No wind'], ['light', 'Light wind'], ['jet_stream', 'Strong wind up high']] as const).map(([v, t]) => h('option', { value: v }, t)));
  const gusts = h('select', { id: 'gusts', onchange: () => void store.edit('the gusts', d => { d.gusts = gusts.value as Gusts; }).then(fly) }, ([['none', 'None'], ['light', 'Light'], ['moderate', 'Moderate'], ['severe', 'Severe']] as const).map(([v, t]) => h('option', { value: v }, t)));
  const weather = weatherWindow(app, () => void guess()), realDay = h('button', { type: 'button', onclick: () => weather.open() }, 'Real weather');
  const otherDay = h('button', { type: 'button', onclick: () => void store.edit('the gusts', d => { d.gust_seed = 1 + Math.floor(Math.random() * 1e6); }).then(fly) }, 'Other gusts');
  const day = timePick(app.view);
  const again = h('button', { type: 'button', class: 'wide', onclick: () => void guess() }, 'Estimate the path again');
  const steerOnly = h('div', { class: 'group' }, goal.el, height.el, limit.el, h('label', { class: 'check', for: 'no-limit' }, noLimit, 'No limit'), again);
  const result = h('div', { class: 'result', role: 'status' });
  const settings = h('div', { class: 'plan' }, result, steerOnly, h('div', { class: 'group' }, fromRow, fromHigh.el, fromFast.el, orbit.el, rail.el, h('div', { class: 'heading' }, head.el, toMoon), moonHint,
    h('label', { class: 'field', for: 'site' }, h('span', {}, 'Launch from'), site), h('div', { class: 'field gusts' }, h('span', {}, 'Wind'), wind, realDay), h('div', { class: 'field gusts' }, h('span', {}, 'Gusts'), gusts, otherDay), h('label', { class: 'field', for: day.id }, h('span', {}, 'Time of day'), day), ownRules));

  // ---- the chart ----
  const canvas = h('canvas', { tabindex: 0, 'aria-label': 'Flight path: distance across, height up. Drag the points to shape it.' });
  const hint = h('p', { class: 'hint' });
  const tools = choice<Tool>('Tool', [['move', 'Move points'], ['lasso', 'Lasso'], ['draw', 'Draw by hand']], t => { tool = t; tools.set(t); chosen.clear(); say(); draw(); });
  tools.set('move');
  const zoom = choice<'all' | 'start'>('Zoom', [['all', 'Whole flight'], ['start', 'First minutes']], z => { ownView = z === 'start'; if (z === 'start') box = nearPad(); else fit(); zoom.set(z); draw(); });
  zoom.set('all');
  const bin = h('button', { type: 'button', class: 'tool', onclick: () => remove() }, 'Delete point');
  const chart = h('div', { class: 'chart' }, h('div', { class: 'bar' }, tools.el, bin, zoom.el), canvas, hint), dock = h('section', { class: 'panel dock', 'aria-label': 'Flight path' }, chart, settings);
  root.append(dock);
  const fitPanels = () => { if (innerWidth > 640) { view.setInsets({ left: 0, right: 0, top: 60, bottom: innerHeight - dock.getBoundingClientRect().top }); view.frame(); } };
  const say = () => { hint.textContent = !store.facts?.steers ? 'This rocket has no steering, so its path follows from the lean of the rail and the wind. The line shows where it goes.' : { move: 'Drag a point. Double-click the line to add one. Drag the background to pan, scroll to zoom.', lasso: 'Draw a loop around some points, then drag any of them to move the group.', draw: 'Draw a new stretch of path. It replaces the part of the line between its two ends.' }[tool]; };

  const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight, l: 58, r: 16, t: 14, b: 34 });
  const toX = (x: number) => { const s = size(); return s.l + (x - box.x0) / (box.x1 - box.x0) * (s.w - s.l - s.r); };
  const toY = (y: number) => { const s = size(); return s.h - s.b - (y - box.y0) / (box.y1 - box.y0) * (s.h - s.t - s.b); };
  const px = (p: P): P => [toX(p[0]), toY(p[1])];
  const back = (x: number, y: number): P => { const s = size(); return [box.x0 + (x - s.l) / (s.w - s.l - s.r) * (box.x1 - box.x0), box.y0 + (s.h - s.b - y) / (s.h - s.t - s.b) * (box.y1 - box.y0)]; };
  const path = () => drag ?? (store.facts?.steers ? store.design.path : null);

  function fit() {
    const all = [...curve, ...(test?.track.map(t => [t[0], t[1]] as P) ?? [])];
    const x1 = Math.max(100, ...all.map(p => p[0])), y1 = Math.max(100, ...all.map(p => p[1]));
    box = { x0: -x1 * 0.02, x1: x1 * 1.05, y0: 0, y1: y1 * 1.14 };
  }
  function nearPad() { const top = Math.min(60_000, Math.max(...(test?.track.map(t => t[1]) ?? [60_000])) * 1.1); return { x0: -top * 0.04, x1: top * 1.3, y0: 0, y1: top }; }

  function draw() {
    const s = size(); if (!s.w || root.hidden) return;
    const k = devicePixelRatio, c = canvas.getContext('2d')!;
    if (canvas.width !== Math.round(s.w * k)) canvas.width = Math.round(s.w * k);
    if (canvas.height !== Math.round(s.h * k)) canvas.height = Math.round(s.h * k);
    c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, s.w, s.h);
    const ink = css('--ink'), soft = css('--soft'), rule = css('--rule'), hot = css('--hot');
    c.font = '400 13px Barlow, sans-serif'; c.lineWidth = 1;
    const step = (span: number, n: number) => { const r = span / n, p = 10 ** Math.floor(Math.log10(r)); return [1, 2, 5, 10].map(m => m * p).find(m => m >= r)!; };
    const sx = step(box.x1 - box.x0, Math.max(3, s.w / 130)), sy = step(box.y1 - box.y0, Math.max(3, s.h / 70)), km = (m: number, st: number) => num(m / 1000, st < 1000 ? 1 : 0);
    c.strokeStyle = rule; c.fillStyle = soft; c.textAlign = 'center';
    for (let x = Math.ceil(box.x0 / sx) * sx + 0; x <= box.x1; x += sx) { const X = toX(x); c.beginPath(); c.moveTo(X, s.t); c.lineTo(X, s.h - s.b); c.stroke(); c.fillText(km(Math.round(x) || 0, sx), X, s.h - s.b + 18); }
    c.textAlign = 'right';
    for (let y = Math.max(0, Math.ceil(box.y0 / sy) * sy); y <= box.y1; y += sy) { const Y = toY(y); c.beginPath(); c.moveTo(s.l, Y); c.lineTo(s.w - s.r, Y); c.stroke(); c.fillText(km(y, sy), s.l - 8, Y + 4); }
    c.textAlign = 'left'; c.fillText('Height, km', s.l + 6, s.t + 12); c.textAlign = 'right'; c.fillText('Distance along the ground, km', s.w - s.r - 4, s.h - s.b - 8);
    c.save(); c.beginPath(); c.rect(s.l - 6, s.t, s.w - s.l - s.r + 12, s.h - s.t - s.b + 6); c.clip();
    if (box.y1 > 100_000) { c.strokeStyle = soft; c.setLineDash([2, 5]); c.beginPath(); c.moveTo(s.l, toY(1e5)); c.lineTo(s.w - s.r, toY(1e5)); c.stroke(); c.setLineDash([]); c.textAlign = 'right'; c.fillStyle = soft; c.fillText('Edge of space', s.w - s.r - 6, toY(1e5) - 6); }
    const line = (pts: P[]) => { c.beginPath(); pts.forEach((p, i) => { const [x, y] = px(p); if (i) c.lineTo(x, y); else c.moveTo(x, y); }); c.stroke(); };
    c.lineJoin = 'round';
    if (test) { c.strokeStyle = hot; c.lineWidth = 3.5; c.globalAlpha = 0.9; line(test.track.map(t => [t[0], t[1]])); c.globalAlpha = 1; }
    const p = path();
    if (p && curve.length) {
      c.strokeStyle = ink; c.lineWidth = 2; line(curve);
      p.points.forEach((q, i) => { const [x, y] = px(q), on = chosen.has(i); c.beginPath(); c.arc(x, y, i ? (on ? 8 : 6) : 4, 0, 7); c.fillStyle = on ? hot : '#26303b'; c.fill(); c.lineWidth = 2; c.strokeStyle = ink; c.stroke(); });
    }
    if (test) for (const m of test.marks) {
      const [x, y] = px([m.at[0], m.at[1]]); c.fillStyle = hot; c.fillRect(x - 3.5, y - 3.5, 7, 7);
    }
    if (stroke) { c.strokeStyle = hot; c.lineWidth = 2; c.setLineDash(tool === 'lasso' ? [5, 4] : []); c.beginPath(); stroke.forEach((q, i) => i ? c.lineTo(...q) : c.moveTo(...q)); if (tool === 'lasso') { c.closePath(); c.globalAlpha = 0.12; c.fillStyle = hot; c.fill(); c.globalAlpha = 1; } c.stroke(); c.setLineDash([]); }
    c.restore();
  }

  // ---- shaping ----
  const spot = (e: PointerEvent | MouseEvent): P => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const gap = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const pointAt = (q: P) => { const pts = path()?.points ?? []; let best = -1, d = 16; pts.forEach((p, i) => { const g = gap(px(p), q); if (i && g < d) { d = g; best = i; } }); return best; };
  /** Place along the line nearest to a spot on the page: 2.5 is halfway between points 2 and 3. */
  const along = (q: P) => { let best = 0, d = Infinity; curve.forEach((p, i) => { const g = gap(px(p), q); if (g < d) { d = g; best = i; } }); return { at: best / 40, d }; };
  const legal = (pts: P[]): P[] => { const out: P[] = [[0, 0]]; for (const p of pts.slice(1)) { const q: P = [p[0], Math.max(p[1], 1)]; if (gap(q, out.at(-1)!) >= 2) out.push(q); } return out; };
  const reshape = async (pts: P[]) => { const p = store.design.path; if (!p) return; const next = { ...p, points: pts }; drag = next; try { curve = await core.curve(next); } catch { /* keep the last good line while dragging */ } draw(); };
  const keep = async (label: string, pts: P[]) => { const p = store.design.path; drag = null; if (p) await store.setPath(label, { ...p, points: legal(pts), stop_speed_m_s: p.stop_speed_m_s ?? null }); est = null; await refresh(); void fly(); };
  function remove() { const p = store.design.path; if (!p || !chosen.size || p.points.length - chosen.size < 2) return; const left = p.points.filter((_, i) => !chosen.has(i)); chosen.clear(); void keep('deleting points', left); }

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
    const from = spot(e), p = path(), hit = pointAt(from), start = p?.points.map(q => [...q] as P) ?? [], b0 = { ...box };
    const s = size();
    if (p && (tool === 'draw' || (tool === 'lasso' && hit < 0))) {
      stroke = [from];
      track(e, q => { if (gap(q, stroke!.at(-1)!) > 3) stroke!.push(q); draw(); }, () => {
        const line = stroke!; stroke = null;
        if (tool === 'lasso') { chosen = new Set(p.points.map((_, i) => i).filter(i => i && insideLoop(px(p.points[i]!), line))); say(); draw(); return; }
        if (line.length < 4) { draw(); return; }
        let a = along(line[0]!).at, z = along(line.at(-1)!).at;
        if (a > z) { [a, z] = [z, a]; line.reverse(); }
        const near0 = gap(line[0]!, px([0, 0])) < 24, end = p.points.length - 1, open = z > end - 0.15;
        // Points may get close together, never more than the core accepts.
        const mine = thin(line, 2.5).map(q => back(...q)).slice(0, 80);
        const head = near0 ? [[0, 0] as P] : p.points.filter((_, i) => i < a - 0.12 || !i), tail = open ? [] : p.points.filter((_, i) => i > z + 0.12);
        void keep('drawing the path', [...head, ...(near0 ? mine.slice(1) : mine), ...tail]);
      });
    } else if (p && hit > 0) {
      if (!chosen.has(hit)) chosen = new Set([hit]);
      let last = start, moved = false;
      track(e, q => {
        const a = back(...from), b = back(...q), dx = b[0] - a[0], dy = b[1] - a[1]; moved = true;
        last = start.map((t, i) => chosen.has(i) ? [t[0] + dx, Math.max(1, t[1] + dy)] : t);
        void reshape(last);
      }, () => { if (moved) void keep(chosen.size > 1 ? 'moving points' : 'moving a point', last); else draw(); });
    } else {
      chosen.clear();
      track(e, q => { const dx = (q[0] - from[0]) / (s.w - s.l - s.r) * (b0.x1 - b0.x0), dy = (q[1] - from[1]) / (s.h - s.t - s.b) * (b0.y1 - b0.y0); box = { x0: b0.x0 - dx, x1: b0.x1 - dx, y0: b0.y0 + dy, y1: b0.y1 + dy }; ownView = true; zoom.set(null); draw(); }, () => draw());
    }
    draw();
  });
  function track(e: PointerEvent, move: (q: P) => void, end: () => void) {
    const id = e.pointerId, m = (x: PointerEvent) => { if (x.pointerId === id) move(spot(x)); };
    const up = (x: PointerEvent) => { if (x.pointerId !== id) return; canvas.removeEventListener('pointermove', m); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); end(); };
    canvas.addEventListener('pointermove', m); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  }
  canvas.addEventListener('dblclick', e => {
    const p = store.design.path; if (!p || !store.facts.steers || tool !== 'move' || pointAt(spot(e)) >= 0) return;
    const a = along(spot(e)); if (a.d > 24) return;
    const i = Math.floor(a.at) + 1, pts = [...p.points]; pts.splice(i, 0, curve[Math.round(a.at * 40)]!); chosen = new Set([i]); void keep('adding a point', pts);
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); const q = back(...spot(e)), k = Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * 0.0015); ownView = true; zoom.set(null);
    box = { x0: q[0] + (box.x0 - q[0]) * k, x1: q[0] + (box.x1 - q[0]) * k, y0: q[1] + (box.y0 - q[1]) * k, y1: q[1] + (box.y1 - q[1]) * k }; draw();
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key], p = store.design.path;
    if (by && p && chosen.size) { e.preventDefault(); const dx = by[0]! * (box.x1 - box.x0) / 200, dy = by[1]! * (box.y1 - box.y0) / 200; void keep('nudging points', p.points.map((t, i) => chosen.has(i) ? [t[0] + dx, t[1] + dy] : t)); }
  });

  // ---- estimate and test flight ----
  async function guess() {
    if (!store.facts.report || !store.facts.steers || inOrbit()) { await refresh(); return fly(); }
    app.busy('Estimating the path');
    try { est = await app.plan(); } catch (e) { est = null; app.say((e as Error).message); }
    app.busy(null); chosen.clear();
    await refresh(); return fly();
  }
  async function fly() {
    const mine = ++run;
    if (!store.facts.report) { test = null; tell(); draw(); return; }
    result.classList.add('wait');
    if (inOrbit()) { test = null; tell(); return; }
    if (!test) result.replaceChildren(h('b', {}, 'Flying a test'));
    const t = await flyTest(app, () => mine === run).catch(() => null);
    if (mine !== run) return;
    result.classList.remove('wait'); test = t; tell(); if (!ownView) fit(); draw();
  }
  const inOrbit = () => { const s = store.design.program?.start; return !!s && s.at !== 'air'; };
  function tell() {
    const g = store.design.goal, s = test?.end;
    if (inOrbit() && !store.facts.problems.length) { result.classList.remove('wait'); result.replaceChildren(h('b', {}, store.design.program!.start!.at === 'moon_orbit' ? 'Waits above the Moon' : 'Waits above the Earth'), h('p', {}, 'Go to Fly and take over by hand.')); return; }
    if (!test || !s) { result.replaceChildren(h('b', {}, !store.items.length ? 'No rocket yet' : store.facts.problems.length ? 'This rocket cannot fly yet' : 'No test flight yet'), h('p', {}, !store.items.length ? 'Build one or open one first. Its path is planned here.' : store.facts.problems[0] ?? '')); return; }
    const o = test.orbit, aim = store.facts.steers && g.aim === 'orbit';
    const title = o ? `Reaches orbit, ${num(o.low_m / 1000)} by ${num(o.high_m / 1000)} km` : !test.lifted ? 'It does not leave the pad' : `Climbs to ${far(s.apogee_m)}${aim ? ', but not to orbit' : ''}`;
    const notes = [`Fastest ${num(s.max_speed_m_s)} m/s. Felt on board: up to ${short(s.max_felt_acceleration_m_s2 / 9.80665)} g.`,
      o ? `Engines stop at ${clock(test.time_s)}.` : test.landed ? `Lands ${far(test.landed.range_m)} away at ${short(test.landed.speed_m_s)} m/s, ${clock(test.time_s, false)} after launch.` : '',
      est && !est.reaches ? 'The estimate says this rocket cannot reach that aim. This is the best it can do.' : est && est.spare_delta_v_m_s > 1 ? `Spare speed in the tanks: ${num(est.spare_delta_v_m_s)} m/s.` : '',
      store.facts.steers && test.off_m > 1 ? `Strays up to ${far(test.off_m)} from the drawn line.` : ''].filter(Boolean);
    result.replaceChildren(h('b', {}, title), ...notes.map(n => h('p', {}, n)), h('p', { class: 'key' }, store.facts.steers && h('span', { class: 'planned' }, 'Planned'), h('span', { class: 'flown' }, 'Test flight')));
  }

  async function refresh() {
    const d = store.design, st = store.facts.steers;
    const s = d.program?.start, air = !st && s?.at === 'air' ? s : null, high = s && s.at !== 'air' ? s : null; steerOnly.hidden = !st || !!high; rail.el.hidden = st || !!high; toMoon.hidden = !st || !!high; moonHint.hidden = toMoon.hidden || d.goal.aim !== 'orbit'; from.options[1]!.hidden = st; from.value = air ? 'air' : high?.at ?? 'pad'; fromHigh.el.hidden = fromFast.el.hidden = !air; orbit.el.hidden = !high; chart.hidden = !!high || !store.items.length; dock.classList.toggle('alone', chart.hidden); if (high) orbit.i.value = String(high.height_m / 1000); if (air) { fromHigh.i.value = String(air.height_m); fromFast.i.value = String(air.speed_m_s); } rail.i.min = air ? '-90' : '60'; rail.el.querySelector('span')!.textContent = air ? 'Nose points' : 'Angle of the launch rail'; rail.el.querySelector('em')!.textContent = air ? '° above level' : '° (90 is straight up)';
    ownRules.textContent = d.program?.rules.length || d.program?.code ? `Control rules (${[d.program.rules.length || '', d.program.code && 'code'].filter(Boolean).join(' and ')})` : 'Control rules'; tools.el.hidden = bin.hidden = !st;
    goal.set(d.goal.aim); height.i.value = String(Math.round(d.goal.height_m / 100) / 10); head.i.value = String(d.azimuth_deg);
    limit.i.value = d.limit_g === null ? '' : String(d.limit_g); limit.i.disabled = d.limit_g === null; noLimit.checked = d.limit_g === null; rail.i.value = String(d.rail_elevation_deg);
    site.value = d.site; wind.value = d.wind; wind.disabled = !!d.weather?.winds.length; wind.title = wind.disabled ? 'The measured wind is in use' : ''; realDay.textContent = d.weather ? 'Weather is set' : 'Real weather'; gusts.value = d.gusts; otherDay.hidden = d.gusts === 'none'; day.value = app.view.time; say();
    curve = st && d.path ? await core.curve(d.path).catch(() => []) : [];
    if (!ownView) fit();
    tell(); draw();
  }
  new ResizeObserver(() => { if (!ownView && curve.length) fit(); draw(); }).observe(canvas);
  let open = false, seen: unknown = null;
  store.on(() => { if (open && !drag && store.design.path !== seen) { seen = store.design.path; void refresh(); if (store.design.path) void fly(); } });
  return {
    enter() { open = true; seen = store.design.path; view.setLive(false); view.moment = null; view.mode = 'orbit'; fitPanels(); void refresh(); if (store.facts.steers && !store.design.path) void guess(); else void fly(); },
    leave() { open = false; run++; },
    resize() { fitPanels(); draw(); },
  };
}
