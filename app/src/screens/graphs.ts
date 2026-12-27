// Graphs of a flight, next to an earlier one if wanted, and the same numbers as a table.
import type { App } from '../main.ts';
import { columnAt, columns, thin, ticks, type Flight } from '../record.ts';
import { fileName, saveFile } from '../save.ts';
import { choice, h, iconButton, num } from '../ui.ts';

type Set = 'climb' | 'air' | 'engine' | 'steady' | 'own';
const sets: Record<Exclude<Set, 'own'>, string[]> = { climb: ['height', 'speed', 'felt'], air: ['mach', 'pressure', 'drag'], engine: ['thrust', 'mass', 'propellant'], steady: ['margin', 'angle', 'spin'] };
const NS = 'http://www.w3.org/2000/svg';
const fine = (x: number) => num(x, Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 100 ? 1 : Math.abs(x) >= 1 ? 2 : 3);

export function graphWindow(app: App) {
  let set: Set = 'climb', own = ['height'], against = 'time', flights: Flight[] = [], other: Flight | null = null, table = false;
  const pick = choice<Set>('Graphs', [['climb', 'Climb'], ['air', 'Air'], ['engine', 'Engine'], ['steady', 'Stability'], ['own', 'Your choice']], s => { set = s; draw(); });
  const options = columns.filter(c => c.id !== 'time').map(c => h('option', { value: c.id }, c.name));
  const what = h('select', { id: 'graph-what', 'aria-label': 'Show', onchange: () => { own = [what.value]; draw(); } }, options);
  const along = h('select', { id: 'graph-along', onchange: () => { against = along.value; draw(); } }, ['time', 'height', 'distance', 'mach'].map(id => h('option', { value: id }, columns[columnAt.get(id)!]!.name)));
  const versus = h('select', { id: 'graph-versus', onchange: () => { other = flights[Number(versus.value)] ?? null; draw(); } });
  const asTable = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { table = !table; asTable.setAttribute('aria-pressed', String(table)); asTable.textContent = table ? 'Show graphs' : 'Show as a table'; draw(); } }, 'Show as a table');
  const body = h('div', { class: 'plots' }), key = h('p', { class: 'legend' }), versusRow = h('label', { class: 'inline', for: 'graph-versus' }, 'Compare with', versus);
  const el = h('dialog', { class: 'graphs', 'aria-label': 'Graphs of the flight' }, h('div', { class: 'row' }, pick.el, what, h('label', { class: 'inline', for: 'graph-along' }, 'Against', along), versusRow, h('div', { class: 'row ends' }, asTable,
    h('button', { type: 'button', onclick: async () => { app.say(await saveFile(fileName(flights[0]!.name, 'csv'), flights[0]!.csv())); } }, 'Save the table (CSV)'), iconButton('close', 'Close', () => el.close()))), key, body);
  el.addEventListener('click', e => { if (e.target === el) el.close(); });
  document.body.append(el);

  let plots: { point(x: number | null): void }[] = [];
  function draw() {
    if (!el.open || !flights.length) return;
    pick.set(set); what.hidden = set !== 'own'; what.value = own[0]!;
    const now = flights[0]!, ids = (set === 'own' ? own : sets[set]).filter(id => id !== against);
    key.replaceChildren(...(other ? [h('span', { class: 'now' }, `This flight, ${now.name}`), h('span', { class: 'then' }, `Earlier flight, ${other.name}`)] : [])); key.hidden = !other;
    plots = []; body.classList.toggle('one', ids.length === 1);
    if (table) { body.replaceChildren(numbers(now)); return; }
    body.replaceChildren(...ids.map(id => plot(id, now)));
  }
  function numbers(f: Flight) {
    const shown = ['time', 'height', 'distance', 'speed', 'felt', 'mach', 'pressure', 'thrust', 'drag', 'mass', 'margin'].map(id => columnAt.get(id)!), step = Math.max(1, Math.floor(f.rows.length / 80));
    return h('div', { class: 'numbers', tabindex: 0 }, h('table', {}, h('thead', {}, h('tr', {}, shown.map(i => h('th', { scope: 'col' }, columns[i]!.name, columns[i]!.unit && h('small', {}, columns[i]!.unit))))),
      h('tbody', {}, f.rows.filter((_, i) => i % step === 0 || i === f.rows.length - 1).map(r => h('tr', {}, shown.map(i => h('td', {}, fine(r[i]!))))))));
  }
  function plot(id: string, now: Flight): HTMLElement {
    const c = columns[columnAt.get(id)!]!, a = columns[columnAt.get(against)!]!, ci = columnAt.get(id)!, ai = columnAt.get(against)!;
    const lines = [now, ...(other ? [other] : [])].map(f => f.rows.map((r): [number, number] => [r[ai]!, r[ci]!]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1])));
    const svg = document.createElementNS(NS, 'svg'), value = h('output', {}), box = h('figure', {}, h('figcaption', {}, h('b', {}, c.name), c.unit && h('small', {}, c.unit), value), svg as unknown as Node);
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${c.name} against ${a.name.toLowerCase()}. The numbers are in the table.`);
    const all = lines.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]), low = (v: number[]) => v.reduce((m, x) => Math.min(m, x), Infinity), high = (v: number[]) => v.reduce((m, x) => Math.max(m, x), -Infinity);
    const x0 = Math.min(0, low(xs)), x1 = Math.max(high(xs), x0 + 1e-6); let y0 = Math.min(0, low(ys)), y1 = Math.max(high(ys), y0 + 1e-6);
    let W = 0, H = 0; const L = 52, R = 12, T = 8, B = 22, X = (x: number) => L + (x - x0) / (x1 - x0) * (W - L - R), Y = (y: number) => H - B - (y - y0) / (y1 - y0) * (H - T - B);
    const el = (tag: string, props: Record<string, string | number>, text?: string) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, String(v)); if (text) e.textContent = text; return e; };
    const cross = el('line', { class: 'cross', y1: T }), dots = lines.map((_, i) => el('circle', { class: i ? 'then' : 'now', r: 4 }));
    function paint() {
      W = svg.clientWidth; H = svg.clientHeight; if (!W || !H) return;
      const out: Element[] = [], yt = ticks(y0, y1, H / 42), place = (v: number, t: number[]) => { const step = Math.abs((t[1] ?? 1) - (t[0] ?? 0)); return num(v, Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)))); };
      y1 = Math.max(y1, yt.at(-1)!); y0 = Math.min(y0, yt[0]!);
      for (const v of yt) out.push(el('line', { class: v === 0 ? 'zero' : 'rule', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), el('text', { x: L - 7, y: Y(v) + 4, 'text-anchor': 'end' }, place(v, yt)));
      const xt = ticks(x0, x1, W / 90);
      for (const v of xt) out.push(el('text', { x: X(v), y: H - 6, 'text-anchor': X(v) > W - 34 ? 'end' : 'middle' }, place(v, xt) + (v === xt.at(-1) && a.unit ? ` ${a.unit}` : '')));
      if (against === 'time') { let free = -1e9; for (const m of now.marks) { const x = X(m.time_s); out.push(el('line', { class: 'mark', x1: x, x2: x, y1: T, y2: H - B })); const wide = m.name.length * 6.2 + 8, left = x + wide > W - R; if ((left ? x - wide : x) > free) { out.push(el('text', { class: 'mark', x: left ? x - 4 : x + 4, y: T + 9, 'text-anchor': left ? 'end' : 'start' }, m.name)); free = left ? x : x + wide; } } }
      lines.forEach((l, i) => out.unshift(el('path', { class: i ? 'then' : 'now', d: 'M' + thin(l, W).map(p => `${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('L') })));
      cross.setAttribute('y2', String(H - B)); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.replaceChildren(...out, cross, ...dots); point(null);
    }
    /** The value under the pointer, or the largest one. */
    function point(x: number | null) {
      cross.setAttribute('visibility', x === null ? 'hidden' : 'visible');
      const said: (HTMLElement | string)[] = [];
      lines.forEach((l, i) => {
        let best = l[0]; if (x === null) { for (const p of l) if (best && p[1] > best[1]) best = p; } else for (const p of l) if (best && Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p;
        const d = dots[i]!; d.setAttribute('visibility', x === null || !best ? 'hidden' : 'visible'); if (!best) return;
        d.setAttribute('cx', String(X(best[0]))); d.setAttribute('cy', String(Y(best[1]))); if (!i && x !== null) { cross.setAttribute('x1', String(X(best[0]))); cross.setAttribute('x2', String(X(best[0]))); }
        said.push(h('span', { class: lines.length > 1 && (i ? 'then' : 'now') }, `${x === null ? 'most ' : ''}${fine(best[1])}${!i && x !== null ? ` at ${fine(best[0])}${a.unit ? ' ' + a.unit : ''}` : ''}`));
      });
      value.replaceChildren(...said);
    }
    svg.addEventListener('pointermove', e => { const b = svg.getBoundingClientRect(), x = x0 + (e.clientX - b.left - L) / (W - L - R) * (x1 - x0); plots.forEach(p => p.point(Math.min(x1, Math.max(x0, x)))); });
    svg.addEventListener('pointerleave', () => plots.forEach(p => p.point(null)));
    new ResizeObserver(paint).observe(svg); plots.push({ point });
    return box;
  }
  return {
    /** The newest flight first. */
    show(list: Flight[]) {
      flights = list; if (other && !list.slice(1).includes(other)) other = null;
      versus.replaceChildren(h('option', { value: -1 }, 'Nothing'), ...list.slice(1).map((f, i) => h('option', { value: i + 1, selected: f === other }, `${i + 1} before: ${f.name}`))); versusRow.hidden = list.length < 2;
      el.showModal(); draw();
    },
  };
}
