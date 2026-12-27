// Build: pick parts, stack them, look inside, change what they are made of.
import type { Design, Part } from '../contract.ts';
import type { App } from '../main.ts';
import { fitsAt, goodWeight, isSurface, isOwn, partList, parts, placeFor, toBuild, toItems, type Item } from '../kit.ts';
import { force } from '../flight.ts';
import { makeScreen } from './make.ts';
import { h, icon, iconButton, mass, num, short, volume, choice } from '../ui.ts';

const kinds: [string, string][] = [['', 'All kinds'], ['own', 'Your own parts'], ['nose', 'Noses'], ['escape', 'Escape towers'], ['capsule', 'Capsules'], ['tank', 'Fuel tanks'], ['engine', 'Engines'],
  ['fins', 'Fins'], ['wings', 'Wings'], ['structure', 'Joints and tubes'], ['avionics', 'Electronics'], ['payload', 'Payload'], ['recovery', 'Parachutes'], ['rcs', 'Thrusters']];
const materialNames: Record<string, string> = {
  aluminum_2219: 'Aluminium 2219', aluminum_2014: 'Aluminium 2014', aluminum_7075: 'Aluminium 7075', aluminum_6061: 'Aluminium 6061', lox: 'Liquid oxygen', rp1: 'Kerosene', lh2: 'Liquid hydrogen',
};
export const materialName = (id: string) => materialNames[id] ?? (id[0]!.toUpperCase() + id.slice(1)).replace(/_/g, ' ');

