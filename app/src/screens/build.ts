// Build: pick parts, stack them, look inside, change what they are made of.
import type { Design, Part } from '../contract.ts';
import type { App } from '../main.ts';
import { fitsAt, goodWeight, isSurface, partList, parts, placeFor, toBuild, toItems, type Item } from '../kit.ts';
import { force } from '../flight.ts';
import { h, icon, iconButton, mass, num, short, volume, choice } from '../ui.ts';

const kinds: [string, string][] = [['', 'All kinds'], ['nose', 'Noses'], ['escape', 'Escape towers'], ['capsule', 'Capsules'], ['tank', 'Fuel tanks'], ['engine', 'Engines'],
  ['fins', 'Fins'], ['wings', 'Wings'], ['structure', 'Joints and tubes'], ['avionics', 'Electronics'], ['payload', 'Payload'], ['recovery', 'Parachutes'], ['rcs', 'Thrusters']];
const materialNames: Record<string, string> = {
  aluminum_2219: 'Aluminium 2219', aluminum_2014: 'Aluminium 2014', aluminum_7075: 'Aluminium 7075', aluminum_6061: 'Aluminium 6061', lox: 'Liquid oxygen', rp1: 'Kerosene', lh2: 'Liquid hydrogen',
};
export const materialName = (id: string) => materialNames[id] ?? (id[0]!.toUpperCase() + id.slice(1)).replace(/_/g, ' ');

