// Graphs of a flight, next to an earlier one if wanted, and the same numbers as a table.
import { formula, loadOwn, saveOwn, words, type Own, type Series } from '../formula.ts';
import type { App } from '../main.ts';
import { columnAt, columns, opened, readFlight, thin, ticks, type Flight } from '../record.ts';
import { fileName, saveFile } from '../save.ts';
import { choice, h, iconButton, num } from '../ui.ts';

type Set = 'climb' | 'air' | 'engine' | 'steady' | 'own';
const sets: Record<Exclude<Set, 'own'>, string[]> = { climb: ['height', 'speed', 'felt'], air: ['mach', 'pressure', 'drag'], engine: ['thrust', 'mass', 'propellant'], steady: ['margin', 'angle', 'spin'] };
const NS = 'http://www.w3.org/2000/svg';
const fine = (x: number) => num(x, Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 100 ? 1 : Math.abs(x) >= 1 ? 2 : 3);

export function graphWindow(app: App) {
  let set: Set = 'climb', own = ['height'], against = 'time', flights: Flight[] = [], other: Flight | null = null, table = false, mine: Own[] = loadOwn();
  const done = new WeakMap<Flight, Map<string, Series>>();
  const info = (id: string) => columns[columnAt.get(id) ?? -1] ?? mine.find(o => o.id === id)!;
  /** One value through the whole flight, from the table or by the player's formula. */
  function series(f: Flight, id: string): Series {
    const at = columnAt.get(id); if (at !== undefined) return at ? f.rows.map(r => r[at]!) : f.rows.map(r => r[0]! + f.shift);
    const o = mine.find(x => x.id === id)!, key = `${o.id} ${f.shift} ${o.text}`; let kept = done.get(f); if (!kept) done.set(f, kept = new Map());
    let v = kept.get(key); if (!v) { try { v = formula(o.text, columns.map(c => c.id))(name => series(f, name), series(f, 'time')); } catch { v = f.rows.map(() => NaN); } kept.set(key, v); }
    return v;
  }
  const pick = choice<Set>('Graphs', [['climb', 'Climb'], ['air', 'Air'], ['engine', 'Engine'], ['steady', 'Stability'], ['own', 'Your choice']], s => { set = s; draw(); });
  const what = h('select', { id: 'graph-what', 'aria-label': 'Show', onchange: () => { own = [what.value]; draw(); } });
  const list = () => what.replaceChildren(...columns.filter(c => c.id !== 'time').map(c => h('option', { value: c.id }, c.name)), ...(mine.length ? [h('optgroup', { label: 'Your formulas' }, mine.map(o => h('option', { value: o.id }, o.name)))] : [])); list();
  const along = h('select', { id: 'graph-along', onchange: () => { against = along.value; draw(); } }, ['time', 'height', 'distance', 'mach', 'speed', 'angle'].map(id => h('option', { value: id }, columns[columnAt.get(id)!]!.name)));
  const versus = h('select', { id: 'graph-versus', onchange: () => { const n = Number(versus.value); other = (n < 0 ? opened[-n - 2] : flights[n]) ?? null; draw(); } });
  const asTable = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { table = !table; asTable.setAttribute('aria-pressed', String(table)); asTable.textContent = table ? 'Show graphs' : 'Show as a table'; draw(); } }, 'Show as a table');
  const shift = h('input', { type: 'number', step: 'any', 'aria-label': 'Seconds to add to its times', title: 'Moves it along the time axis, so that both leave the pad together', onchange: () => { if (other && Number.isFinite(shift.valueAsNumber)) { other.shift = shift.valueAsNumber; draw(); } } }), shiftRow = h('label', { class: 'inline', hidden: true }, 'Move by, s', shift);
  const file = h('input', { type: 'file', accept: '.csv,.txt,.tsv,.dat,text/*', hidden: true, onchange: async () => {
    const f = file.files?.[0]; if (!f) return;
    try { const got = readFlight(f.name.replace(/\.\w+$/, '').slice(0, 40), await f.slice(0, 40_000_000).text()); opened.push(got.flight); other = got.flight; choices(); draw(); app.say(`Read from the file: ${got.found.join(', ')}.`); } catch (e) { app.say((e as Error).message); } file.value = '';
  } });
  // ---- own formulas ----
  const fName = h('input', { maxlength: 40, placeholder: 'Name' }), fUnit = h('input', { maxlength: 12, placeholder: 'Unit' }), fText = h('input', { maxlength: 500, spellcheck: false, placeholder: 'rate(speed) / 9.80665', onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') keepFormula(); } }), fSaid = h('p', { class: 'hint', role: 'alert' });
  const fBin = iconButton('bin', 'Delete this formula', () => { mine = mine.filter(o => o.id !== own[0]); saveOwn(mine); own = ['height']; list(); draw(); });
  const maker = h('div', { class: 'maker2' }, h('div', { class: 'row' }, fName, fText, fUnit, h('button', { type: 'button', onclick: () => keepFormula() }, 'Show this formula'), fBin), fSaid,
    h('details', {}, h('summary', {}, 'What can stand in a formula'), h('p', { class: 'hint' }, 'Values: ', h('code', {}, columns.map(c => c.id).join(', '))), h('p', { class: 'hint' }, 'Functions: ', h('code', {}, words.join(', '))), h('p', { class: 'hint' }, h('code', {}, 'rate'), ' is the change per second and ', h('code', {}, 'total'), ' adds up over time. ', h('code', {}, 'smooth(felt, 2)'), ' is the average over 2 seconds, ', h('code', {}, 'ago(height, 5)'), ' the value 5 seconds before, ', h('code', {}, 'at(height, 10)'), ' the one 10 seconds into the flight. Angles are in degrees.')));
  function keepFormula() {
    try { formula(fText.value, columns.map(c => c.id)); } catch (e) { fSaid.textContent = (e as Error).message; return; }
    const now = mine.find(o => o.id === own[0]), name = fName.value.trim() || fText.value.slice(0, 40), o = { id: now && now.name === name ? now.id : `own ${Date.now()}`, name, unit: fUnit.value.trim(), text: fText.value };
    mine = [o, ...mine.filter(x => x.id !== o.id)].slice(0, 50); saveOwn(mine); own = [o.id]; fSaid.textContent = ''; list(); draw();
  }
  const body = h('div', { class: 'plots' }), key = h('p', { class: 'legend' }), versusRow = h('label', { class: 'inline', for: 'graph-versus' }, 'Compare with', versus);
  const save = (what: string, more: string, kind: 'svg' | 'csv', text: () => string) => h('button', { type: 'button', onclick: async () => { app.say(await saveFile(fileName(flights[0]!.name + more, kind), text())); } }, what);
  const el = h('dialog', { class: 'graphs', 'aria-label': 'Graphs of the flight' }, h('div', { class: 'row' }, pick.el, what, h('label', { class: 'inline', for: 'graph-along' }, 'Against', along), versusRow, shiftRow, h('div', { class: 'row ends' }, iconButton('close', 'Close', () => el.close()))), maker, key, body,
    h('div', { class: 'row' }, asTable, h('button', { type: 'button', title: 'A flight computer’s table, or one from another program', onclick: () => file.click() }, 'Open a measured flight'), file, h('div', { class: 'row ends' }, save('Save the graphs (SVG)', ' graphs', 'svg', picture), save('Save the table (CSV)', '', 'csv', () => flights[0]!.csv()))));
  el.addEventListener('click', e => { if (e.target === el) el.close(); });
  document.body.append(el);

  let plots: { point(x: number | null): void }[] = [];
  function draw() {
    if (!el.open || !flights.length) return;
    pick.set(set); what.hidden = maker.hidden = set !== 'own'; what.value = own[0]!; const mineNow = mine.find(o => o.id === own[0]); fBin.hidden = !mineNow; if (mineNow && document.activeElement !== fText) { fName.value = mineNow.name; fUnit.value = mineNow.unit; fText.value = mineNow.text; }
    shiftRow.hidden = !other || !opened.includes(other); if (other) shift.value = String(other.shift);
    const now = flights[0]!, ids = (set === 'own' ? own : sets[set]).filter(id => id !== against);
    key.replaceChildren(...(other ? [h('span', { class: 'now' }, `This flight, ${now.name}`), h('span', { class: 'then' }, `${opened.includes(other) ? 'From a file' : 'Earlier flight'}, ${other.name}`)] : [])); key.hidden = !other;
    plots = []; body.classList.toggle('one', ids.length === 1);
    if (table) { body.replaceChildren(numbers(now)); return; }
    body.replaceChildren(...ids.map(id => plot(id, now)));
  }
  /** All graphs on show in one drawing, with its colours inside. */
  function picture(): string {
    const all = [...body.querySelectorAll('figure')], W = 900, css = getComputedStyle(el), v = (n: string) => css.getPropertyValue(n).trim(); let y = 16; const parts: string[] = [], clean = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    for (const f of all) {
      const svg = f.querySelector('svg')!, high = svg.clientHeight * W / svg.clientWidth, title = [...f.querySelectorAll('figcaption b, figcaption > small')].map(x => x.textContent).join(', ');
      parts.push(`<text x="16" y="${y + 14}" class="title">${clean(title)}</text><svg x="0" y="${y + 24}" width="${W}" height="${high.toFixed(0)}" viewBox="0 0 ${svg.clientWidth} ${svg.clientHeight}">${svg.innerHTML}</svg>`); y += high + 44;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y.toFixed(0)}" viewBox="0 0 ${W} ${y.toFixed(0)}" font-family="Barlow, sans-serif"><style>path{fill:none;stroke-width:2}path.now{stroke:${v('--now')}}path.then{stroke:${v('--then')}}line.rule{stroke:#fff;stroke-opacity:.08}line.zero{stroke:#fff;stroke-opacity:.25}line.mark{stroke:#fff;stroke-opacity:.2;stroke-dasharray:2 4}text{fill:${v('--soft')};font-size:11.5px}.title{fill:${v('--ink')};font-size:15px}[visibility=hidden]{display:none}</style><rect width="100%" height="100%" fill="${v('--solid')}"/>${parts.join('')}<text x="16" y="${y - 6}">${clean([flights[0]!.name, ...(other ? [`blue: ${other.name}`] : [])].join(', '))}</text></svg>`;
  }
  function numbers(f: Flight) {
    const shown = ['time', 'height', 'distance', 'speed', 'felt', 'mach', 'pressure', 'thrust', 'drag', 'mass', 'margin', ...(set === 'own' && !columnAt.has(own[0]!) ? own : [])], got = shown.map(id => series(f, id)), step = Math.max(1, Math.floor(f.rows.length / 80));
    return h('div', { class: 'numbers', tabindex: 0 }, h('table', {}, h('thead', {}, h('tr', {}, shown.map(id => h('th', { scope: 'col' }, info(id).name, info(id).unit && h('small', {}, info(id).unit))))),
      h('tbody', {}, f.rows.map((_, i) => i).filter(i => i % step === 0 || i === f.rows.length - 1).map(i => h('tr', {}, got.map(v => h('td', {}, Number.isFinite(v[i]) ? fine(v[i]!) : '–')))))));
  }
  function plot(id: string, now: Flight): HTMLElement {
    const c = info(id), a = info(against);
    const lines = [now, ...(other ? [other] : [])].map(f => { const xs = series(f, against), ys = series(f, id); return xs.map((x, i): [number, number] => [x, ys[i]!]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1])); });
    const svg = document.createElementNS(NS, 'svg'), value = h('output', {}), box = h('figure', {}, h('figcaption', {}, h('b', {}, c.name), c.unit && h('small', {}, c.unit), value), svg as unknown as Node);
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${c.name} against ${a.name.toLowerCase()}. The numbers are in the table.`);
    const all = lines.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]), low = (v: number[]) => v.reduce((m, x) => Math.min(m, x), Infinity), high = (v: number[]) => v.reduce((m, x) => Math.max(m, x), -Infinity);
    if (!all.length) { svg.remove(); box.append(h('p', { class: 'hint' }, 'There is nothing to show for this.')); return box; }
    const x0 = Math.min(0, low(xs)), x1 = Math.max(high(xs), x0 + 1e-6); let y0 = Math.min(0, low(ys)), y1 = Math.max(high(ys), y0 + 1e-6);
    let W = 0, H = 0; const L = 52, R = 12, T = against === 'time' ? 20 : 8, B = 22, X = (x: number) => L + (x - x0) / (x1 - x0) * (W - L - R), Y = (y: number) => H - B - (y - y0) / (y1 - y0) * (H - T - B);
    const el = (tag: string, props: Record<string, string | number>, text?: string) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, String(v)); if (text) e.textContent = text; return e; };
    const cross = el('line', { class: 'cross', y1: T }), dots = lines.map((_, i) => el('circle', { class: i ? 'then' : 'now', r: 4 }));
    function paint() {
      W = svg.clientWidth; H = svg.clientHeight; if (!W || !H) return;
      const out: Element[] = [], yt = ticks(y0, y1, H / 42), place = (v: number, t: number[]) => { const step = Math.abs((t[1] ?? 1) - (t[0] ?? 0)); return num(v, Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)))); };
      y1 = Math.max(y1, yt.at(-1)!); y0 = Math.min(y0, yt[0]!);
      for (const v of yt) out.push(el('line', { class: v === 0 ? 'zero' : 'rule', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), el('text', { x: L - 7, y: Y(v) + 4, 'text-anchor': 'end' }, place(v, yt)));
      const xt = ticks(x0, x1, W / 90);
      for (const v of xt) out.push(el('text', { x: X(v), y: H - 6, 'text-anchor': X(v) > W - 34 ? 'end' : 'middle' }, place(v, xt) + (v === xt.at(-1) && a.unit ? ` ${a.unit}` : '')));
      if (against === 'time') { let free = -1e9; for (const m of now.marks) { const x = X(m.time_s); out.push(el('line', { class: 'mark', x1: x, x2: x, y1: 2, y2: H - B })); const wide = m.name.length * 6.2 + 8, left = x + wide > W - R; if ((left ? x - wide : x) > free) { out.push(el('text', { class: 'mark', x: left ? x - 4 : x + 4, y: 11, 'text-anchor': left ? 'end' : 'start' }, m.name)); free = left ? x : x + wide; } } }
      lines.forEach((l, i) => l.length && out.unshift(el('path', { class: i ? 'then' : 'now', d: 'M' + thin(l, W).map(p => `${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('L') })));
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
  const choices = () => { versus.replaceChildren(h('option', { value: -1 }, 'Nothing'), ...flights.slice(1).map((f, i) => h('option', { value: i + 1, selected: f === other }, `${i + 1} before: ${f.name}`)), ...opened.map((f, i) => h('option', { value: -i - 2, selected: f === other }, `File: ${f.name}`))); versusRow.hidden = flights.length < 2 && !opened.length; };
  return {
    /** The newest flight first. */
    show(list: Flight[]) {
      flights = list; if (other && !list.slice(1).includes(other) && !opened.includes(other)) other = null; choices();
      el.showModal(); draw();
    },
  };
}