export function buildScreen(app: App, root: HTMLElement) {
  const { store, view } = app;
  let picked: number | null = null;   // index into items
  let search = '', kind = '', onlyFits = true;

  type Tab = 'parts' | 'rocket' | 'stuff' | 'seams';
  // ---- the panel at the bottom ----
  const cards = h('div', { class: 'cards' }), pick = h('div', { class: 'pick', hidden: true });
  const find = h('input', { type: 'search', id: 'part-search', placeholder: 'Search', 'aria-label': 'Search parts', oninput: () => { search = find.value.toLowerCase(); drawParts(); } });
  const pickKind = h('select', { id: 'part-kind', 'aria-label': 'Kind of part', onchange: () => { kind = pickKind.value; drawParts(); } }, kinds.map(([v, t]) => h('option', { value: v }, t)));
  const fitBox = h('input', { type: 'checkbox', id: 'part-fits', checked: true, onchange: () => { onlyFits = fitBox.checked; drawParts(); } });
  const makeOne = h('button', { type: 'button', class: 'tool make', onclick: () => make(null) }, icon('plus') as unknown as Node, 'Make a part');
  const filters = h('div', { class: 'row filters' }, makeOne, pickKind, find, h('label', { class: 'check', for: 'part-fits' }, fitBox, 'Only what fits'));
  const facts = h('div', { class: 'facts' }), stack = h('ol', { class: 'cards stack' }), rocket = h('div', { class: 'whole' }, facts, stack), stuff = h('div', { class: 'grid stuff' }), seams = h('div', { class: 'grid seams' });
  const tabs = choice<Tab>('Show', [['parts', 'Parts'], ['rocket', 'Rocket'], ['stuff', 'Materials'], ['seams', 'Joints']], t => { dock.dataset.tab = t; tabs.set(t); shut(false); if (t === 'rocket') drawStack(); });
  const cut = h('button', { type: 'button', class: 'tool', 'aria-pressed': 'false', 'aria-label': 'Look inside', title: 'Look inside', onclick: async () => {
    const on = !view.rocket.isOpen;
    cut.setAttribute('aria-pressed', String(on));
    if (on) app.busy('Loading the insides');
    await view.rocket.setCut(on); app.busy(null); view.redraw();
  } }, icon('cut') as unknown as Node, h('span', {}, 'Look inside'));
  const whole = iconButton('look', 'Show the whole rocket', () => view.frame());
  const fold = iconButton('down', 'Hide the panel', () => shut(!dock.classList.contains('shut')));
  const dock = h('section', { class: 'panel dock', 'aria-label': 'Build', 'data-tab': 'parts' }, h('div', { class: 'head' }, tabs.el, filters, h('div', { class: 'row ends' }, cut, whole, fold)), pick, cards, rocket, stuff, seams);
  tabs.set('parts');
  function shut(on: boolean) { dock.classList.toggle('shut', on); fold.replaceChildren(icon(on ? 'up' : 'down') as unknown as Node); fold.setAttribute('aria-label', on ? 'Show the panel' : 'Hide the panel'); fold.title = on ? 'Show the panel' : 'Hide the panel'; fitPanels(); view.frame(); }
  // A wheel that only goes up and down also moves the row of cards.
  for (const row of [cards, stack] as HTMLElement[]) row.addEventListener('wheel', e => { if (!e.deltaX && row.scrollWidth > row.clientWidth) { row.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  const chip = h('div', { class: 'chip', role: 'status' });
  root.append(chip, dock);

  // ---- making a part ----
  const maker = makeScreen(app, saved => {
    maker.el.hidden = true; dock.hidden = chip.hidden = false; fitPanels(); view.showPart(null);
    if (!saved) return;
    const p = parts.get(saved.id); if (!p) return;
    // A new part goes straight onto the rocket if there is a place for it.
    if (saved.isNew && (!items().length || placeFor(p, items(), picked === null ? items().length : picked + 1) >= 0)) add(p); else app.say(saved.isNew ? `${p.display} is in your parts. Nothing in this rocket has the same width yet.` : `${p.display} saved.`);
  });
  maker.el.hidden = true; root.append(maker.el);
  function make(id: string | null) {
    if (view.rocket.isOpen) cut.click();
    select(null); dock.hidden = chip.hidden = true; maker.el.hidden = false;
    maker.open(id ? store.design.own.find(o => o.id === id)! : null); fitPanels(); view.frame();
  }

  const items = () => store.items;
  const select = (i: number | null, focus = false) => {
    picked = i; drawPick(); drawStack(); drawParts(); fitPanels();
    const at = i === null ? null : partIndex(i);
    view.rocket.select(at); view.redraw();
    if (focus && at !== null) view.focus(at);
  };
  /** From the list, nose to tail, to the parts as drawn. */
  const partIndex = (i: number) => {
    let n = -1;
    return store.facts.layout.parts.findIndex(p => !p.surface && ++n === i);
  };
  view.onPick = at => {
    if (at === null) return select(null);
    const p = store.facts.layout.parts[at]!;
    let n = -1;
    if (p.surface) {
      const s = store.design.build.stages[p.stage]!.surface![p.index]!;
      n = store.design.build.stages.slice(0, p.stage).reduce((a, s) => a + s.stack.length, 0) + s.on;
    } else store.facts.layout.parts.slice(0, at + 1).forEach(q => { if (!q.surface) n++; });
    select(n);
  };

  function add(p: Part) {
    const all = items(), near = picked === null ? all.length : isSurface(p) ? picked : picked + 1;
    let at = fitsAt(p, all, near) ? near : placeFor(p, all, near), fits = true;
    if (at < 0 && !isSurface(p)) { at = all.length ? near : 0; fits = false; }
    if (at < 0) { app.say(`No part in this rocket is the right width for ${p.display}.`); return; }
    void store.restack(`adding ${p.display}`, it => {
      if (isSurface(p)) { it[at]!.surface = it[at]!.surface.filter(s => parts.get(s.part)!.category !== p.category); it[at]!.surface.push({ part: p.id, offset_y_m: Math.min(0.03, parts.get(it[at]!.part)!.length_m - p.length_m) }); }
      else it.splice(at, 0, { part: p.id, surface: [] });
    }).then(() => select(at));
    if (!fits) app.say('Added, but it does not fit its neighbours yet. See the note at the top left.');
  }
  /** Whether this part can stand in for the picked one. */
  function swaps(p: Part): boolean {
    const all = items(), old = parts.get(all[picked ?? -1]?.part ?? ''); if (!old || isSurface(p) || p.category !== old.category || p.id === old.id) return false;
    return fitsAt(p, all.filter((_, i) => i !== picked), picked!);
  }
  function swap(p: Part) {
    const at = picked!, old = parts.get(items()[at]!.part)!;
    void store.restack(`replacing ${old.display}`, it => {
      // Fins stay on if the new part can carry them.
      const keep = it[at]!.surface.filter(s => { const f = parts.get(s.part)!; return (f.fits ?? f.diameter_m) === p.diameter_m && f.length_m <= p.length_m; }).map(s => ({ ...s, offset_y_m: Math.min(s.offset_y_m, p.length_m - parts.get(s.part)!.length_m) }));
      it.splice(at, 1, { part: p.id, surface: keep });
    }).then(() => { select(at); app.say(`${old.display} replaced.`); });
  }

  const photo = (p: Part) => { const i = h('img', { alt: '', width: 176, height: 88 }); view.pictures.show(i, p); return i; };
  let drawnParts = '';
  function drawParts() {
    const all = items(), near = picked === null ? all.length : picked + 1;
    const w = store.facts?.weights.parts ?? {};
    const match = partList.filter(p => (!kind || (kind === 'own' ? isOwn(p) : p.category === kind)) && (!search || `${p.display} ${p.family} ${p.category}`.toLowerCase().includes(search)))
      .map(p => ({ p, swap: swaps(p) })).filter(({ p, swap }) => swap || !onlyFits || !all.length || placeFor(p, all, near) >= 0).sort((a, b) => Number(b.swap) - Number(a.swap));
    const key = JSON.stringify([match.map(m => [m.p.model, m.p.display, m.swap, w[m.p.id]?.[0]])]); if (key === drawnParts) return; drawnParts = key;
    cards.scrollLeft = 0;
    cards.replaceChildren(...match.map(({ p, swap: can }) => h('article', { class: 'item', title: p.provenance }, h('b', {}, p.display), photo(p),
      h('div', { class: 'foot' }, h('span', {}, `${short(p.diameter_m)} m wide`, h('br'), mass(w[p.id]?.[0] ?? 0)), h('button', { type: 'button', 'aria-label': `${can ? 'Replace with' : 'Add'} ${p.display}`, onclick: () => can ? swap(p) : add(p) }, can ? 'Replace' : 'Add')), isOwn(p) && h('button', { type: 'button', class: 'link change', 'aria-label': `Change ${p.display}`, onclick: () => make(p.id) }, 'Change'))));
    if (match.length) cards.append(h('button', { type: 'button', class: 'item new', onclick: () => make(null) }, icon('plus') as unknown as Node, h('b', {}, 'Make a part'), h('span', {}, all.length ? 'As wide as the end of the rocket' : 'Draw it, choose its material')));
    if (!match.length) cards.append(h('p', { class: 'hint' }, kind === 'own' && !partList.some(isOwn) ? 'You have not made any parts yet. Choose “Make a part” to draw one.' : onlyFits ? 'Nothing fits here. Untick “Only what fits” to see everything. Adapters join different widths.' : 'No part has that name.'));
  }

  /** Type in a part's own weight. Volume times density is always one click away. */
  function weightField(id: string, name: string, own: number, set: number | undefined, change: (d: Design, kg: number | undefined) => void) {
    const save = (kg: number | undefined) => void store.edit(`the weight of ${name}`, d => { change(d, kg); d.path = null; });
    return h('div', { class: 'weigh' }, h('label', { for: id }, 'Empty weight, kg'),
      h('input', { type: 'number', id, min: 0.001, step: 'any', value: Number((set ?? own).toPrecision(6)), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLElement).blur(); }, onchange: (e: Event) => {
        const x = (e.target as HTMLInputElement).valueAsNumber;
        if (!goodWeight(x)) { app.say('A weight must be between 0.001 kg and 10,000,000 kg.'); drawStack(); return; }
        save(Math.abs(x - own) < own * 1e-5 ? undefined : x);
      } }), set !== undefined && h('button', { type: 'button', class: 'link', onclick: () => save(undefined) }, `Back to ${mass(own)}`));
  }
  /** Change one item of the list inside the design. */
  const reweigh = (d: Design, i: number, fn: (it: Item) => void) => { const it = toItems(d.build); fn(it[i]!); d.build = toBuild(it); };

  /** The picked part: its weight, its place and its fins. */
  function drawPick() {
    const all = items(), i = picked, it = i === null ? undefined : all[i], w = store.facts.weights.parts; pick.hidden = !it; if (!it || i === null) return;
    // Keep the slider that is being dragged.
    const held = document.activeElement?.id?.startsWith('fin-') ? document.activeElement.id : ''; if (held && pick.dataset.at === String(i) && pick.querySelector('#' + held)) return;
    const p = parts.get(it.part)!; pick.dataset.at = String(i);
    pick.replaceChildren(h('b', {}, p.display),
      weightField(`weight-${i}`, p.display, w[p.id]?.[0] ?? 0, it.dry_kg, (d, kg) => reweigh(d, i, x => { if (kg === undefined) delete x.dry_kg; else x.dry_kg = kg; })),
      ...(isOwn(p) ? [h('button', { type: 'button', onclick: () => make(p.id) }, 'Change its shape')] : []),
      h('div', { class: 'acts' },
        iconButton('up', 'Move up', () => move(i, -1), i === 0 ? { disabled: true } : {}), iconButton('down', 'Move down', () => move(i, 1), i === all.length - 1 ? { disabled: true } : {}),
        iconButton('zoom', 'Look closer', () => select(i, true)), iconButton('bin', 'Remove', () => { void store.restack(`removing ${p.display}`, x => { x.splice(i, 1); }).then(() => select(null)); })),
      ...it.surface.map((s, k) => {
        const f = parts.get(s.part)!, room = p.length_m - f.length_m;
        return h('div', { class: 'fin' }, h('span', {}, f.display),
          weightField(`weight-${i}-${k}`, f.display, w[f.id]?.[0] ?? 0, s.dry_kg, (d, kg) => reweigh(d, i, x => { const y = x.surface[k]!; if (kg === undefined) delete y.dry_kg; else y.dry_kg = kg; })),
          room > 0.05 && h('input', { type: 'range', id: `fin-${i}-${k}`, min: 0, max: room, step: room / 100, value: s.offset_y_m, 'aria-label': `Height of ${f.display}`, title: 'Height on the part', oninput: (e: Event) => {
            const y = Number((e.target as HTMLInputElement).value);
            void store.edit(`moving ${f.display}`, d => { const st = d.build.stages; let n = i; for (const g of st) { if (n < g.stack.length) { const mine = g.surface!.filter(x => x.on === n)[k]; if (mine) mine.offset_y_m = y; break; } n -= g.stack.length; } }, `fin-${i}-${k}`);
          } }),
          iconButton('bin', `Remove ${f.display}`, () => void store.restack(`removing ${f.display}`, x => { x[i]!.surface.splice(k, 1); })));
      }),
      iconButton('close', 'Let go of this part', () => select(null), { class: 'icon last' }));
  }

  /** The rocket as a row of cards, nose first. */
  function drawStack() {
    const all = items(), w = store.facts.weights.parts, firing = store.facts.report?.firing_order ?? []; let stage = 0;
    const rows: HTMLElement[] = [];
    all.forEach((it, i) => {
      const p = parts.get(it.part)!;
      if (i === 0 || p.separates) {
        const r = firing.find(x => x.stage === stage);
        rows.push(h('li', { class: 'stage' }, h('b', {}, `Stage ${store.design.build.stages.length - stage}`), h('span', {}, r ? `Push ${short(r.twr)}× its weight` : store.facts.report ? 'No engine' : ''), r && h('span', {}, `Burns ${num(r.burn_time_s)} s`)));
        stage++;
      }
      rows.push(h('li', { class: 'item' + (i === picked ? ' on' : '') }, h('button', { type: 'button', class: 'over', 'aria-pressed': String(i === picked), 'aria-label': p.display, onclick: () => select(i === picked ? null : i), ondblclick: () => select(i, true) }), h('b', {}, p.display), photo(p),
        h('div', { class: 'foot' }, h('span', {}, it.surface.map(s => parts.get(s.part)!.display).join(', ')), h('span', {}, mass(it.dry_kg ?? w[p.id]?.[0] ?? 0), it.dry_kg !== undefined && ' (set)'))));
    });
    const x = stack.scrollLeft; stack.replaceChildren(...rows); stack.scrollLeft = x;
    // Bring the picked part into view, moving only this row.
    const on = stack.querySelector<HTMLElement>('.on'); if (on) { const a = on.getBoundingClientRect(), b = stack.getBoundingClientRect(); if (a.left < b.left) stack.scrollLeft += a.left - b.left - 12; else if (a.right > b.right) stack.scrollLeft += a.right - b.right + 12; }
  }
  const move = (i: number, by: number) => void store.restack('moving a part', x => { const [a] = x.splice(i, 1); x.splice(i + by, 0, a!); }).then(() => select(i + by));

  function drawFacts() {
    const { report: r, layout: l, problems: bad } = store.facts, v = r?.volume, first = r?.firing_order[0];
    if (!items().length) { chip.classList.remove('bad'); chip.replaceChildren(icon('plus') as unknown as Node, 'An empty base. Add a part, or make your own.'); facts.replaceChildren(h('p', { class: 'hint' }, 'Nothing here yet. Add a part first.')); return; }
    chip.classList.toggle('bad', !!bad.length);
    chip.replaceChildren(icon(bad.length ? 'warn' : 'good') as unknown as Node, bad.length ? h('details', {}, h('summary', {}, bad.length === 1 ? 'One thing to fix' : `${bad.length} things to fix`), h('ul', {}, bad.map(b => h('li', {}, b)))) : 'Ready to fly');
    const one = (k: string, value: string, note?: string) => h('div', {}, h('dt', {}, k), h('dd', {}, value, note ? h('small', {}, note) : null));
    const sum = v ? v.hardware_m3 + v.propellant_m3 + Math.max(v.empty_m3, 0) : 1;
    facts.replaceChildren(h('dl', {},
      one('Weight', v ? mass(v.total_kg) : '–'), one('Height', `${short(l.length_m)} m`),
      one('Push at liftoff', first ? `${short(first.twr)}×` : '–', first ? 'its weight' : undefined), one('Speed it can add', r ? `${short(r.ideal_delta_v_m_s / 1000)} km/s` : '–'),
      one('Empty weight', v ? mass(v.dry_kg) : '–'), one('Stability', first ? `${short(first.static_margin_cal)}` : '–', first ? (first.steers ? 'widths, steered' : first.static_margin_cal >= 0.995 ? 'widths, stable' : 'widths, may tumble') : undefined)),
      ...(v ? [h('div', { class: 'fill', role: 'img', 'aria-label': `Volume ${volume(v.outside_m3)}: hardware ${volume(v.hardware_m3)}, propellant ${volume(v.propellant_m3)}, empty room ${volume(v.empty_m3)}` },
        ([['hard', v.hardware_m3], ['fuel', v.propellant_m3], ['room', Math.max(v.empty_m3, 0)]] as const).map(([c, x]) => h('i', { class: c, style: `flex:${Math.max(x / sum, 0.004)}` }))),
      h('p', { class: 'hint' }, `Of ${volume(v.outside_m3)}: `, h('b', { class: 'hard' }, volume(v.hardware_m3)), ' hardware, ', h('b', { class: 'fuel' }, volume(v.propellant_m3)), ' propellant, the rest empty room.')] : []));
  }

  function drawStuff() {
    const { report: r, weights: w } = store.facts, used = Object.entries(r?.volume?.materials ?? {}).sort((a, b) => b[1].kg - a[1].kg);
    if (stuff.contains(document.activeElement)) return;
    stuff.replaceChildren(h('p', { class: 'hint' }, 'Weight is volume times density. Change a density, in kg per cubic metre, and the rocket is weighed again. A weight you typed in stays.'),
      ...used.map(([id, a]) => {
        const real = w.real[id]!, now = w.densities[id]!, changed = store.design.densities[id] !== undefined;
        return h('div', { class: 'stuffrow' }, h('label', { for: 'density-' + id }, h('b', {}, materialName(id)), h('span', {}, `${volume(a.m3)}, ${mass(a.kg)}`)),
          h('input', { type: 'number', id: 'density-' + id, min: 1, max: 25000, step: 1, value: Math.round(now * 10) / 10, onchange: (e: Event) => {
            const x = Number((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur();
            if (!(x >= 1 && x <= 25000)) { app.say('A density must be between 1 and 25,000 kg per cubic metre.'); drawStuff(); return; }
            void store.edit(`the density of ${materialName(id)}`, d => { if (Math.abs(x - real) < 0.06) delete d.densities[id]; else d.densities[id] = x; d.path = null; });
          } }), changed && h('button', { type: 'button', class: 'link', onclick: () => void store.edit(`the density of ${materialName(id)}`, d => { delete d.densities[id]; d.path = null; }) }, `Real: ${num(real)}`));
      }), ...(used.length ? [] : [h('p', { class: 'hint' }, 'Fix the rocket first, then its materials show here.')]));
  }

  /** What it takes to break the rocket apart, joint by joint from the nose down. */
  function drawSeams() {
    const r = store.facts.report, name = (p: { stage: number; index: number; surface: boolean }) => { const s = store.design.build.stages[p.stage]!; return parts.get(p.surface ? s.surface![p.index]!.part : s.stack[p.index]!)?.display ?? ''; };
    seams.replaceChildren(h('p', { class: 'hint' }, r ? 'The force that breaks each joint, worked out from the metal in its walls. A crash is felt here first.' : 'Fix the rocket first, then its joints show here.'),
      ...(r?.joints ?? []).map(({ above, below, holds: x }) => {
        const one = (k: string, n: number | null, how: 'pull' | 'bend' = 'pull') => h('div', {}, h('dt', {}, k), h('dd', {}, n === null ? '–' : force(n, how)));
        return h('div', { class: 'seam' }, h('b', {}, below.surface ? `${name(below)}, each` : `${name(above)} to ${name(below)}`),
          h('dl', {}, one('Pull', x.pull_n), one('Squeeze', x.push_n), one('Sideways', x.side_n), one('Bend', x.bend_nm[0], 'bend')));
      }));
  }

  function fitPanels() { view.setInsets({ left: 0, right: 0, top: innerWidth <= 640 ? 110 : 20, bottom: innerHeight - (dock.hidden ? maker.el : dock).getBoundingClientRect().top }); }

  store.on(() => {
    if (!store.facts) return;
    if (picked !== null && picked >= items().length) picked = null;
    drawFacts(); drawPick(); drawStack(); drawParts(); drawStuff(); drawSeams();
  });
  return {
    enter() { view.mode = 'orbit'; view.moment = null; view.setLive(false); fitPanels(); view.frame(); if (picked !== null) select(picked); },
    leave() { if (dock.hidden) maker.cancel(); view.rocket.select(null); if (view.rocket.isOpen) { cut.setAttribute('aria-pressed', 'false'); void view.rocket.setCut(false); } view.onHover?.(null, 0, 0); },
    resize: fitPanels,
  };
}