export function buildScreen(app: App, root: HTMLElement) {
  const { store, view } = app;
  let picked: number | null = null;   // index into items
  let search = '', kind = '', onlyFits = true;

  // ---- parts to add ----
  const list = h('div', { class: 'parts' });
  const find = h('input', { type: 'search', id: 'part-search', placeholder: 'Search parts', 'aria-label': 'Search parts', oninput: () => { search = find.value.toLowerCase(); drawParts(); } });
  const pickKind = h('select', { id: 'part-kind', 'aria-label': 'Kind of part', onchange: () => { kind = pickKind.value; drawParts(); } }, kinds.map(([v, t]) => h('option', { value: v }, t)));
  const fitBox = h('input', { type: 'checkbox', id: 'part-fits', checked: true, onchange: () => { onlyFits = fitBox.checked; drawParts(); } });
  const where = h('p', { class: 'hint' });
  const left = h('section', { class: 'panel left', 'aria-label': 'Add parts' }, h('div', { class: 'fields' }, find, pickKind, h('label', { class: 'check', for: 'part-fits' }, fitBox, 'Only parts that fit')), where, list);

  // ---- the rocket ----
  const facts = h('div', { class: 'facts' }), stack = h('ol', { class: 'stack' }), stuff = h('div', { class: 'stuff' }), seams = h('div', { class: 'seams' }), problems = h('div', { class: 'problems', role: 'status' });
  const tabs = choice<'stack' | 'stuff' | 'seams'>('Show', [['stack', 'Parts'], ['stuff', 'Materials'], ['seams', 'Joints']], t => { right.dataset.tab = t; tabs.set(t); });
  const right = h('section', { class: 'panel right', 'aria-label': 'Your rocket', 'data-tab': 'stack' }, facts, problems, tabs.el, stack, stuff, seams);
  tabs.set('stack');

  const side = choice<'left' | 'right'>('Panel', [['right', 'Rocket'], ['left', 'Add parts']], s => { root.dataset.side = s; side.set(s); fitPanels(); });
  side.el.classList.add('sides'); side.set('right'); root.dataset.side = 'right';

  const cut = h('button', { type: 'button', class: 'tool', 'aria-pressed': 'false', onclick: async () => {
    const on = !view.rocket.isOpen;
    cut.setAttribute('aria-pressed', String(on));
    if (on) app.busy('Loading the insides');
    await view.rocket.setCut(on); app.busy(null); view.redraw();
  } }, icon('cut') as unknown as Node, 'Look inside');
  const whole = h('button', { type: 'button', class: 'tool', onclick: () => view.frame() }, icon('look') as unknown as Node, 'Whole rocket');
  const tools = h('div', { class: 'tools' }, cut, whole);
  root.append(left, right, side.el, tools);

  const items = () => store.items;
  const select = (i: number | null, focus = false) => {
    picked = i; drawStack(); drawParts();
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
    if (!fits) app.say('Added, but it does not fit its neighbours yet. See the notes above the list.');
  }

  function drawParts() {
    const all = items(), near = picked === null ? all.length : picked + 1;
    const w = store.facts?.weights.parts ?? {};
    const match = partList.filter(p => (!kind || p.category === kind) && (!search || `${p.display} ${p.family} ${p.category}`.toLowerCase().includes(search)))
      .filter(p => !onlyFits || !all.length || placeFor(p, all, near) >= 0);
    where.textContent = picked === null ? 'Click a part to add it where it fits. Pick a part of the rocket first to add below it.' : `Adds below ${parts.get(all[picked]?.part ?? '')?.display ?? 'the pick'} if it fits there, or at the nearest place that works.`;
    const groups = new Map<string, Part[]>();
    for (const p of match) groups.set(p.family, [...(groups.get(p.family) ?? []), p]);
    list.replaceChildren(...[...groups].flatMap(([name, ps]) => [h('h3', {}, name), ...ps.map(p => h('button', { type: 'button', class: 'part', title: p.provenance, onclick: () => add(p) },
      h('b', {}, p.display), h('span', {}, `${short(p.diameter_m)} m wide, ${short(p.length_m)} m, ${mass(w[p.id]?.[0] ?? 0)}`)))]));
    if (!match.length) list.append(h('p', { class: 'hint' }, onlyFits ? 'Nothing fits here. Untick “Only parts that fit” to see everything; adapters join different widths.' : 'No part has that name.'));
  }

  /** Type in a part's own weight. Volume times density is always one click away. */
  function weightField(id: string, name: string, own: number, set: number | undefined, change: (d: Design, kg: number | undefined) => void) {
    const save = (kg: number | undefined) => void store.edit(`the weight of ${name}`, d => { change(d, kg); d.path = null; });
    return h('div', { class: 'weigh' }, h('label', { for: id }, 'Empty weight, kg'),
      h('input', { type: 'number', id, min: 0.001, step: 'any', value: Number((set ?? own).toPrecision(6)), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLElement).blur(); }, onchange: (e: Event) => {
        const x = (e.target as HTMLInputElement).valueAsNumber;
        if (!goodWeight(x)) { app.say('A weight must be between 0.001 kg and 10,000,000 kg.'); drawStack(); return; }
        save(Math.abs(x - own) < own * 1e-5 ? undefined : x);
      } }), set !== undefined && h('button', { type: 'button', class: 'link', onclick: () => save(undefined) }, `Back to ${mass(own)}, from its materials`));
  }
  /** Change one item of the list inside the design. */
  const reweigh = (d: Design, i: number, fn: (it: Item) => void) => { const it = toItems(d.build); fn(it[i]!); d.build = toBuild(it); };

  function drawStack() {
    const all = items(), w = store.facts.weights.parts;
    let stage = 0;
    const firing = store.facts.report?.firing_order ?? [];
    const rows: HTMLElement[] = [];
    all.forEach((it, i) => {
      const p = parts.get(it.part)!;
      if (i === 0 || p.separates) {
        const r = firing.find(x => x.stage === stage);
        rows.push(h('li', { class: 'stage' }, h('b', {}, `Stage ${store.design.build.stages.length - stage}`), r ? h('span', {}, `${short(r.twr)}× its weight, ${num(r.burn_time_s)} s burn`) : h('span', {}, store.facts.report ? 'No engine' : '')));
        stage++;
      }
      rows.push(h('li', { class: i === picked ? 'on' : '' },
        h('button', { type: 'button', class: 'row', 'aria-pressed': String(i === picked), onclick: () => select(i === picked ? null : i), ondblclick: () => select(i, true) }, h('b', {}, p.display), h('span', {}, it.dry_kg !== undefined && h('i', {}, 'set '), mass(it.dry_kg ?? w[p.id]?.[0] ?? 0))),
        i === picked && weightField(`weight-${i}`, p.display, w[p.id]?.[0] ?? 0, it.dry_kg, (d, kg) => reweigh(d, i, x => { if (kg === undefined) delete x.dry_kg; else x.dry_kg = kg; })),
        i === picked && h('div', { class: 'acts' },
          iconButton('up', 'Move up', () => move(i, -1), i === 0 ? { disabled: true } : {}), iconButton('down', 'Move down', () => move(i, 1), i === all.length - 1 ? { disabled: true } : {}),
          iconButton('look', 'Look closer', () => select(i, true)), iconButton('bin', 'Remove', () => { void store.restack(`removing ${p.display}`, x => { x.splice(i, 1); }).then(() => select(null)); }, all.length === 1 ? { disabled: true } : {})),
        it.surface.map((s, k) => {
          const f = parts.get(s.part)!, room = p.length_m - f.length_m;
          return h('div', { class: 'fin' }, h('span', {}, `${f.display}, ${mass(s.dry_kg ?? w[f.id]?.[0] ?? 0)}${s.dry_kg !== undefined ? ' set' : ''}`),
            i === picked && weightField(`weight-${i}-${k}`, f.display, w[f.id]?.[0] ?? 0, s.dry_kg, (d, kg) => reweigh(d, i, x => { const y = x.surface[k]!; if (kg === undefined) delete y.dry_kg; else y.dry_kg = kg; })),
            i === picked && room > 0.05 && h('input', { type: 'range', id: `fin-${i}-${k}`, min: 0, max: room, step: room / 100, value: s.offset_y_m, 'aria-label': `Height of ${f.display}`, oninput: (e: Event) => {
              const y = Number((e.target as HTMLInputElement).value);
              void store.edit(`moving ${f.display}`, d => { const st = d.build.stages; let n = i; for (const g of st) { if (n < g.stack.length) { const mine = g.surface!.filter(x => x.on === n)[k]; if (mine) mine.offset_y_m = y; break; } n -= g.stack.length; } }, `fin-${i}-${k}`);
            } }),
            i === picked && iconButton('bin', `Remove ${f.display}`, () => void store.restack(`removing ${f.display}`, x => { x[i]!.surface.splice(k, 1); })));
        })));
    });
    // Keep the slider that is being dragged.
    const held = document.activeElement?.id?.startsWith('fin-') ? document.activeElement.id : '';
    if (held) { const now = stack.querySelector<HTMLInputElement>('#' + held); if (now && rows.some(r => r.querySelector('#' + held))) return; }
    stack.replaceChildren(...rows);
  }
  const move = (i: number, by: number) => void store.restack('moving a part', x => { const [a] = x.splice(i, 1); x.splice(i + by, 0, a!); }).then(() => select(i + by));

  function drawFacts() {
    const { report: r, layout: l, problems: bad } = store.facts, v = r?.volume, first = r?.firing_order[0];
    problems.replaceChildren(...(bad.length ? [h('b', {}, bad.length === 1 ? 'One thing to fix before it can fly' : `${bad.length} things to fix before it can fly`), h('ul', {}, bad.map(b => h('li', {}, b)))] : []));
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
    stuff.replaceChildren(h('p', { class: 'hint' }, 'Weight is volume times density. Change a density, in kg per cubic metre, and the whole rocket is weighed again. Parts with a weight you typed in keep it.'),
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

  function fitPanels() {
    const wide = innerWidth > 1040, phone = innerWidth <= 640, box = (root.dataset.side === 'left' ? left : right).getBoundingClientRect();
    view.setInsets(phone ? { left: 0, right: 0, top: 60, bottom: innerHeight - box.top } : wide ? { left: left.getBoundingClientRect().right, right: innerWidth - right.getBoundingClientRect().left, top: 60, bottom: 10 } : { left: 0, right: innerWidth - box.left, top: 60, bottom: 10 });
  }

  store.on(() => {
    if (!store.facts) return;
    if (picked !== null && picked >= items().length) picked = null;
    drawFacts(); drawStack(); drawParts(); drawStuff(); drawSeams();
  });
  return {
    enter() { view.mode = 'orbit'; view.moment = null; view.setLive(false); fitPanels(); view.frame(); if (picked !== null) select(picked); },
    leave() { view.rocket.select(null); if (view.rocket.isOpen) { cut.setAttribute('aria-pressed', 'false'); void view.rocket.setCut(false); } view.onHover?.(null, 0, 0); },
    resize: fitPanels,
  };
}
