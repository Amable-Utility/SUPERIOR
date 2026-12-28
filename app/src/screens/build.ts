// Build: pick parts, stack them, look inside, change what they are made of.
import type { Design, Effect, Part, SetValues, SideSet } from '../contract.ts';
import type { App } from '../main.ts';
import { finPoints } from '../view/own.ts';
import { request } from '../flight.ts';
import { climb, type Climb } from '../improve.ts';
import { improveWindow } from './improve.ts';
import { spreadWindow } from './spread.ts';
import { airWindow } from './tables.ts';
import { drawingWindow } from './drawing.ts';
import { fileName, saveFile, stlFile } from '../save.ts';
import { cleanSet, finishes, ownShapes, setOf, fitsAt, footOf, goodWeight, isSurface, isOwn, partList, parts, placeFor, sideItems, toBuild, toItems, toSide, type Item } from '../kit.ts';
import { force } from '../flight.ts';
import { makeScreen } from './make.ts';
import { exact, far, h, icon, iconButton, mass, num, short, volume, choice } from '../ui.ts';

const kinds: [string, string][] = [['', 'All kinds'], ['own', 'Your own parts'], ['nose', 'Noses'], ['escape', 'Escape towers'], ['capsule', 'Capsules'], ['tank', 'Fuel tanks'], ['engine', 'Engines'],
  ['fins', 'Fins'], ['wings', 'Wings'], ['legs', 'Landing legs'], ['brakes', 'Air brakes'], ['structure', 'Joints and tubes'], ['avionics', 'Electronics'], ['payload', 'Payload'], ['recovery', 'Parachutes'], ['rcs', 'Thrusters']];
const materialNames: Record<string, string> = {
  aluminum_2219: 'Aluminium 2219', aluminum_2014: 'Aluminium 2014', aluminum_7075: 'Aluminium 7075', aluminum_6061: 'Aluminium 6061', lox: 'Liquid oxygen', rp1: 'Kerosene', lh2: 'Liquid hydrogen',
};
export const materialName = (id: string) => materialNames[id] ?? (id[0]!.toUpperCase() + id.slice(1)).replace(/_/g, ' ');

