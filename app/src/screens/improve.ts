// Lets the game try many small changes to a rocket and keep the best.
import { improve, knobs, type Aim, type Knob, type Tried, type Wish } from '../improve.ts';
import type { App } from '../main.ts';
import { choice, far, h, iconButton, mass, num, short } from '../ui.ts';

export function improveWindow(app: App, starting: () => void, closed: () => void) {
  const { store } = app; let aim: Aim = 'high', list: { knob: Knob; on: HTMLInputElement; low: HTMLInputElement; high: HTMLInputElement }[] = [], turn = 0, going = false, found: Tried | null = null;
  const pick = choice<Aim>('Goal', [['high', 'Fly higher'], ['fast', 'Fly faster'], ['reach', 'Reach a height'], ['light', 'Weigh less']], a => { aim = a; draw(); });
  const box = (id: string, label: string, value: number | '', unit: string, min: number, max: number) => { const i = h('input', { type: 'number', id, min, max, step: 'any', value }); return { i, el: h('label', { class: 'field', for: id }, h('span', {}, label), i, h('small', {}, unit)) }; };
  const height = box('wish-height', 'Height', 10, 'km', 0.01, 2000), widths = box('wish-widths', 'Least stability on the way up', 1, 'body widths', -5, 10), most = box('wish-g', 'Most it may feel', '', 'g, empty for any', 1, 1000), tries = box('wish-tries', 'Flights to try', 200, 'at most', 10, 5000);
  const what = h('div', { class: 'knobs' }), said = h('div', { class: 'found', role: 'status' });
  const start = h('button', { type: 'button', class: 'main', onclick: () => void run() }, 'Start'), use = h('button', { type: 'button', hidden: true, onclick: () => { const d = found!.design; dialog.close(); void store.edit('improving the rocket', x => { x.build = d.build; x.own = d.own; x.rail_elevation_deg = d.rail_elevation_deg; }); } }, 'Use this one');
  const dialog = h('dialog', { class: 'improve', 'aria-label': 'Improve this rocket' }, h('div', { class: 'row' }, h('h2', {}, 'Improve this rocket'), h('div', { class: 'row ends' }, iconButton('close', 'Close', () => dialog.close()))),
    h('p', { class: 'hint' }, 'The game flies your rocket many times with small changes and keeps what helps. Pick a goal and what may change.'),
    pick.el, h('div', { class: 'wishes' }, height.el, widths.el, most.el, tries.el), what, h('div', { class: 'row' }, start, use), said);
  dialog.addEventListener('close', () => { turn++; closed(); });
  document.body.append(dialog);

  function draw() { pick.set(aim); height.el.hidden = aim !== 'reach' && aim !== 'light'; }
  // A flight that turned over was not flown to its end.
  const facts = (t: Tried) => [t.climb.turned_s === null ? far(t.climb.height_m) : '–', `${num(t.climb.speed_m_s)} m/s`, mass(t.weight_kg), t.climb.least ? `${short(t.climb.least.widths)} widths` : '–', t.climb.turned_s === null ? `${short(t.climb.felt_g)} g` : '–', t.climb.turned_s === null ? 'Stays straight' : `Turns over at ${num(t.climb.turned_s)} s`];
  function table(before: Tried | null, best: Tried, chosen: Knob[]) {
    const rows = ['Height', 'Fastest', 'Weight', 'Least stability', 'Most felt', 'On the way up'].map((n, i) => [n, before ? facts(before)[i]! : '', facts(best)[i]!]);
    for (const k of chosen) { const a = k.read(store.design), b = k.read(best.design); if (Math.abs(a - b) > 1e-9) rows.push([k.name, `${short(a)} ${k.unit}`, `${short(b)} ${k.unit}`]); }
    return h('table', {}, h('thead', {}, h('tr', {}, ['', 'Now', 'Best found'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map(r => h('tr', {}, h('th', { scope: 'row' }, r[0]!), h('td', {}, r[1]!), h('td', {}, r[2]!)))));
  }
  async function run() {
    if (going) { turn++; return; }
    const chosen = list.filter(l => l.on.checked).map(l => ({ ...l.knob, low: l.low.valueAsNumber, high: l.high.valueAsNumber }));
    if (!chosen.length) { app.say('Pick at least one thing that may change.'); return; }
    if (chosen.some(k => !(k.low < k.high))) { app.say('Every "from" must be smaller than its "to".'); return; }
    if ((aim === 'reach' || aim === 'light') && !(height.i.valueAsNumber > 0)) { app.say('Type in a height first.'); return; }
    const wish: Wish = { aim, height_m: height.i.valueAsNumber * 1000, widths: Number.isFinite(widths.i.valueAsNumber) ? widths.i.valueAsNumber : -1e9, most_g: most.i.valueAsNumber > 0 ? most.i.valueAsNumber : null }, limit = Math.min(5000, Math.max(10, tries.i.valueAsNumber || 200));
    const mine = ++turn; going = true; found = null; use.hidden = true; start.textContent = 'Stop'; starting();
    let last = 0;
    const r = await improve(app, chosen, wish, limit, () => mine === turn, (n, best) => { if (performance.now() - last < 150) return; last = performance.now(); said.replaceChildren(h('p', {}, `${n} flights tried`), table(null, best, chosen)); }).catch(e => { app.say((e as Error).message); return null; });
    going = false; start.textContent = 'Start'; starting(); if (!dialog.open) { closed(); return; }
    if (!r) { said.replaceChildren(h('p', {}, 'This rocket could not be flown.')); return; }
    const better = r.best.design !== r.before.design; found = r.best; use.hidden = !better;
    said.replaceChildren(h('p', {}, !r.best.good ? `Nothing found that keeps all your wishes.${better ? ' This comes closest.' : ''}` : better ? 'Found a better one.' : 'Nothing better found. Allow more to change, or wider limits.'), table(r.before, r.best, chosen));
  }
  return {
    running: () => going,
    open() {
      if (store.facts.steers) { app.say('This works for rockets that fly straight off the rail. Yours steers itself along a path.'); return; }
      if (store.design.build.air) { app.say('Your air table would not follow the changes. Take it out first, under Air and balance.'); return; }
      if (store.facts.problems.length || !store.facts.report) { app.say('Fix what the rocket still needs first.'); return; }
      starting(); found = null; use.hidden = true; said.replaceChildren();
      list = knobs(store.design, false).map(knob => {
        const id = 'knob-' + knob.id, tell = (x: number) => String(Number(x.toPrecision(3)));
        return { knob, on: h('input', { type: 'checkbox', id, checked: /span|root|tip|size|fill|rail/.test(knob.id) }), low: h('input', { type: 'number', step: 'any', 'aria-label': `${knob.name}, from`, value: tell(knob.low) }), high: h('input', { type: 'number', step: 'any', 'aria-label': `${knob.name}, to`, value: tell(knob.high) }) };
      });
      what.replaceChildren(h('span', { class: 'top' }, 'May change'), h('span', { class: 'top' }, 'Now'), h('span', { class: 'top' }, 'From'), h('span', { class: 'top' }, 'To'),
        ...list.flatMap(l => [h('label', { class: 'check', for: l.on.id }, l.on, l.knob.name), h('span', {}, `${short(l.knob.read(store.design))} ${l.knob.unit}`), l.low, l.high]));
      if (!store.design.own.length) what.append(h('p', { class: 'hint' }, 'Only parts you made yourself can change their shape. The ready-made ones are fixed.'));
      draw(); dialog.showModal();
    },
  };
}
