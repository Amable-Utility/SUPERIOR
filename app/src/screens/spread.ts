// Window for flying a rocket many times with small differences, and a map of where it may land.
import type { Outcome, Quantity, Spread } from '../contract.ts';
import { request } from '../flight.ts';
import type { App } from '../main.ts';
import { ticks } from '../record.ts';
import { fileName, saveFile } from '../save.ts';
import { area, deciders, flyMany, kinds, landed, manyCsv, reach, results, stats, sure, type Kind } from '../spread.ts';
import { far, h, iconButton, num, short } from '../ui.ts';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag: string, props: Record<string, string | number>, text?: string) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, String(v)); if (text) e.textContent = text; return e; };

export function spreadWindow(app: App) {
  const { store } = app; let turn = 0, going = false, all: Outcome[] = [], used: Spread[] = [], result = 'far';
  const rows = kinds.map(kind => ({ kind, on: h('input', { type: 'checkbox', id: 'many-' + kind.id, checked: kind.on }), size: h('input', { type: 'number', min: 0, step: 'any', value: kind.size, 'aria-label': `${kind.name}, how much` }), shape: kind.id === 'parachute_fails' ? h('span') : h('select', { 'aria-label': `${kind.name}, how it is spread` }, h('option', { value: 'normal' }, 'Bell curve'), h('option', { value: 'even' }, 'All equally likely'), kind.unit === '%' && h('option', { value: 'log_normal' }, 'Never below 0')) }));
  const box = (id: string, label: string, value: number | '', unit: string, min: number, max: number) => { const i = h('input', { type: 'number', id, min, max, step: 1, value }); return { i, el: h('label', { class: 'field', for: id }, h('span', {}, label), i, h('small', {}, unit)) }; };
  const count = box('many-count', 'Flights', 200, 'up to 10,000', 10, 10_000), seed = box('many-seed', 'Seed', 1, 'same seed, same flights', 0, 1e9), room = box('many-room', 'Clear ground around the pad', '', 'm, if you know', 1, 1e7);
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Flights done' }), said = h('div', { class: 'said2', role: 'status' }), out = h('div', { class: 'out', hidden: true });
  const start = h('button', { type: 'button', class: 'primary', onclick: () => void run() }, 'Start'), keep = h('button', { type: 'button', hidden: true, onclick: async () => { app.say(await saveFile(fileName(store.design.name + ' many flights', 'csv'), manyCsv(all))); } }, 'Save the table (CSV)');
  const dialog = h('dialog', { class: 'many', 'aria-label': 'Many flights' }, h('div', { class: 'row' }, h('h2', {}, 'Many flights'), h('div', { class: 'row ends' }, iconButton('close', 'Close', () => dialog.close()))),
    h('p', { class: 'hint' }, 'No two real flights are alike. The game flies your rocket many times, each time with small chance differences, and shows where it may land. The sizes here are guesses: put in what you know.'),
    h('div', { class: 'setup' }, h('div', { class: 'knobs' }, h('span', { class: 'top' }, 'May differ'), h('span', { class: 'top' }, 'By about'), h('span'), h('span', { class: 'top' }, 'Spread'),
      ...rows.flatMap(r => [h('label', { class: 'check', for: r.on.id, title: r.kind.hint }, r.on, r.kind.name), r.size, h('span', {}, r.kind.unit), r.shape])), h('div', { class: 'side2' }, count.el, seed.el, room.el, h('div', { class: 'row' }, start, keep))), bar, said, out);
  room.i.addEventListener('change', () => { if (all.length) draw(); });
  dialog.addEventListener('close', () => { turn++; });
  document.body.append(dialog);

  async function run() {
    if (going) { turn++; return; }
    const d = store.design, q = request(app), total = Math.round(Math.min(10_000, Math.max(10, count.i.valueAsNumber || 200)));
    if (store.facts.steers && !q.path) { app.say('Plan a path first. This rocket steers along one.'); return; }
    used = rows.filter(r => r.on.checked && r.size.valueAsNumber > 0).map(r => ({ what: r.kind.id, size: r.size.valueAsNumber / r.kind.times, shape: r.shape instanceof HTMLSelectElement ? r.shape.value as Spread['shape'] : 'even' }));
    if (!used.length) { app.say('Pick at least one thing that may differ.'); return; }
    const mine = ++turn; going = true; all = []; start.textContent = 'Stop'; keep.hidden = true; bar.hidden = false; bar.value = 0; let last = 0;
    try {
      const got = await flyMany(q, d.own, d.densities, used, Math.max(0, Math.round(seed.i.valueAsNumber || 0)), total, () => mine === turn, done => { if (performance.now() - last < 250 || mine !== turn) return; last = performance.now(); bar.value = done.length / total; all = done; if (done.length > 5) draw(`${num(done.length)} of ${num(total)} flights`); });
      if (got.length) { all = got; draw(); keep.hidden = false; }
    } catch (e) { app.say((e as Error).message); }
    going = false; start.textContent = 'Start'; bar.hidden = true;
  }

  function draw(progress?: string) {
    const n = all.length, down = all.filter(landed), at = down.map(o => { const p = landed(o)!; return [p.east_m, p.north_m] as [number, number]; }), lines: string[] = [];
    if (progress) lines.push(progress);
    const part = (hits: number, what: string) => { const [a, b] = sure(hits, n); return `${num(hits)} of ${num(n)} ${what}. The true share is most likely between ${num(a * 100, 1)} and ${num(b * 100, 1)} %.`; };
    const a = at.length > 2 ? area(at) : null, free = room.i.valueAsNumber > 0 ? room.i.valueAsNumber : null;
    if (a) lines.push(`Half land within ${far(a.half)} of the middle, nine in ten within ${far(a.most)}. The middle is ${far(Math.hypot(a.east, a.north))} from the pad.`);
    if (free && at.length) lines.push(part(at.filter(p => Math.hypot(...p) <= free).length, `land within ${far(free)} of the pad`));
    const sad = all.filter(o => !o.lifted).length, turned = all.filter(o => o.lifted && o.max_angle_deg > 30).length, orbit = all.filter(o => o.orbit).length;
    if (sad) lines.push(part(sad, 'never leave the pad')); if (orbit) lines.push(part(orbit, 'reach orbit')); if (turned) lines.push(part(turned, 'turn over on the way up'));
    said.replaceChildren(...lines.map(l => h('p', { class: 'hint' }, l)));
    const many = all.some(o => o.places.some(p => p.body)), told = h('div', { class: 'told' });
    const pick = h('select', { id: 'many-result', onchange: () => { result = pick.value; draw(); } }, results.map(r => h('option', { value: r.id, selected: r.id === result }, r.name))), chosen = results.find(r => r.id === result)!, { list, noise } = deciders(all, used, chosen.of);
    const name = (q: Quantity) => (kinds.find(k => k.id === q) as Kind).name;
    told.append(h('div', { class: 'found' }, h('table', {}, h('thead', {}, h('tr', {}, ['', '1 in 20 below', 'Middle', '1 in 20 above'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, results.flatMap(r => { const v = all.map(r.of).filter((x): x is number => x !== null); if (v.length < 3) return []; const s = stats(v), show = (x: number) => `${short(x)} ${r.unit}`; return [h('tr', { title: `Mean ${show(s.mean)}, standard deviation ${show(s.deviation)}` }, h('th', { scope: 'row' }, r.name), h('td', {}, show(s.low)), h('td', {}, show(s.middle)), h('td', {}, show(s.high)))]; })))),
      h('div', { class: 'told' }, h('label', { class: 'inline', for: 'many-result' }, 'What decides', pick), h('div', { class: 'weigh' }, list.slice(0, 6).filter(x => Math.abs(x.much) > noise).flatMap(x => [h('span', {}, name(x.what)), h('div', {}, h('i', { style: `display:block;width:${Math.abs(x.much) * 100}%` })), h('b', {}, num(x.much, 2))])),
        h('p', { class: 'hint' }, list.some(x => Math.abs(x.much) > noise) ? '1 would mean that it alone decides. Below zero: more of it gives less.' : 'Nothing stands out from chance yet. More flights would tell.')));
    out.hidden = false; out.replaceChildren(h('div', { class: 'told' }, at.length ? map(at, a, free) : h('p', { class: 'hint' }, 'None came down.'), h('p', { class: 'legend' }, h('span', { class: 'dot now' }, many ? 'Top of the rocket' : 'Landings'), many && h('span', { class: 'dot then' }, 'Dropped stages'), a && h('span', {}, 'Half of all, and dashed nine in ten'))), told);
  }

  /** North is up. East and north have the same scale. */
  function map(at: [number, number][], a: ReturnType<typeof area> | null, free: number | null) {
    const S = 460, rest = all.flatMap(o => o.places.filter(p => p.body).map(p => [p.east_m, p.north_m] as [number, number])), k90 = reach(0.9), points = [...at, ...rest, [0, 0] as [number, number], ...(a ? [[a.east - a.long * k90, a.north - a.long * k90], [a.east + a.long * k90, a.north + a.long * k90]] as [number, number][] : [])];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const [x, y] of points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const size = Math.max(x1 - x0, y1 - y0, 1) * 1.12, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, X = (x: number) => S / 2 + (x - cx) / size * S, Y = (y: number) => S / 2 - (y - cy) / size * S, k = S / size;
    const pic = svg('svg', { class: 'map', viewBox: `0 0 ${S} ${S}`, role: 'img', 'aria-label': 'Map of the landings. The numbers are beside it and in the table you can save.' }), step = ticks(0, size, 5), km = size > 20_000;
    const gap = step[1]! - step[0]!, label = (v: number) => km ? `${num(v / 1000, gap < 1000 ? 1 : 0)} km` : `${num(v)} m`;
    for (let v = Math.ceil((cx - size / 2) / gap) * gap; v < cx + size / 2; v += gap) pic.append(svg('line', { class: 'rule', x1: X(v), x2: X(v), y1: 0, y2: S }), svg('text', { x: X(v) + 3, y: S - 6 }, `${label(Math.abs(v))}${Math.abs(v) < 1 ? '' : v > 0 ? ' E' : ' W'}`));
    for (let v = Math.ceil((cy - size / 2) / gap) * gap; v < cy + size / 2; v += gap) pic.append(svg('line', { class: 'rule', y1: Y(v), y2: Y(v), x1: 0, x2: S }), ...(Y(v) < S - 24 ? [svg('text', { x: 4, y: Y(v) - 4 }, `${label(Math.abs(v))}${Math.abs(v) < 1 ? '' : v > 0 ? ' N' : ' S'}`)] : []));
    if (free) pic.append(svg('circle', { class: 'free', cx: X(0), cy: Y(0), r: free * k }));
    const dot = (p: [number, number], c: string) => { const e = svg('circle', { class: c, cx: X(p[0]).toFixed(1), cy: Y(p[1]).toFixed(1), r: at.length > 1000 ? 2 : 4 }); e.append(svg('title', {}, `${far(Math.abs(p[0]))} ${p[0] < 0 ? 'west' : 'east'}, ${far(Math.abs(p[1]))} ${p[1] < 0 ? 'south' : 'north'}`)); return e; };
    pic.append(...rest.map(p => dot(p, 'then')), ...at.map(p => dot(p, 'now')));
    if (a) for (const [p, c] of [[0.5, ''], [0.9, 'wide']] as const) pic.append(svg('ellipse', { class: c, cx: 0, cy: 0, rx: Math.max(1, a.long * reach(p) * k), ry: Math.max(1, a.wide * reach(p) * k), transform: `translate(${X(a.east)} ${Y(a.north)}) rotate(${-a.turn * 180 / Math.PI})` }));
    pic.append(svg('path', { class: 'pad', d: `M${X(0) - 7} ${Y(0)}h14M${X(0)} ${Y(0) - 7}v14` }), svg('text', { x: X(0) + 9, y: Y(0) - 7 }, 'Pad'));
    return pic as unknown as Node;
  }

  return {
    open() {
      if (store.facts.problems.length || !store.facts.report) { app.say('Fix what the rocket still needs first.'); return; }
      if (!going) { all = []; out.hidden = true; keep.hidden = true; said.replaceChildren(); }
      dialog.showModal();
    },
  };
}