export function buildScreen(app: App, root: HTMLElement) {
  const { store, view, core } = app;
  let picked: number | null = null;   // index into items
  let search = '', kind = '', onlyFits = true;
  /** What is being built: the rocket itself, or one of its sets of side boosters. */
  let beside: number | null = null;

  type Tab = 'parts' | 'rocket' | 'balance' | 'stuff' | 'seams';
  // ---- the panel at the bottom ----
  const cards = h('div', { class: 'cards' }), pick = h('div', { class: 'pick', hidden: true });
  const find = h('input', { type: 'search', id: 'part-search', placeholder: 'Search', 'aria-label': 'Search parts', oninput: () => { search = find.value.toLowerCase(); drawParts(); } });
  const pickKind = h('select', { id: 'part-kind', 'aria-label': 'Kind of part', onchange: () => { kind = pickKind.value; drawParts(); } }, kinds.map(([v, t]) => h('option', { value: v }, t)));
  const fitBox = h('input', { type: 'checkbox', id: 'part-fits', checked: true, onchange: () => { onlyFits = fitBox.checked; drawParts(); } });
  const makeOne = h('button', { type: 'button', class: 'tool make', onclick: () => make(null) }, icon('plus') as unknown as Node, 'Make a part');
  const filters = h('div', { class: 'row filters' }, makeOne, pickKind, find, h('label', { class: 'check', for: 'part-fits' }, fitBox, 'Only what fits'));
  const where = h('div', { class: 'where', hidden: true }), moreSides = h('button', { type: 'button', class: 'better', onclick: () => {
    const n = store.design.build.sides?.length ?? 0;
    void store.edit('adding side boosters', d => { (d.build.sides ??= []).push({ stack: [], surface: [], count: 2 }); d.path = null; }).then(() => { workOn(n); tabs.set('parts'); dock.dataset.tab = 'parts'; });
  } }, 'Add side boosters');
  const facts = h('div', { class: 'facts' }), stack = h('ol', { class: 'cards stack' }), rocket = h('div', { class: 'whole' }, h('div', {}, h('div', { class: 'row better' }, h('button', { type: 'button', onclick: () => improver.open() }, 'Improve this rocket'), h('button', { type: 'button', onclick: () => many.open() }, 'Many flights'), h('button', { type: 'button', onclick: () => void drawing.open() }, 'Drawing'), moreSides), facts), stack), stuff = h('div', { class: 'grid stuff' }), seams = h('div', { class: 'grid seams' }), balance = h('div', { class: 'balance' });
  const tabs = choice<Tab>('Show', [['parts', 'Parts'], ['rocket', 'Rocket'], ['balance', 'Air and balance'], ['stuff', 'Materials'], ['seams', 'Joints']], t => { dock.dataset.tab = t; tabs.set(t); shut(false); if (t === 'rocket') drawStack(); if (t === 'balance') void drawBalance(); });
  const cut = h('button', { type: 'button', class: 'tool', 'aria-pressed': 'false', 'aria-label': 'Look inside', title: 'Look inside', onclick: async () => {
    const on = !view.rocket.isOpen;
    cut.setAttribute('aria-pressed', String(on));
    if (on) app.busy('Loading the insides');
    await view.rocket.setCut(on); app.busy(null); view.redraw();
  } }, icon('cut') as unknown as Node, h('span', {}, 'Look inside'));
  const snap = iconButton('camera', 'Save a picture of the view', () => void app.photo());
  const whole = iconButton('look', 'Show the whole rocket', () => view.frame());
  const fold = iconButton('down', 'Hide the panel', () => shut(!dock.classList.contains('shut')));
  const dock = h('section', { class: 'panel dock', 'aria-label': 'Build', 'data-tab': 'parts' }, h('div', { class: 'head' }, tabs.el, filters, h('div', { class: 'row ends' }, cut, snap, whole, fold)), where, pick, cards, rocket, balance, stuff, seams);
  tabs.set('parts');
  function shut(on: boolean) { dock.classList.toggle('shut', on); fold.replaceChildren(icon(on ? 'up' : 'down') as unknown as Node); fold.setAttribute('aria-label', on ? 'Show the panel' : 'Hide the panel'); fold.title = on ? 'Show the panel' : 'Hide the panel'; fitPanels(); view.frame(); }
  // A wheel that only goes up and down also moves the row of cards.
  for (const row of [cards, stack] as HTMLElement[]) row.addEventListener('wheel', e => { if (!e.deltaX && row.scrollWidth > row.clientWidth) { row.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  const chip = h('div', { class: 'chip', role: 'status' });
  const loose = () => !!store.design.build.loose;
  const looseBox = h('input', { type: 'checkbox', id: 'loose', onchange: () => void store.edit(looseBox.checked ? 'turning precision fitting off' : 'turning precision fitting on', d => { if (looseBox.checked) d.build.loose = true; else delete d.build.loose; d.path = null; }).then(() => drawParts()) });
  const notes = h('div', { class: 'notes' }, chip, h('label', { class: 'check loose', for: 'loose', title: 'Parts of any width join. Steps between them stay, and the air pushes on them.' }, looseBox, 'Disable precision fitting'));
  root.append(notes, dock);
  /** Exact widths of the ends that join, or of the body that fins are made for. */
  const widthOf = (p: Part) => {
    if (isSurface(p)) return `For ${exact(p.fits ?? p.diameter_m)}`;
    const at = (id: string) => p.attach_nodes.find(n => n.id === id)?.size_m, a = at('top'), b = at('bottom');
    return a !== undefined && b !== undefined && a !== b ? `${exact(a)} to ${exact(b)}` : `${exact(a ?? b ?? p.diameter_m)} wide`;
  };

  // ---- making a part ----
  const maker = makeScreen(app, saved => {
    maker.el.hidden = true; dock.hidden = notes.hidden = false; fitPanels(); view.showPart(null);
    if (!saved) return;
    const p = parts.get(saved.id); if (!p) return;
    // A new part goes straight onto the rocket if there is a place for it.
    if (saved.isNew && (!items().length || placeFor(p, items(), picked === null ? items().length : picked + 1, loose()) >= 0)) add(p); else app.say(saved.isNew ? `${p.display} is in your parts. Nothing in this rocket has the same width yet.` : `${p.display} saved.`);
  });
  maker.el.hidden = true; root.append(maker.el);
  function make(id: string | null) {
    if (view.rocket.isOpen) cut.click();
    select(null); dock.hidden = notes.hidden = true; maker.el.hidden = false;
    maker.open(id ? store.design.own.find(o => o.id === id)! : null); fitPanels(); view.frame();
  }

  const items = () => beside === null ? store.items : sideItems(store.design.build.sides![beside]!);
  /** Change the list being worked on. */
  const relist = (d: Design, change: (it: Item[]) => void) => {
    if (beside === null) { const it = toItems(d.build); change(it); d.build = { ...d.build, ...toBuild(it) }; }
    else { const s = d.build.sides![beside]!, it = sideItems(s); change(it); d.build.sides![beside] = toSide(s, it); }
    d.path = null;
  };
  const restack = (label: string, change: (it: Item[]) => void) => store.edit(label, d => relist(d, change));
  function workOn(set: number | null) { beside = set; select(null); drawWhere(); }
  function drawWhere() {
    const sets = store.design.build.sides ?? []; if (beside !== null && beside >= sets.length) beside = null;
    where.hidden = !sets.length; moreSides.hidden = sets.length >= 4 || !store.items.length; if (!sets.length) { where.replaceChildren(); return; }
    if (where.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') return;
    const names = sets.map((s, i) => [i, `${engineIn(s) || !s.stack.length ? 'Side boosters' : 'Pods'}${sets.length > 1 ? ` ${i + 1}` : ''}`] as [number, string]), pickOne = choice<number>('Work on', [[-1, 'Rocket'], ...names], v => workOn(v < 0 ? null : v)); pickOne.set(beside ?? -1);
    const s = beside === null ? null : sets[beside]!, k = beside;
    const box = (id: 'count' | 'up_m' | 'turn_deg' | 'gap_m', label: string, low: number, high: number, step: string) => h('label', { for: `side-${id}` }, label, h('input', { type: 'number', id: `side-${id}`, min: low, max: high, step, value: Number((s![id] ?? 0).toFixed(4)), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLElement).blur(); }, onchange: (e: Event) => {
      const i = e.target as HTMLInputElement, x = i.valueAsNumber; i.blur(); if (!(x >= low && x <= high) || id === 'count' && !Number.isInteger(x)) { app.say(`Choose a number from ${short(low)} to ${short(high)}.`); drawWhere(); return; }
      void store.edit('placing the side boosters', d => { d.build.sides![k!]![id] = x; d.path = null; }, `side-${id}-${k}`);
    } }));
    where.replaceChildren(pickOne.el, ...(s ? [box('count', 'How many', 2, 8, '1'), box('up_m', 'Height, m', 0, 200, 'any'), box('turn_deg', 'Turned by, °', -360, 360, 'any'), box('gap_m', 'Gap, m', 0, 5, 'any'),
      h('button', { type: 'button', class: 'link', onclick: () => void store.edit('removing side boosters', d => { d.build.sides!.splice(k!, 1); if (!d.build.sides!.length) delete d.build.sides; d.path = null; }).then(() => workOn(null)) }, 'Remove them')] : []));
  }
  const engineIn = (s: SideSet) => s.stack.some(id => parts.get(id)?.category === 'engine');
  const select = (i: number | null, focus = false) => {
    picked = i; drawPick(); drawStack(); drawParts(); fitPanels();
    const at = i === null ? null : partIndex(i);
    view.rocket.select(at); view.redraw();
    if (focus && at !== null) view.focus(at);
  };
  /** From the list, nose to tail, to the parts as drawn. */
  const partIndex = (i: number) => {
    let n = -1; const l = store.facts.layout;
    if (beside === null) return l.parts.findIndex(p => !p.surface && ++n === i);
    const before = l.sides.slice(0, beside).reduce((a, s) => a + s.places.length * s.layout.parts.length, l.parts.length);
    return before + l.sides[beside]!.layout.parts.findIndex(p => !p.surface && ++n === i);
  };
  view.onPick = at => {
    if (at === null) return select(null);
    let list = store.facts.layout.parts, set: number | null = null; const b = store.design.build;
    if (at >= list.length) { at -= list.length; set = 0; for (const s of store.facts.layout.sides) { const all = s.places.length * s.layout.parts.length; list = s.layout.parts; if (at < all) { at %= list.length; break; } at -= all; set++; } }
    if (set !== beside) { beside = set; drawWhere(); }
    const p = list[at]!; let n = -1;
    if (p.surface) n = set === null ? b.stages.slice(0, p.stage).reduce((a, s) => a + s.stack.length, 0) + b.stages[p.stage]!.surface![p.index]!.on : b.sides![set]!.surface![p.index]!.on;
    else list.slice(0, at + 1).forEach(q => { if (!q.surface) n++; });
    select(n);
  };

  function add(p: Part) {
    const all = items(), near = picked === null ? all.length : isSurface(p) ? picked : picked + 1;
    let at = fitsAt(p, all, near, loose()) ? near : placeFor(p, all, near, loose()), fits = true;
    if (at < 0 && !isSurface(p)) { at = all.length ? near : 0; fits = false; }
    if (!fits && picked === null && parts.get(all.at(-1)?.part ?? '')?.category === 'engine' && !p.separates) at = Math.max(1, all.length - 1);
    if (at < 0) { app.say(`No part in this rocket has the right width for ${p.display}.`); return; }
    void restack(`adding ${p.display}`, it => {
      if (isSurface(p)) { it[at]!.surface = it[at]!.surface.filter(s => parts.get(s.part)!.category !== p.category); it[at]!.surface.push({ part: p.id, offset_y_m: Math.min(0.03, parts.get(it[at]!.part)!.length_m - footOf(p)) }); }
      else it.splice(at, 0, { part: p.id, surface: [] });
    }).then(() => select(at));
    if (!fits) app.say('Added, but it does not fit its neighbours yet. See the note at the top left.');
  }
  /** Whether this part can stand in for the picked one. */
  function swaps(p: Part): boolean {
    const all = items(), old = parts.get(all[picked ?? -1]?.part ?? ''); if (!old || isSurface(p) || p.category !== old.category || p.id === old.id) return false;
    return fitsAt(p, all.filter((_, i) => i !== picked), picked!, loose());
  }
  function swap(p: Part) {
    const at = picked!, old = parts.get(items()[at]!.part)!;
    void restack(`replacing ${old.display}`, it => {
      // Fins stay on if the new part can carry them.
      const keep = it[at]!.surface.filter(s => { const f = parts.get(s.part)!; return (loose() || (f.fits ?? f.diameter_m) === p.diameter_m) && footOf(f) <= p.length_m; }).map(s => ({ ...s, offset_y_m: Math.min(s.offset_y_m, p.length_m - footOf(parts.get(s.part)!)) }));
      it.splice(at, 1, { part: p.id, surface: keep });
    }).then(() => { select(at); app.say(`${old.display} replaced.`); });
  }

  const photo = (p: Part) => { const i = h('img', { alt: '', width: 176, height: 88 }); view.pictures.show(i, p); return i; };
  let drawnParts = '';
  function drawParts() {
    const all = items(), near = picked === null ? all.length : picked + 1;
    const w = store.facts?.weights.parts ?? {};
    const match = partList.filter(p => (!kind || (kind === 'own' ? isOwn(p) : p.category === kind)) && (!search || `${p.display} ${p.family} ${p.category}`.toLowerCase().includes(search)))
      .map(p => ({ p, swap: swaps(p) })).filter(({ p, swap }) => swap || !onlyFits || !all.length || placeFor(p, all, near, loose()) >= 0).sort((a, b) => Number(b.swap) - Number(a.swap));
    const key = JSON.stringify([loose(), all.length, match.map(m => [m.p.model, m.p.display, m.swap, w[m.p.id]?.[0]])]); if (key === drawnParts) return; drawnParts = key;
    cards.scrollLeft = 0;
    cards.replaceChildren(...match.map(({ p, swap: can }) => h('article', { class: 'item', title: p.provenance }, h('b', {}, p.display), photo(p),
      h('div', { class: 'foot' }, h('span', {}, widthOf(p), h('br'), mass(w[p.id]?.[0] ?? 0)), h('span', { class: 'do' }, can && h('button', { type: 'button', 'aria-label': `Replace with ${p.display}`, title: 'Put it in place of the selected part', onclick: () => swap(p) }, 'Swap'), (!can || placeFor(p, all, near, loose()) >= 0) && h('button', { type: 'button', 'aria-label': `Add ${p.display}`, onclick: () => add(p) }, 'Add'))), isOwn(p) && h('button', { type: 'button', class: 'link change', 'aria-label': `Change ${p.display}`, onclick: () => make(p.id) }, 'Change'))));
    if (match.length) cards.append(h('button', { type: 'button', class: 'item new', onclick: () => make(null) }, icon('plus') as unknown as Node, h('b', {}, 'Make a part'), h('span', {}, all.length ? 'As wide as the end of the rocket' : 'Draw it, choose its material')));
    if (!match.length) cards.append(h('p', { class: 'hint' }, kind === 'own' && !partList.some(isOwn) ? 'You have not made any parts yet. Choose “Make a part” to draw one.' : onlyFits ? 'Nothing fits here. Untick “Only what fits” to see everything. Adapters join different widths, and so does “Disable precision fitting” at the top left.' : 'No part has that name.'));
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
  /** A number the player may set in place of ours. Empty means ours. */
  const setField = (id: string, label: string, now: number | undefined, ours: string, most: number, save: (x: number | undefined) => void) => h('label', { for: id }, label,
    h('input', { type: 'number', id, min: 0, max: most, step: 'any', placeholder: ours, value: now ?? '', onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLElement).blur(); }, onchange: (e: Event) => {
      const i = e.target as HTMLInputElement, x = i.valueAsNumber; if (i.value !== '' && !(x >= 0 && x <= most)) { app.say(`Choose a number from 0 to ${short(most)}, or leave it empty.`); i.value = String(now ?? ''); return; }
      save(i.value === '' ? undefined : x);
    } }));
  /** How smooth it is. Empty means as the stage, or ordinary paint. */
  const finishField = (id: string, now: number | undefined, first: string, save: (x: number | undefined) => void) => {
    const e = h('select', { id, onchange: () => save(e.value === '' ? undefined : Number(e.value)) }, h('option', { value: '', selected: now === undefined }, first), finishes.map(([v, t]) => h('option', { value: v, selected: now === v }, `${t}, ${v * 1e6} µm`)), now !== undefined && !finishes.some(f => f[0] === now) && h('option', { value: now, selected: true }, `${short(now * 1e6)} µm`));
    return h('label', { for: id }, 'Surface ', e);
  };
  let moreOpen = false;
  /** Balance point and drag, for those who know better than our formulas. */
  const more = (id: string, name: string, set: SetValues, long: number, height: number, change: (it: Item) => SetValues, i: number) => {
    const put = (k: 'balance_m' | 'cd' | 'rough_m') => (x: number | undefined) => void store.edit(`the values of ${name}`, d => { reweigh(d, i, it => { const v = change(it); if (x === undefined) delete v[k]; else v[k] = x; }); d.path = null; });
    return h('details', { class: 'more weigh', open: moreOpen, ontoggle: (e: Event) => { moreOpen = (e.target as HTMLDetailsElement).open; } }, h('summary', {}, set.balance_m !== undefined || set.cd !== undefined || set.rough_m !== undefined ? 'Balance, drag, surface (set)' : 'Balance, drag, surface'),
      setField(`balance-${id}`, 'Balance point from its foot, m ', set.balance_m, short(height), long, put('balance_m')), setField(`cd-${id}`, 'Drag coefficient ', set.cd, 'from shape', 20, put('cd')), finishField(`finish-${id}`, set.rough_m, 'As the stage', put('rough_m')));
  };
  /** Change one item of the list inside the design. */
  const reweigh = (d: Design, i: number, fn: (it: Item) => void) => { const path = d.path; relist(d, it => fn(it[i]!)); d.path = path; };

  /** The picked part: its weight, its place and its fins. */
  function drawPick() {
    const all = items(), i = picked, it = i === null ? undefined : all[i], w = store.facts.weights.parts; pick.hidden = !it; if (!it || i === null) return;
    // Keep the slider that is being dragged.
    const held = document.activeElement?.id?.startsWith('fin-') ? document.activeElement.id : ''; if (held && pick.dataset.at === String(i) && pick.querySelector('#' + held)) return;
    const p = parts.get(it.part)!; pick.dataset.at = String(i);
    pick.replaceChildren(h('b', {}, p.display),
      weightField(`weight-${i}`, p.display, w[p.id]?.[0] ?? 0, it.dry_kg, (d, kg) => reweigh(d, i, x => { if (kg === undefined) delete x.dry_kg; else x.dry_kg = kg; })),
      more(String(i), p.display, it, p.length_m, w[p.id]?.[1] ?? 0, x => x, i),
      ...(isOwn(p) ? [h('button', { type: 'button', onclick: () => make(p.id) }, 'Change its shape')] : []),
      h('button', { type: 'button', title: 'For 3D printing and drawing programs, life size in millimetres', onclick: async () => { app.say(await saveFile(fileName(p.display, 'stl'), stlFile([view.rocket.bodies()[partIndex(i)]!], 1, view.rocket.bodies()[partIndex(i)]!))); } }, 'Save its shape'),
      h('div', { class: 'acts' },
        iconButton('up', 'Move up', () => move(i, -1), i === 0 ? { disabled: true } : {}), iconButton('down', 'Move down', () => move(i, 1), i === all.length - 1 ? { disabled: true } : {}),
        iconButton('zoom', 'Look closer', () => select(i, true)), iconButton('bin', 'Remove', () => { void restack(`removing ${p.display}`, x => { x.splice(i, 1); }).then(() => select(null)); })),
      ...it.surface.map((s, k) => {
        const f = parts.get(s.part)!, room = p.length_m - footOf(f);
        return h('div', { class: 'fin' }, h('span', {}, f.display),
          weightField(`weight-${i}-${k}`, f.display, w[f.id]?.[0] ?? 0, s.dry_kg, (d, kg) => reweigh(d, i, x => { const y = x.surface[k]!; if (kg === undefined) delete y.dry_kg; else y.dry_kg = kg; })),
          more(`${i}-${k}`, f.display, s, f.length_m, w[f.id]?.[1] ?? 0, x => x.surface[k]!, i),
          room > 0.05 && h('input', { type: 'range', id: `fin-${i}-${k}`, min: 0, max: room, step: room / 100, value: s.offset_y_m, 'aria-label': `Height of ${f.display}`, title: 'Height on the part', oninput: (e: Event) => {
            const y = Number((e.target as HTMLInputElement).value);
            void store.edit(`moving ${f.display}`, d => { const st = beside === null ? d.build.stages : [d.build.sides![beside]!]; let n = i; for (const g of st) { if (n < g.stack.length) { const mine = g.surface!.filter(x => x.on === n)[k]; if (mine) mine.offset_y_m = y; break; } n -= g.stack.length; } }, `fin-${beside}-${i}-${k}`);
          } }),
          iconButton('bin', `Remove ${f.display}`, () => void restack(`removing ${f.display}`, x => { x[i]!.surface.splice(k, 1); })));
      }),
      iconButton('close', 'Unselect this part', () => select(null), { class: 'icon last' }));
  }

  /** The rocket as a row of cards, nose first. */
  function drawStack() {
    const all = items(), w = store.facts.weights.parts, firing = store.facts.report?.firing_order ?? []; let stage = 0;
    const rows: HTMLElement[] = [];
    all.forEach((it, i) => {
      const p = parts.get(it.part)!;
      if (i === 0 || beside === null && p.separates) {
        const side = beside === null ? null : store.facts.report?.sides[beside], r = beside === null ? firing.find(x => x.stage === stage) : undefined;
        rows.push(h('li', { class: 'stage' }, h('b', {}, beside === null ? `Stage ${store.design.build.stages.length - stage}` : `Each of ${store.design.build.sides![beside]!.count}`), h('span', {}, side ? side.thrust_n > 0 ? `Pushes ${force(side.thrust_n)}` : 'No engine' : r ? `Push ${short(r.twr)}× its weight` : store.facts.report ? 'No engine' : ''), side && side.thrust_n > 0 && h('span', {}, `Burns ${num(side.burn_time_s)} s`), r && h('span', {}, `Burns ${num(r.burn_time_s)} s`)));
        stage++;
      }
      rows.push(h('li', { class: 'item' + (i === picked ? ' on' : '') }, h('button', { type: 'button', class: 'over', 'aria-pressed': String(i === picked), 'aria-label': p.display, onclick: () => select(i === picked ? null : i), ondblclick: () => select(i, true) }), h('b', {}, p.display), photo(p),
        h('div', { class: 'foot' }, h('span', {}, it.surface.map(s => parts.get(s.part)!.display).join(', ')), h('span', {}, mass(it.dry_kg ?? w[p.id]?.[0] ?? 0), it.dry_kg !== undefined && ' (set)'))));
    });
    const x = stack.scrollLeft; stack.replaceChildren(...rows); stack.scrollLeft = x;
    // Bring the picked part into view, moving only this row.
    const on = stack.querySelector<HTMLElement>('.on'); if (on) { const a = on.getBoundingClientRect(), b = stack.getBoundingClientRect(); if (a.left < b.left) stack.scrollLeft += a.left - b.left - 12; else if (a.right > b.right) stack.scrollLeft += a.right - b.right + 12; }
  }
  const move = (i: number, by: number) => void restack('moving a part', x => { const [a] = x.splice(i, 1); x.splice(i + by, 0, a!); }).then(() => select(i + by));

  function drawFacts() {
    looseBox.checked = loose();
    const { report: r, layout: l, problems: bad } = store.facts, v = r?.volume, first = r?.firing_order[0];
    if (!store.items.length) { chip.classList.remove('bad'); chip.replaceChildren(icon('plus') as unknown as Node, h('span', {}, 'An empty base. Add a part, or ', h('button', { type: 'button', class: 'link', onclick: () => app.rockets() }, 'open a ready rocket'), '.')); facts.replaceChildren(h('p', { class: 'hint' }, 'Nothing here yet. Add a part first.')); return; }
    const c = flown && flown !== 'going' ? flown : null;
    const warn = bad.length || !c ? null : !c.lifted ? ['It does not lift off', 'The engines push less than the rocket weighs.']
      : c.turned_s !== null ? [`It turns over ${num(c.turned_s)} seconds into the flight`, `${c.least ? `At Mach ${short(c.least.mach)} the air pushes ${c.least.widths < 0 ? `${short(-c.least.widths)} body widths ahead of` : `only ${short(c.least.widths)} body widths behind`} the balance point. ` : ''}Fins grip less at high speed. Make them larger, or move weight forward. The button Improve this rocket can try for you.`]
      : c.least && c.least.widths < 0.5 ? [`Hardly stable at Mach ${short(c.least.mach)}`, `There the air pushes only ${short(c.least.widths)} body widths behind the balance point. Larger fins help, or weight further forward.`] : null;
    chip.classList.toggle('bad', !!bad.length || !!warn);
    chip.replaceChildren(icon(bad.length || warn ? 'warn' : 'good') as unknown as Node, warn ? h('details', {}, h('summary', {}, warn[0]), h('p', {}, warn[1])) : bad.length ? h('details', {}, h('summary', {}, bad.length === 1 ? 'One thing to fix' : `${bad.length} things to fix`), h('ul', {}, bad.map(b => h('li', {}, b)))) : 'Ready to fly');
    const one = (k: string, value: string, note?: string) => h('div', {}, h('dt', {}, k), h('dd', {}, value, note ? h('small', {}, note) : null));
    const sum = v ? v.hardware_m3 + v.propellant_m3 + Math.max(v.empty_m3, 0) : 1;
    facts.replaceChildren(h('dl', {},
      one('Weight', v ? mass(v.total_kg) : '–'), one('Height', `${short(l.length_m)} m`),
      one('Push at liftoff', first ? `${short(first.twr)}×` : '–', first ? 'its weight' : undefined), one('Speed in the tanks', r ? `${short(r.ideal_delta_v_m_s / 1000)} km/s` : '–'),
      ...(flown && flown !== 'going' ? [one('Flies up to', flown.orbit ? 'orbit' : flown.lifted ? far(flown.height_m) : 'stays down'), one('Fastest', `${num(flown.speed_m_s)} m/s`, `Mach ${short(flown.mach)}`), one('Most felt', `${short(flown.felt_g)} g`), one('Least stability', flown.least ? short(flown.least.widths) : '–', flown.least ? 'widths, on the way up' : 'steered')] : flown ? [one('Flies up to', '…')] : []),
      one('Empty weight', v ? mass(v.dry_kg) : '–'), one('Stability', first ? `${short(first.static_margin_cal)}` : '–', first ? (first.steers ? 'widths, steered' : first.static_margin_cal >= 0.995 ? 'widths, stable' : 'widths, may tumble') : undefined),
      ...(first?.flutter_m_s ? [one('Fins may shake from', `${num(first.flutter_m_s)} m/s`, first.flutter_m_s < 340 ? 'thicker fins hold longer' : undefined)] : [])),
      ...(v ? [h('div', { class: 'fill', role: 'img', 'aria-label': `Volume ${volume(v.outside_m3)}: hardware ${volume(v.hardware_m3)}, propellant ${volume(v.propellant_m3)}, empty room ${volume(v.empty_m3)}` },
        ([['hard', v.hardware_m3], ['fuel', v.propellant_m3], ['room', Math.max(v.empty_m3, 0)]] as const).map(([c, x]) => h('i', { class: c, style: `flex:${Math.max(x / sum, 0.004)}` }))),
      h('p', { class: 'hint' }, `Of ${volume(v.outside_m3)}: `, h('b', { class: 'hard' }, volume(v.hardware_m3)), ' hardware, ', h('b', { class: 'fuel' }, volume(v.propellant_m3)), ' propellant, the rest empty room.')] : []));
  }

  /** How the rocket as it is now would fly: tried in the background after every change. */
  let flown: Climb | 'going' | null = null, flyTurn = 0, flyKey = '', flyTimer = 0;
  function flyAhead() {
    const d = store.design, f = store.facts, ready = !!f.report?.firing_order.length && !f.problems.length && (!f.steers || !!d.path) && !!items().length;
    const key = ready ? JSON.stringify([d.build, d.own, d.densities, d.site, d.wind, d.gusts, d.gust_seed, d.weather, d.rail_elevation_deg, d.azimuth_deg, d.path, d.limit_g, d.program]) : '';
    if (key === flyKey) return; flyKey = key; const mine = ++flyTurn; clearTimeout(flyTimer); flown = ready ? 'going' : null;
    if (!ready) return;
    flyTimer = window.setTimeout(async () => {
      const wanted = () => mine === flyTurn && document.body.dataset.mode === 'build' && !improver.running();
      const c = await climb(core, request(app), store.facts.steers, wanted).catch(() => null);
      if (mine !== flyTurn) return; if (!c) { flyKey = ''; flown = null; } else flown = c;
      drawFacts();
    }, 350);
  }
  const many = spreadWindow(app), airTable = airWindow(app), drawing = drawingWindow(app);
  const improver = improveWindow(app, () => { flyTurn++; flyKey = ''; }, () => { flyAhead(); drawFacts(); });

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

  // ---- what each part does to the whole ----
  let mach = 0.3, effectTurn = 0;
  const speedPick = choice<number>('Speed, as a Mach number', [[0.3, 'Mach 0.3'], [0.9, '0.9'], [1.1, '1.1'], [2, '2'], [5, '5']], m => { mach = m; speedPick.set(m); void drawBalance(); }); speedPick.set(mach);
  async function drawBalance() {
    if (dock.dataset.tab !== 'balance' || balance.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') return;
    const mine = ++effectTurn, r = store.facts.report, first = r?.firing_order[0];
    if (!r || !first) { balance.replaceChildren(h('p', { class: 'hint' }, 'Fix the rocket first, then what each part does shows here.')); return; }
    const all = await core.effects(store.design.build, mach).catch(() => [] as Effect[]); if (mine !== effectTurn) return;
    const kg = all.reduce((a, e) => a + e.mass_kg, 0), cg = all.reduce((a, e) => a + e.mass_kg * e.balance_m, 0) / kg, lift = all.reduce((a, e) => a + e.lift, 0), cp = all.reduce((a, e) => a + e.lift * (e.pressure_m ?? 0), 0) / lift, cd = all.reduce((a, e) => a + e.cd, 0), wide = store.facts.layout.diameter_m;
    const spin = all.reduce((a, e) => a + e.spins * e.holds_spin, 0) / (all.reduce((a, e) => a + e.holds_spin, 0) || 1), turns = Math.abs(spin) > 1e-6;
    const called = (e: Effect) => { const s = e.side === null ? store.design.build.stages[e.stage]! : store.design.build.sides![e.side]!; return `${parts.get(e.surface ? s.surface![e.index]!.part : s.stack[e.index]!)?.display ?? ''}${e.side === null ? '' : `, ${(s as SideSet).count} beside`}`; };
    const head = ['Part', 'Weight', 'Balance from nose', 'Drag', 'Holds it straight', ...(turns ? ['Spin alone, 100 m/s'] : [])];
    balance.replaceChildren(h('div', {}, sideView(cg, cp), h('p', { class: 'hint' }, `${short((cp - cg) / wide)} body widths between the two. ${cp > cg ? 'The air pushes behind the balance point, which keeps it straight.' : 'The air pushes ahead of the balance point: it needs steering.'}${turns ? ` It settles at ${short(Math.abs(spin) * 100)} turns a second at 100 m/s.` : ''}`),
      h('details', { open: !!store.items.find(i => i.stage?.set && Object.keys(i.stage.set).length) }, h('summary', {}, 'Set the values of a whole stage'), ...store.design.build.stages.map((s, n) => {
        const put = (k: keyof SetValues) => (x: number | undefined) => void store.edit(`the values of stage ${n + 1}`, d => { const st = d.build.stages[n]!, set = setOf(st.set_stage); if (x === undefined) delete set[k]; else set[k] = x; if (Object.keys(set).length) st.set_stage = cleanSet(set); else delete st.set_stage; d.path = null; });
        const long = s.stack.reduce((a, id) => a + parts.get(id)!.length_m, 0), set = s.set_stage ?? {}, own = all.filter(e => e.side === null && e.stage === n);
        return h('div', {}, h('b', {}, `Stage ${store.design.build.stages.length - n}`), h('div', { class: 'setrow' }, setField(`stage-kg-${n}`, 'Empty weight, kg', set.dry_kg, 'added up', 1e7, put('dry_kg')), setField(`stage-balance-${n}`, 'Balance from its foot, m', set.balance_m, 'worked out', long, put('balance_m')), setField(`stage-cd-${n}`, 'Drag coefficient', set.cd, short(own.reduce((a, e) => a + e.cd, 0)), 20, put('cd')), finishField(`stage-finish-${n}`, set.rough_m, 'Ordinary paint', put('rough_m'))));
      }))),
      h('div', { class: 'shares' }, h('div', { class: 'row' }, speedPick.el, h('button', { type: 'button', class: 'better', onclick: () => airTable.open() }, store.design.build.air ? 'Air table in use' : 'Use my own drag table')), store.design.build.air && h('p', { class: 'hint' }, 'The rocket flies with your table. The shares below are still our own.'), h('table', {}, h('thead', {}, h('tr', {}, head.map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...all.map(e => h('tr', {}, h('td', {}, called(e)), h('td', {}, mass(e.mass_kg)), h('td', {}, `${short(e.balance_m)} m`), h('td', {}, `${num(100 * e.cd / cd)}%`),
        h('td', {}, Math.abs(e.lift) < 1e-6 ? '–' : `${e.lift * (e.pressure_m! - cg) >= 0 ? '+' : '−'}${short(Math.abs(e.lift * (e.pressure_m! - cg) / lift / wide))}`), turns && h('td', {}, e.spins ? short(Math.abs(e.spins) * 100) : '–'))),
        h('tr', {}, h('td', {}, 'Whole rocket'), h('td', {}, mass(kg)), h('td', {}, `${short(cg)} m`), h('td', {}, `Cd ${short(cd)}`), h('td', {}, short((cp - cg) / wide)), turns && h('td', {}, short(Math.abs(spin) * 100)))))));
  }
  /** The rocket lying on its side, nose left, with its two important points. */
  function sideView(cg: number, cp: number): Node {
    const l = store.facts.layout, W = 400, H = 84, wide = (q: typeof l) => Math.max(...q.parts.map(p => p.part.diameter_m / 2 + (p.part.fins?.span_m ?? 0))), out = Math.max(wide(l), ...l.sides.map(s => wide(s.layout) + Math.hypot(s.places[0]!.at.x, s.places[0]!.at.z))), k = Math.min((W - 16) / l.length_m, (H - 34) / 2 / out), mid = (H - 22) / 2, x0 = (W - l.length_m * k) / 2;
    const X = (s: number) => (x0 + s * k).toFixed(1), s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.setAttribute('class', 'side'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', `Balance point ${short(cg)} m from the nose, centre of air forces ${short(cp)} m`);
    let d = ''; const draw = (q: typeof l, up: number, mid: number) => { for (const p of q.parts) {
      const top = l.length_m - up - p.base_m - p.part.length_m;
      if (p.surface) { const f = p.part.fins, own = ownShapes.get(p.part.model)?.sketch; if (!f || own && !own.fins) continue; const r = p.part.diameter_m / 2, pts = own ? finPoints(own) : [[0, 0], [f.sweep_length_m ?? 0, f.span_m], [(f.sweep_length_m ?? 0) + f.tip_chord_m, f.span_m], [p.part.length_m, 0]]; for (const way of [1, -1]) d += `<path d="M${pts.map(([a, b]) => `${X(top + a!)} ${(mid - way * (r + b!) * k).toFixed(1)}`).join('L')}Z"/>`; continue; }
      const o = p.part.outline_m ?? [[0, p.part.diameter_m / 2], [p.part.length_m, p.part.diameter_m / 2]];
      d += `<path d="M${[...o.map(([a, r]) => `${X(top + a)} ${(mid - r * k).toFixed(1)}`), ...[...o].reverse().map(([a, r]) => `${X(top + a)} ${(mid + r * k).toFixed(1)}`)].join('L')}Z"/>`;
    } };
    // Boosters show above and below, wherever they really stand around it.
    for (const s of l.sides) for (const way of [1, -1]) draw(s.layout, s.places[0]!.at.y, mid - way * Math.hypot(s.places[0]!.at.x, s.places[0]!.at.z) * k);
    draw(l, 0, mid);
    const near = Math.abs(cg - cp) * k < 130, left = cg < cp, tag = (x: number, first: boolean) => `x="${near ? (first ? Math.min(Number(X(x)) + 8, (Number(X(cg)) + Number(X(cp))) / 2 - 5) : Math.max(Number(X(x)) - 8, (Number(X(cg)) + Number(X(cp))) / 2 + 5)) : X(x)}" text-anchor="${near ? (first ? 'end' : 'start') : 'middle'}"`;
    s.innerHTML = `${d}<circle class="cg" cx="${X(cg)}" cy="${mid}" r="4.5"/><circle class="cp" cx="${X(cp)}" cy="${mid}" r="6.5"/><text ${tag(cg, left)} y="${H - 5}">balance point</text><text ${tag(cp, !left)} y="${H - 5}">air pushes here</text>`;
    return s;
  }

  function fitPanels() { view.setInsets({ left: 0, right: 0, top: innerWidth <= 640 ? 96 : 60, bottom: innerHeight - (dock.hidden ? maker.el : dock).getBoundingClientRect().top }); }

  store.on(() => {
    if (!store.facts) return;
    drawWhere(); if (picked !== null && picked >= items().length) picked = null;
    flyAhead(); drawFacts(); drawPick(); drawStack(); drawParts(); drawStuff(); drawSeams(); void drawBalance();
  });
  return {
    enter() { flyAhead(); drawFacts(); view.mode = 'orbit'; view.moment = null; view.setLive(false); fitPanels(); view.frame(); if (picked !== null) select(picked); },
    leave() { if (dock.hidden) maker.cancel(); view.rocket.select(null); if (view.rocket.isOpen) { cut.setAttribute('aria-pressed', 'false'); void view.rocket.setCut(false); } view.onHover?.(null, 0, 0); },
    resize: fitPanels,
  };
}
