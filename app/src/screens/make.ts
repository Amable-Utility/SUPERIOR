// Make a part: draw its outline, choose what it is made of, and watch its properties follow.
import type { Made, Motor, OwnKind, Sketch } from '../contract.ts';
import type { App } from '../main.ts';
import { caseOf, engines } from '../kit.ts';
import { shelf } from '../motor.ts';
import { motorWindow } from './motors.ts';
import { force } from '../flight.ts';
import { exact, h, iconButton, mass, num, short, volume } from '../ui.ts';
import { join, standing } from '../view/models.ts';
import { open as openPlates, finPoints, shapeOf } from '../view/own.ts';

const kinds: [OwnKind, string][] = [['nose', 'Nose'], ['tube', 'Tube or adapter'], ['tank', 'Fuel tank'], ['engine', 'Engine'], ['recovery', 'Parachutes'], ['fins', 'Fins'], ['wings', 'Wings'], ['legs', 'Landing legs'], ['brakes', 'Air brakes'], ['capsule', 'Capsule'], ['escape', 'Escape tower'], ['avionics', 'Electronics'], ['payload', 'Payload'], ['rcs', 'Thrusters']];
const metals: [string, string][] = [['aluminum_2219', 'Aluminium 2219'], ['aluminum_2014', 'Aluminium 2014'], ['aluminum_6061_t6', 'Aluminium 6061'], ['aluminum_7075', 'Aluminium 7075'], ['aluminum_lithium', 'Aluminium lithium'], ['aluminum_5052', 'Aluminium 5052'], ['magnesium', 'Magnesium'], ['titanium', 'Titanium'],
  ['stainless_304', 'Stainless steel'], ['carbon_steel', 'Carbon steel'], ['nickel_alloy', 'Nickel alloy'], ['copper', 'Copper'], ['carbon_sandwich', 'Carbon panel'], ['fiberglass_panel', 'Glass fibre'], ['carbon_fibre', 'Carbon fibre'], ['birch', 'Birch plywood'], ['basswood', 'Basswood'], ['balsa', 'Balsa'], ['cardboard', 'Cardboard'], ['abs_plastic', 'ABS plastic']];
const colours: [string, string][] = [['bare', 'Bare'], ['white', 'White'], ['black', 'Black'], ['orange', 'Orange'], ['green', 'Green'], ['foam', 'Orange foam']];
const liquids: [string, string][] = [['liquid_oxygen', 'Liquid oxygen'], ['kerosene', 'Kerosene'], ['liquid_hydrogen', 'Liquid hydrogen'], ['alcohol', 'Alcohol'], ['udmh', 'UDMH'], ['nitrogen_tetroxide', 'Nitrogen tetroxide'], ['nitric_acid', 'Nitric acid']];
const real = [...engines.values()].filter(e => !e.id.startsWith('own_')), kindsOf = { liquid: 'Liquid', solid: 'Solid motor', hybrid: 'Hybrid', electric: 'Electric, only works in space' };
const liquid = (id: string) => engines.get(id)?.type === 'liquid';
/** Width of a liquid engine's nozzle or of a motor's case. */
const mouth = (id: string) => { const e = engines.get(id); return e?.type === 'liquid' ? 2 * Math.sqrt((e.exit_area_m2 ?? 1) / Math.PI) : caseOf(id)[0]; };
const longOf = (id: string) => liquid(id) ? 0 : caseOf(id)[1];
const nozzle = (e: NonNullable<Sketch['engine']>) => { if (e.motor) return { mouth: e.exit_diameter_m * 0.7, below: 0 }; const t = engines.get(e.like)?.type, m = e.exit_diameter_m * (t === 'solid' ? 0.7 : 1); return { mouth: m, below: m * (t === 'liquid' ? 0.6 : 0.3) }; };
/** Make the part long enough for its motor. */
function roomy(s: Sketch) { const e = s.engine!, need = Math.ceil((e.motor ? e.motor.length_m : longOf(e.like) * e.exit_diameter_m / mouth(e.like)) * 1000 + 1) / 1000, end = s.outline_m.at(-1)!; if (!liquid(e.like) && end[0] < need && need <= 60) { const k = need / end[0]; for (const p of s.outline_m) p[0] = round(p[0] * k, 1e-6); end[0] = need; } }

type FinShape = 'four' | 'round' | 'free' | 'tube';
const finShapes: [FinShape, string][] = [['four', 'Four corners'], ['round', 'Ellipse'], ['free', 'Free outline'], ['tube', 'Tubes']];
const finShape = (s: Sketch): FinShape => s.fins?.tube ? 'tube' : s.fin_outline_m?.length ? 'free' : s.fin_round ? 'round' : 'four';
/** Widest tube of which this many fit around the body. */
const widestTube = (body: number, n: number) => { const k = n > 1 ? Math.sin(Math.PI / n) : 1; return n > 1 && k < 1 ? body * k / (1 - k) : 20; };

/** Short lengths in millimetres. */
const small = (m: number) => m < 1e-5 ? 'under 0.01 mm' : m < 0.01 ? `${short(m * 1000)} mm` : m < 1 ? `${short(m * 100)} cm` : `${short(m)} m`;
const area = (m2: number) => m2 < 0.1 ? `${short(m2 * 1e4)} cm²` : `${short(m2)} m²`;
const round = (x: number, step: number) => Number((Math.round(x / step) * step).toFixed(6));

/** What each kind carries, as the field is called. */
const loads: Partial<Record<OwnKind, string>> = { capsule: 'Equipment, kg', escape: 'Escape propellant, kg', avionics: 'Electronics, kg', payload: 'Payload, kg', rcs: 'Gas bottles and valves, kg' };
function kindPicker(pick: (k: OwnKind) => void) {
  const el = h('select', { class: 'kind', 'aria-label': 'Kind of part', onchange: () => pick(el.value as OwnKind) }, kinds.map(([v, t]) => h('option', { value: v }, t)));
  return { el, set(k: OwnKind) { el.value = k; } };
}

/** A first shape of each kind, for a body this wide. */
export function fresh(kind: OwnKind, wide: number, id: string): Sketch {
  const r = wide / 2, d = (k: number) => round(wide * k, 0.001);
  const s: Sketch = { id, name: `My ${kinds.find(k => k[0] === kind)![1].toLowerCase().replace(' or adapter', '')}`, kind, outline_m: [[0, r], [wide, r]], smooth: false, wall_m: Math.max(0.0015, round(wide * 0.002, 0.0005)), material: 'aluminum_2219', finish: 'white' };
  if (kind === 'nose') { s.outline_m = [[0, 0], [d(0.9), round(r * 0.82, 0.001)], [d(1.8), r]]; s.smooth = true; }
  if (kind === 'tank') { s.outline_m = [[0, r], [d(3), r]]; s.holds = 'liquid_oxygen'; }
  if (kind === 'engine') {
    // The real engine that fills most of this width without sticking out.
    const like = real.filter(e => e.type === 'liquid').sort((a, b) => Math.abs(mouth(a.id) - wide * 0.8) - Math.abs(mouth(b.id) - wide * 0.8))[0]!.id;
    s.engine = { like, exit_diameter_m: round(Math.min(mouth(like), wide * 0.95), 0.001), count: 1 }; s.finish = 'bare';
  }
  if (kind === 'recovery') { s.outline_m = [[0, r], [d(1.4), r]]; s.chute_m = Math.min(round(wide * 6, 0.1) || 0.5, 40); }
  if (kind === 'wings') {
    const m = (k: number, top: number) => Math.min(d(k), top);
    s.outline_m = []; s.fits_m = wide; s.wall_m = Math.max(0.0008, round(wide * 0.001, 0.0001)); s.thick_m = Math.max(0.01, d(0.1));
    s.fins = { count: 2, root_chord_m: m(2, 20), tip_chord_m: m(0.6, 6), span_m: m(1.4, 14), sweep_length_m: m(1.2, 12) };
  }
  if (kind === 'brakes') { const a = round(Math.min(wide * 0.4, 4), 0.001); s.outline_m = []; s.fits_m = wide; s.material = 'aluminum_7075'; s.finish = 'bare'; s.wall_m = Math.max(0.0005, round(wide * 0.01, 0.0001)); s.brakes = { count: 4, wide_m: a, tall_m: a }; }
  if (kind === 'legs') {
    // Strong enough for a rocket about as long as it is wide times four.
    const m = (k: number, top: number) => Math.min(d(k), top); s.outline_m = []; s.fits_m = wide; s.material = 'aluminum_7075'; s.finish = 'bare'; s.wall_m = Math.max(0.0005, round(wide * 0.0015, 0.0001));
    s.legs = { count: 4, reach_m: m(0.5, 12), drop_m: m(0.6, 14), brace_m: m(0.35, 8), tube_m: m(0.05, 0.6), pad_m: m(0.2, 3), stroke_m: m(0.1, 1.5), folds: true };
  }
  if (kind === 'capsule') { s.outline_m = [[0, round(r * 0.35, 0.001)], [d(0.25), round(r * 0.4, 0.001)], [d(1.2), r]]; s.crew = wide >= 3.5 ? 3 : wide >= 1.6 ? 1 : 0; s.shield_m = Math.max(0.005, d(0.03)); s.load_kg = Number((60 * wide ** 3).toPrecision(2)); s.chute_m = Math.min(60, round(wide * (wide < 0.5 ? 6 : 10), 0.1)); }
  if (kind === 'escape') { s.outline_m = [[0, 0], [d(0.4), round(r * 0.35, 0.001)], [d(2), round(r * 0.35, 0.001)], [d(2.6), r]]; s.load_kg = Number((40 * wide ** 3).toPrecision(2)); }
  if (kind === 'avionics' || kind === 'rcs') { s.outline_m = [[0, r], [d(0.5), r]]; s.load_kg = Number(((kind === 'rcs' ? 40 : 60) * wide ** 3).toPrecision(2)); }
  if (kind === 'payload') s.load_kg = Number((100 * wide ** 3).toPrecision(2));
  if (kind === 'fins') { s.outline_m = []; s.fits_m = wide; s.wall_m = Math.max(0.003, round(wide * 0.01, 0.0005)); s.fins = { count: 4, root_chord_m: d(1.2), tip_chord_m: d(0.6), span_m: d(0.7), sweep_length_m: d(0.6) }; }
  return s;
}

export function makeScreen(app: App, done: (saved: { id: string; isNew: boolean } | null) => void) {
  const { store, view, core } = app;
  let s: Sketch, isNew = true, at = 0, busy = false, again = false, open = false, good = false;
  let widths: number[] = [];

  const name = h('input', { 'aria-label': 'Name of this part', maxlength: 40, spellcheck: false, oninput: () => { s.name = name.value; save.disabled = !good || !s.name.trim(); } });
  const pickKind = kindPicker(k => { if (k === s.kind) return; const was = s, plain = kinds.some(([x]) => fresh(x, 1, '').name === was.name); s = fresh(k, widthNow(), was.id); if (!plain) s.name = was.name; if (was.material !== 'aluminum_2219') s.material = was.material; at = 0; build(); });
  const save = h('button', { type: 'button', class: 'primary', onclick: () => void keep(false) }, 'Save');
  const copy = h('button', { type: 'button', onclick: () => void keep(true) }, 'Save as a new part');
  const bin = iconButton('bin', 'Delete this part', () => {
    if (store.uses(s.id)) { app.say('This part is in the rocket. Take it out first.'); return; }
    const id = s.id, called = s.name; open = false; void store.edit(`deleting ${called}`, d => { d.own = d.own.filter(o => o.id !== id); }).then(() => { done(null); app.say(`${called} deleted.`); });
  });
  const fields = h('div', { class: 'fields' }), facts = h('div', {}), spot = h('div', { class: 'row spot' });
  const paper = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); paper.setAttribute('class', 'sketch'); paper.setAttribute('role', 'group'); paper.setAttribute('aria-label', 'Side view, front on the left. Drag the points.');
  const el = h('section', { class: 'panel dock maker', 'aria-label': 'Make a part' },
    h('div', { class: 'head' }, name, pickKind.el, h('div', { class: 'row ends' }, bin, copy, h('button', { type: 'button', onclick: () => cancel() }, 'Cancel'), save)),
    h('div', { class: 'work' }, fields, h('div', { class: 'draw' }, paper as unknown as Node, spot), facts));

  const widthNow = () => side() ? s.fits_m! : 2 * Math.max(...s.outline_m.map(p => p[1]));
  async function keep(asNew: boolean) {
    if (!good) return;
    if (asNew) { s.id = newId(); if (store.design.own.some(o => o.name === s.name)) s.name = `${s.name} copy`.slice(0, 40); }
    s.name = s.name.trim(); open = false;
    await store.keep(structuredClone(s)); done({ id: s.id, isNew: isNew || asNew });
  }
  function cancel() { open = false; done(null); }

  // ---- fields ----
  const field = (label: string, input: HTMLElement, long = false) => h('label', { class: long && 'long' }, label, input);
  const select = (options: [string, string][], now: string, set: (v: string) => void) => { const e = h('select', { onchange: () => { set(e.value); changed(); } }, options.map(([v, t]) => h('option', { value: v, selected: v === now }, t))); return e; };
  const number = (now: number, low: number, high: number, step: number, set: (x: number) => void, label?: string) => {
    const e = h('input', { type: 'number', min: low, max: high, step: 'any', value: Number(now.toFixed(5)), 'aria-label': label, onkeydown: (k: Event) => {
      const by = (k as KeyboardEvent).key === 'ArrowUp' ? step : (k as KeyboardEvent).key === 'ArrowDown' ? -step : 0; if (!by) return;
      k.preventDefault(); e.value = String(round(Math.min(high, Math.max(low, e.valueAsNumber + by)), step / 100)); set(e.valueAsNumber); changed(false);
    }, onchange: () => { const x = e.valueAsNumber; if (!(x >= low && x <= high)) { app.say(`Choose a number from ${num(low, low < 1 ? 2 : 0)} to ${num(high)}.`); changed(); return; } set(x); changed(); } });
    return e;
  };
  const motors = motorWindow(app);
  function drawFields() {
    const list: (HTMLElement | false)[] = [];
    if (s.kind === 'tank') list.push(field('Holds', select(liquids, s.holds!, v => { s.holds = v; }), true));
    if (s.engine) {
      const e = s.engine, files = [...(e.motor ? [e.motor] : []), ...shelf().filter(m => !(e.motor && m.name === e.motor.name && m.maker === e.motor.maker))];
      const put = (m: Motor) => { e.like = 'solid_n2501'; e.motor = m; e.exit_diameter_m = m.diameter_m; if (m.diameter_m > widthNow()) app.say(`This motor is ${exact(m.diameter_m)} wide. Make the part wider.`); roomy(s); changed(); };
      const pick = h('select', { onchange: () => {
        delete e.motor; const m = files[Number(pick.value.slice(5))]; if (pick.value.startsWith('file:') && m) { put(m); return; }
        e.like = pick.value; e.exit_diameter_m = round(liquid(e.like) ? mouth(e.like) : Math.min(mouth(e.like), widthNow() * 0.9), 0.001); roomy(s); changed(); } }, Object.entries(kindsOf).map(([t, name]) => h('optgroup', { label: name }, real.filter(r => r.type === t).map(r => h('option', { value: r.id, selected: !e.motor && r.id === e.like }, r.display)))), files.length > 0 && h('optgroup', { label: 'From motor files' }, files.map((m, i) => h('option', { value: `file:${i}`, selected: m === e.motor }, `${m.name}${m.maker ? `, ${m.maker}` : ''}${m.guessed ? ', made up' : ''}`))));
      list.push(field('Works like', pick, true), h('div', { class: 'row long' }, h('button', { type: 'button', onclick: () => motors.open(put) }, 'Find a motor')),
        !!e.motor && field('Nozzle mouth, mm, if known', number((e.motor.exit_m ?? 0) * 1000, 0, e.motor.diameter_m * 1500, 1, x => { if (x > 0) e.motor!.exit_m = x / 1000; else delete e.motor!.exit_m; }), true),
        !e.motor && field(liquid(e.like) ? 'Nozzle width, m' : 'Motor width, m', number(e.exit_diameter_m, 0.005, 12, 0.05, x => { e.exit_diameter_m = x; roomy(s); })), field('Engines', number(e.count, 1, 37, 1, x => { e.count = Math.round(x); })));
    }
    if (s.kind === 'recovery') {
      const c = s.chutes ?? [], several = h('input', { type: 'checkbox', checked: c.length > 0, onchange: () => { if (several.checked) s.chutes = [{ diameter_m: round(s.chute_m! / 2, 0.001), cd: 0.8 }, { diameter_m: s.chute_m!, cd: 0.8, at_m: 300 }]; else delete s.chutes; changed(); } });
      list.push(h('label', { class: 'long tick' }, several, 'Set each parachute'));
      if (!c.length) list.push(field('Main parachute, m wide', number(s.chute_m!, 0.2, 60, 0.5, x => { s.chute_m = x; }), true));
      c.forEach((p, i) => {
        const when = select([['top', 'At the top'], ['low', 'Lower']], p.at_m ? 'low' : 'top', v => { if (v === 'low') p.at_m = 300; else delete p.at_m; });
        const what = select([['round', 'Parachute'], ['strip', 'Streamer'], ['rotor', 'Rotor'], ['wing', 'Gliding wing']], p.wing_m ? 'wing' : p.rotor_m ? 'rotor' : p.strip_m ? 'strip' : 'round', v => { delete p.kg; delete p.rotor_m; delete p.wing_m; if (v === 'wing') { delete p.strip_m; const wide = Math.max(1, round(Math.sqrt(p.diameter_m ** 2 * 2.3), 0.1)); p.wing_m = [wide, round(wide / 2.9, 0.05)]; return; } if (v === 'rotor') { const long = round(s.outline_m.at(-1)![0] * 0.9, 0.001); delete p.strip_m; p.rotor_m = [4, long, round(long * 0.08, 0.001)]; p.diameter_m = 2 * long; return; } if (v === 'strip') { p.strip_m = [1.5, 0.15]; p.cd = 0.3; } else { delete p.strip_m; p.cd = 0.8; p.diameter_m = Math.max(0.2, p.diameter_m); } });
        list.push(field(`Number ${i + 1}`, what, true));
        if (p.strip_m) { const b = p.strip_m, size = (k: 0 | 1, x: number) => { b[k] = x; delete p.kg; p.diameter_m = Math.sqrt(b[0] * b[1] * 4 / Math.PI); }; list.push(field('Ribbon, m long', number(b[0], 0.05, 100, 0.1, x => size(0, x))), field('m wide', number(b[1], 0.01, 5, 0.01, x => size(1, x)))); }
        if (p.rotor_m) { const b = p.rotor_m; list.push(field('Blades', number(b[0], 2, 8, 1, x => { b[0] = Math.round(x); })), field('Blade, m long', number(b[1], 0.05, 30, 0.1, x => { b[1] = x; p.diameter_m = 2 * x; })), field('m wide', number(b[2], 0.001, 8, 0.01, x => { b[2] = x; }))); }
        if (p.wing_m) { const b = p.wing_m; list.push(field('Wing, m wide', number(b[0], 0.3, 60, 0.1, x => { b[1] = round(b[1] * x / b[0], 0.01); b[0] = x; })), field('m deep', number(b[1], 0.05, 40, 0.1, x => { b[1] = x; }))); }
        list.push(!p.strip_m && !p.rotor_m && !p.wing_m && field('m across', number(p.diameter_m, 0.03, 60, 0.1, x => { p.diameter_m = x; delete p.kg; s.chute_m = Math.max(...c.map(q => q.diameter_m)); })), !p.rotor_m && !p.wing_m && field('Drag factor', number(p.cd, 0.01, 5, 0.05, x => { p.cd = x; })), field('Opens', when, !p.at_m));
        if (p.at_m) list.push(field('Below, m', number(p.at_m, 1, 100000, 50, x => { p.at_m = x; })));
      });
      if (c.length) list.push(h('div', { class: 'row long' }, c.length < 6 && h('button', { type: 'button', onclick: () => { c.push({ diameter_m: s.chute_m!, cd: 0.8, at_m: 150 }); changed(); } }, 'Add one'), c.length > 1 && h('button', { type: 'button', onclick: () => { c.pop(); changed(); } }, 'Remove the last')));
    }
    if (s.kind === 'capsule') list.push(field('Main parachute, m wide', number(s.chute_m!, 0.2, 60, 0.5, x => { s.chute_m = x; })), field('Crew', number(s.crew!, 0, 20, 1, x => { s.crew = Math.round(x); })), field('Heat shield, mm', number(s.shield_m! * 1000, 0, 1000, 5, x => { s.shield_m = x / 1000; })));
    if (loads[s.kind]) list.push(field(loads[s.kind]!, number(s.load_kg ?? 0, 0, 1e6, 1, x => { s.load_kg = x; }), s.kind !== 'capsule'));
    if (s.brakes) { const b = s.brakes; list.push(field('Plates', number(b.count, 2, 12, 1, x => { b.count = Math.round(x); })), field('Body width, m', number(s.fits_m!, 0.008, 20, 0.1, x => { s.fits_m = x; })), field('Plate width, m', number(b.wide_m, 0.003, 10, 0.02, x => { b.wide_m = x; })), field('Plate length, m', number(b.tall_m, 0.005, 10, 0.02, x => { b.tall_m = x; }))); }
    if (s.legs) {
      const l = s.legs, folds = h('input', { type: 'checkbox', checked: l.folds, onchange: () => { l.folds = folds.checked; changed(); } });
      list.push(field('Legs', number(l.count, 3, 8, 1, x => { l.count = Math.round(x); })), field('Body width, m', number(s.fits_m!, 0.008, 20, 0.1, x => { s.fits_m = x; })), field('Feet out, m', number(l.reach_m, 0.01, 20, 0.1, x => { l.reach_m = x; })), field('Feet down, m', number(l.drop_m, 0, 20, 0.1, x => { l.drop_m = x; })), field('Brace above, m', number(l.brace_m, 0.01, 20, 0.1, x => { l.brace_m = x; })),
        field('Tube width, mm', number(l.tube_m * 1000, 2, 1000, 5, x => { l.tube_m = x / 1000; })), field('Foot plate, m', number(l.pad_m, 0.002, 5, 0.05, x => { l.pad_m = x; })), field('Feet give way, m', number(l.stroke_m, 0, 2, 0.05, x => { l.stroke_m = x; })), h('label', { class: 'check long' }, folds, 'Folded up until the landing'));
    }
    if (s.fins) { const f = s.fins, t = finShape(s), wings = s.kind === 'wings'; list.push(field('Shape', select(finShapes.filter(x => !wings || x[0] !== 'tube'), t, v => {
      const root = t === 'free' ? s.fin_outline_m!.at(-1)![0] : f.root_chord_m;
      if (v === 'free') s.fin_outline_m = t === 'round' ? Array.from({ length: 9 }, (_, i): [number, number] => [round(root / 2 * (1 - Math.cos(Math.PI * i / 8)), 0.001), i % 8 ? round(f.span_m * Math.sin(Math.PI * i / 8), 0.001) : 0])
        : [[0, 0], [f.sweep_length_m, f.span_m], [f.sweep_length_m + Math.max(f.tip_chord_m, 0.01), f.span_m], [root, 0]];
      else delete s.fin_outline_m;
      s.fin_round = v === 'round'; f.root_chord_m = root; at = 0;
      if (v === 'tube') { f.tube = true; f.count = 6; f.span_m = round(Math.min(widestTube(s.fits_m!, 6), s.fits_m!) - 0.0005, 0.001); f.root_chord_m = round(f.span_m * 1.5, 0.001); s.wall_m = Math.min(s.wall_m, Math.max(0.0005, f.span_m / 60)); } else if (f.tube) { delete f.tube; f.count = 4; }
    }), true));
    list.push(wings ? field('Thickness, mm', number(s.thick_m! * 1000, 1, 5000, 5, x => { s.thick_m = x / 1000; })) : field(f.tube ? 'Tubes' : 'Fins', number(f.count, 1, 8, 1, x => { f.count = Math.round(x); })), field('Body width, m', number(s.fits_m!, 0.008, 20, 0.1, x => { s.fits_m = x; })), field('Lean, degrees', number(f.cant_deg ?? 0, -20, 20, 0.5, x => { f.cant_deg = x; })), field('Edges', select([['rounded', 'Rounded'], ['square', 'Square'], ['airfoil', 'Round in front, sharp behind']], f.edge ?? 'rounded', v => { f.edge = v as 'rounded'; }), true)); }
    if (s.fins) {
      // Like the two for bodies below: the whole shape follows.
      const f = s.fins, free = s.fin_outline_m, foot = free ? free.at(-1)![0] : f.root_chord_m, high = free ? Math.max(...free.map(q => q[1])) : f.span_m;
      list.unshift(field(f.tube ? 'Length, m' : 'Foot, m', number(foot, 0.005, 30, 0.1, x => { const k = x / foot; f.root_chord_m = x; if (!f.tube) { f.tip_chord_m = round(f.tip_chord_m * k, 1e-5); f.sweep_length_m = round(f.sweep_length_m * k, 1e-5); } for (const q of free ?? []) q[0] = q[0] === foot ? x : round(q[0] * k, 1e-5); })),
        field(f.tube ? 'Tube width, m' : 'Height, m', number(high, 0.003, 15, 0.1, x => { f.span_m = x; for (const q of free ?? []) q[1] = q[1] === high ? x : round(q[1] * x / high, 1e-5); })));
    }
    if (s.outline_m.length) {
      // Both change the whole shape, not one point of it.
      const wide = 2 * Math.max(...s.outline_m.map(p => p[1])), long = s.outline_m.at(-1)![0];
      list.unshift(field('Widest, m', number(wide, 0.008, 20, 0.1, x => { for (const p of s.outline_m) p[1] = p[1] === wide / 2 ? x / 2 : round(p[1] * x / wide, 1e-5); if (s.engine) roomy(s); })), field('Length, m', number(long, 0.01, 60, 0.1, x => { for (const p of s.outline_m) p[0] = p[0] === long ? x : round(p[0] * x / long, 1e-5); })));
    }
    list.push(field('Material', select(metals, s.material, v => { s.material = v; }), true), field(s.fins && !s.fins.tube && s.kind !== 'wings' ? 'Thickness, mm' : 'Wall, mm', number(s.wall_m * 1000, 0.2, 500, 0.5, x => { s.wall_m = x / 1000; })), field('Colour', select(colours, s.finish, v => { s.finish = v; })), !side() && field('Cork cover, mm', number((s.cork_m ?? 0) * 1000, 0, 100, 1, x => { if (x > 0) s.cork_m = x / 1000; else delete s.cork_m; })));
    if (!side()) { const b = h('input', { type: 'checkbox', checked: s.smooth, onchange: () => { s.smooth = b.checked; changed(); } }); list.push(h('label', { class: 'check' }, b, 'Rounded')); }
    if (s.kind === 'tube') { const b = h('input', { type: 'checkbox', checked: !!s.separates, onchange: () => { s.separates = b.checked; changed(); } }); list.push(h('label', { class: 'check' }, b, 'Stages separate here')); }
    fields.replaceChildren(...list.filter((x): x is HTMLElement => !!x));
  }

  // ---- the drawing ----
  /** Points that can be dragged, in metres: along the part, and away from its middle line. */
  function spots(): { x: number; y: number; name: string; move(x: number, y: number): void }[] {
    if (s.brakes) { const b = s.brakes; return [{ x: b.tall_m, y: b.wide_m, name: 'Length and width', move: (x, y) => { b.tall_m = Math.max(0.005, x); b.wide_m = Math.max(0.003, y); } }]; }
    if (s.legs) {
      const l = s.legs;
      return [{ x: l.brace_m, y: 0, name: 'Lower hinge', move: x => { l.brace_m = Math.max(0.01, x); } }, { x: l.brace_m + l.drop_m, y: l.reach_m, name: 'Foot', move: (x, y) => { l.drop_m = Math.max(0, round(x - l.brace_m, 1e-6)); l.reach_m = Math.max(0.01, y); } }];
    }
    if (s.fins) {
      const f = s.fins, shape = finShape(s);
      if (shape === 'tube') return [{ x: f.root_chord_m, y: f.span_m, name: 'Length and width', move: (x, y) => { f.root_chord_m = Math.max(0.005, x); f.span_m = Math.max(0.003, y); } }];
      if (shape === 'round') return [{ x: f.root_chord_m, y: 0, name: 'End of the foot', move: x => { f.root_chord_m = Math.max(0.005, x); } }, { x: f.root_chord_m / 2, y: f.span_m, name: 'Tip', move: (_, y) => { f.span_m = Math.max(0.003, y); } }];
      if (shape === 'free') { const o = s.fin_outline_m!, end = o.length - 1; return o.slice(1).map((q, i) => ({ x: q[0], y: q[1], name: i + 1 === end ? 'End of the foot' : `Corner ${i + 1}`, move: (x, y) => { q[0] = i + 1 === end ? Math.max(0.005, x) : x; q[1] = i + 1 === end ? 0 : Math.min(15, Math.max(0, y)); } })); }
      return [{ x: f.root_chord_m, y: 0, name: 'End of the foot', move: x => { f.root_chord_m = Math.max(0.005, x); } },
        { x: f.sweep_length_m, y: f.span_m, name: 'Front of the tip', move: (x, y) => { f.sweep_length_m = x; f.span_m = Math.max(0.003, y); } },
        { x: f.sweep_length_m + f.tip_chord_m, y: f.span_m, name: 'Back of the tip', move: (x, y) => { f.tip_chord_m = Math.max(0, round(x - f.sweep_length_m, 1e-6)); f.span_m = Math.max(0.003, y); } }];
    }
    const p = s.outline_m, end = p.length - 1;
    return p.map((q, i) => ({ x: q[0], y: q[1], name: i === 0 ? 'Front' : i === end ? 'Back' : `Point ${i + 1}`, move: (x, y) => {
      q[1] = Math.min(10, Math.max(i === 0 && ['nose', 'capsule', 'escape'].includes(s.kind) ? 0 : 0.004, y));
      // The front stays where it is. The back takes the length with it.
      if (i) q[0] = Math.min(i === end ? 60 : p[i + 1]![0], Math.max(p[i - 1]![0] + (i === end && end === 1 ? 0.02 : 0), x));
    } }));
  }
  const side = () => !!s.fins || !!s.legs || !!s.brakes;
  let scale = 1, ox = 0, oy = 0, held = false;
  function fit() {
    const b = paper.getBoundingClientRect(), all = spots(), below = s.engine ? nozzle(s.engine).below : 0, long = Math.max(...all.map(p => p.x)) + below, high = Math.max(...all.map(p => p.y), 0.01), w = b.width || 500, t = b.height || 190;
    const fins = side(), left = Math.min(0, ...all.map(p => p.x));
    scale = Math.min((w - 70) / (long - left), (t - 44) / (fins ? high : 2 * high)); ox = (w - (long + left) * scale) / 2; oy = fins ? t - 22 : t / 2;
    paper.setAttribute('viewBox', `0 0 ${w} ${t}`);
  }
  function draw() {
    if (!held) fit();
    const X = (x: number) => (ox + x * scale).toFixed(1), Y = (y: number) => (oy - y * scale).toFixed(1), all = spots(); let out = '';
    if (s.brakes) {
      const b = s.brakes; out = `<path class="body" d="M${X(0)} ${Y(0)}L${X(0)} ${Y(b.wide_m)}L${X(b.tall_m)} ${Y(b.wide_m)}L${X(b.tall_m)} ${Y(0)}Z"/>`;
    } else if (s.legs) {
      const l = s.legs; out = `<line class="axis" x1="0" x2="4000" y1="${Y(0)}" y2="${Y(0)}"/><path class="bell" d="M${X(0)} ${Y(0)}L${X(l.brace_m + l.drop_m)} ${Y(l.reach_m)}L${X(l.brace_m)} ${Y(0)}" fill="none"/><path class="body" d="M${X(l.brace_m + l.drop_m)} ${Y(l.reach_m - l.pad_m / 2)}L${X(l.brace_m + l.drop_m)} ${Y(l.reach_m + l.pad_m / 2)}"/>`;
    } else if (s.fins) {
      out = `<line class="axis" x1="0" x2="4000" y1="${Y(0)}" y2="${Y(0)}"/><path class="body" d="M${finPoints(s).map(([x, y]) => `${X(x)} ${Y(y)}`).join('L')}Z"/>`;
    } else {
      const line = shown ?? s.outline_m, wall = Math.max(s.wall_m, 1.5 / scale);
      const shape = (pts: [number, number][]) => 'M' + [...pts.map(([x, r]) => `${X(x)} ${Y(r)}`), ...[...pts].reverse().map(([x, r]) => `${X(x)} ${Y(-r)}`)].join('L') + 'Z';
      const end = s.outline_m.at(-1)![0], w = widths.find(w => all.some(p => Math.abs(p.y * 2 - w) < 1e-6));
      if (s.engine) { const e = s.engine, r = nozzle(e).mouth / 2, long = nozzle(e).below, rows = e.count === 1 ? [0] : [-1, 1].map(k => k * Math.max(...(places ?? [[0, 0]]).map(p => Math.abs(p[1])))); out += rows.map(c => `<path class="bell" d="M${X(end)} ${Y(c + r * 0.3)}Q${X(end + long * 0.3)} ${Y(c + r * 0.85)} ${X(end + long)} ${Y(c + r)}L${X(end + long)} ${Y(c - r)}Q${X(end + long * 0.3)} ${Y(c - r * 0.85)} ${X(end)} ${Y(c - r * 0.3)}Z"/>`).join(''); }
      out += `<path class="body" d="${shape(line)}"/>`;
      // The empty room inside.
      if (['tank', 'recovery', 'capsule', 'avionics', 'payload', 'rcs'].includes(s.kind)) out += `<path class="room" d="${shape(line.map(([x, r]) => [Math.min(end - wall, Math.max(wall, x)), Math.max(0, r - wall)]))}"/>`;
      if (w) out += [w / 2, -w / 2].map(y => `<line class="same" x1="0" x2="4000" y1="${Y(y)}" y2="${Y(y)}"/>`).join('');
      out += `<line class="axis" x1="0" x2="4000" y1="${Y(0)}" y2="${Y(0)}"/>`;
    }
    out += `<text x="8" y="16">Front</text>`;
    out += all.map((p, i) => `<circle class="dot${i === at ? ' on' : ''}" cx="${X(p.x)}" cy="${Y(p.y)}" r="6"/><circle class="grab" data-i="${i}" tabindex="0" role="button" aria-label="${p.name}: ${num(p.x, 2)} m from the front, ${num(p.y * (side() ? 1 : 2), 2)} m ${side() ? 'out' : 'wide'}" cx="${X(p.x)}" cy="${Y(p.y)}" r="15"/>`).join('');
    const had = document.activeElement?.getAttribute('data-i'), inside = paper.contains(document.activeElement);
    paper.innerHTML = out; if (inside && had) paper.querySelector<SVGElement>(`[data-i="${had}"]`)?.focus();
    drawSpot();
  }
  function drawSpot() {
    if (spot.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT' && held) return;
    const all = spots(); at = Math.min(at, all.length - 1); const p = all[at]!, end = all.length - 1;
    const move = (x: number, y: number) => { p.move(x, y); };
    spot.replaceChildren(h('b', {}, p.name), ...(at || side() ? [h('label', {}, 'From front, m', number(p.x, s.fins ? -20 : 0, 60, 0.05, x => move(x, spots()[at]!.y)))] : []),
      ...(p.name === 'Lower hinge' || s.fins && p.y === 0 && p.name.startsWith('End') ? [] : [h('label', {}, s.brakes || s.fins?.tube ? 'Width, m' : side() ? 'Out, m' : 'Width, m', number(p.y * (side() ? 1 : 2), 0, 20, 0.05, x => move(spots()[at]!.x, side() ? x : x / 2)))]),
      ...(s.legs || s.brakes || s.fins && !s.fin_outline_m?.length ? [] : s.fins ? [h('button', { type: 'button', onclick: () => {
        const o = s.fin_outline_m!; if (o.length >= 24) { app.say('A fin can have 24 corners.'); return; }
        const [a, b] = [o[at]!, o[at + 1]!]; o.splice(at + 1, 0, [round((a[0] + b[0]) / 2, 0.001), round((a[1] + b[1]) / 2, 0.001)]); changed();
      } }, 'Add a corner'), h('button', { type: 'button', disabled: at === end || s.fin_outline_m!.length < 4, onclick: () => { s.fin_outline_m!.splice(at + 1, 1); at = Math.max(0, at - 1); changed(); } }, 'Remove it')] : [h('button', { type: 'button', onclick: () => {
        // In the middle of the longest stretch next to this point.
        const o = s.outline_m; let i = at === end ? at : at + 1; if (at && at < end && o[at]![0] - o[at - 1]![0] > o[at + 1]![0] - o[at]![0]) i = at;
        if (o.length >= 24) { app.say('An outline can have 24 points.'); return; }
        const [a, b] = [o[i - 1]!, o[i]!]; o.splice(i, 0, [round((a[0] + b[0]) / 2, 0.001), round((a[1] + b[1]) / 2, 0.0005)]); at = i; changed();
      } }, 'Add a point'), h('button', { type: 'button', disabled: !at || at === end, onclick: () => { s.outline_m.splice(at, 1); at--; changed(); } }, 'Remove it')]));
  }
  function place(clientX: number, clientY: number) {
    const b = paper.getBoundingClientRect(), long = Math.max(...spots().map(p => p.x)), step = long < 2 ? 0.005 : long < 10 ? 0.01 : 0.05;
    let y = (oy - (clientY - b.top)) / scale; if (!side()) y = Math.abs(y);
    // Snap to widths that are already in the rocket, so that parts join, and to the other points of this one.
    const like = side() ? undefined : [...widths.map(w => w / 2), ...s.outline_m.filter((_, i) => i !== at).map(p => p[1])].find(r => Math.abs(r - y) * scale < 6);
    spots()[at]!.move(round((clientX - b.left - ox) / scale, step), like ?? round(y, step / 2)); changed(false);
  }
  paper.addEventListener('pointerdown', e => { const i = (e.target as Element).getAttribute('data-i'); if (i === null) return; at = Number(i); held = true; paper.setPointerCapture(e.pointerId); draw(); e.preventDefault(); });
  paper.addEventListener('pointermove', e => { if (held) place(e.clientX, e.clientY); });
  const drop = () => { if (held) { held = false; changed(); } }; paper.addEventListener('pointerup', drop); paper.addEventListener('pointercancel', drop);
  paper.addEventListener('focusin', e => { const i = (e.target as Element).getAttribute('data-i'); if (i !== null && Number(i) !== at) { at = Number(i); draw(); } });
  paper.addEventListener('keydown', e => {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]; if (!way) return;
    e.preventDefault(); e.stopPropagation(); const p = spots()[at]!, step = e.shiftKey ? 0.1 : 0.01; p.move(round(p.x + way[0] * step, 0.001), round(p.y + way[1] * step, 0.0005)); changed(false);
  });
  new ResizeObserver(() => { if (open) draw(); }).observe(paper);

  // ---- what follows from the drawing ----
  let shown: [number, number][] | null = null, places: [number, number][] | null = null;
  /** Everything that depends on the sketch. The fields are left alone while someone uses them. */
  function changed(all = true) { if (all) drawFields(); shown = s.smooth ? shown : null; draw(); void work(); }
  async function work() {
    if (busy) { again = true; return; }
    busy = true;
    do {
      again = false; const mine = structuredClone(s);
      try {
        const m = await core.sketch({ ...mine, name: mine.name.trim() || 'Part' }); if (!open) break;
        good = true; shown = m.part.outline_m ?? null; places = m.part.nozzles_m ?? null; drawFacts(m); draw(); show(mine, m);
      } catch (e) { if (!open) break; good = false; const text = (e as Error).message; facts.classList.add('wait'); facts.querySelector('.problems')?.remove(); facts.prepend(h('p', { class: 'problems', role: 'status' }, text[0]!.toUpperCase() + text.slice(1) + '.')); }
      save.disabled = copy.disabled = !good || !s.name.trim();
    } while (again);
    busy = false;
  }
  function show(mine: Sketch, m: Made) {
    const p = m.part, group = mine.legs || mine.brakes ? standing(shapeOf(mine, p)) : join(shapeOf(mine, p)), f = mine.fins, l = mine.legs;
    if (l) { view.showPart({ group, base_m: l.drop_m + 0.02, length_m: l.brace_m, width_m: p.diameter_m + 2 * l.reach_m }); return; }
    if (mine.brakes) { openPlates(group, 0.7); view.showPart({ group, base_m: 0.02, length_m: p.length_m, width_m: p.diameter_m + 2 * mine.brakes.tall_m }); return; }
    // A set of fins hangs in the air as it would sit on the body.
    view.showPart({ group, base_m: (p.overhang_m ?? 0) + (f ? Math.max(0, Math.max(...finPoints(mine).map(p => p[0])) - p.length_m) + 0.02 : 0.02), length_m: p.length_m + (p.overhang_m ?? 0), width_m: p.diameter_m + (f ? 2 * Math.max(...finPoints(mine).map(p => p[1])) : 0) });
  }
  function drawFacts(m: Made) {
    const f = m.facts, row = (k: string, value: string, first = false) => h('div', { class: first && 'first' }, h('dt', {}, k), h('dd', {}, value)), out: HTMLElement[] = [], weight = row('Weight', mass(f.weight_kg), s.kind !== 'tank' && s.kind !== 'engine');
    if (s.kind === 'tank') out.push(row('Empty room', volume(f.empty_m3), true), row(`Full of ${liquids.find(l => l[0] === s.holds)![1].replace(/^Liquid (.)/, (_, c) => 'liquid ' + c).replace(/^([A-Z])(?=[a-z])/, c => c.toLowerCase())}`, mass(f.propellant_kg!)), weight);
    else if (s.engine) out.push(row(f.burns_s === null ? 'Most push, in space' : 'Most push', force(f.thrust_vacuum_n!), true), ...(f.burns_s === null ? [row('At sea level', force(f.thrust_ground_n!)), row('Nozzle cross-section', area(f.nozzle_area_m2!))] : [row('Burns', f.burns_s > 86400 ? `${short(f.burns_s / 86400)} days` : `${short(f.burns_s)} s`), row('Propellant inside', mass(f.propellant_kg!))]), row(f.burns_s === null ? 'Weight' : 'Weight when empty', mass(f.weight_kg)));
    else out.push(weight);
    if (f.lands_kg !== null) out.push(row('Lands gently with', `up to ${mass(f.lands_kg)}`));
    if (f.brakes_n !== null) out.push(row('Slows it by, at 100 m/s', force(f.brakes_n)), row('Air bends them from', `${short(f.brakes_bend_m_s!)} m/s`));
    else if (f.foot_n !== null) out.push(row('One foot stands', force(f.foot_n)), row('Catches at 3 m/s', `up to ${mass(f.soft_kg!)}`));
    else if (f.lift_n !== null) out.push(row('Turning push, 100 m/s', force(f.lift_n)), ...(s.fins?.tube ? [] : [row('Tip bends then', small(f.bends_m))]), ...(s.fins?.cant_deg ? [row('Spins, at 100 m/s', `up to ${short(100 * Math.sin(Math.abs(s.fins.cant_deg) * Math.PI / 180) / (s.fits_m! / 2 + s.fins.span_m * 0.45) / (2 * Math.PI))} turns a second`)] : []));
    else out.push(row('Bends when held at both ends', small(f.bends_m)));
    if (!s.brakes) out.push(row('Air drag, 100 m/s', force(f.drag_n)));
    if (f.folds_n !== null) out.push(row('Crushed by', force(f.folds_n)));
    if (s.kind === 'rcs') out.push(row('Turning the rocket', 'Not simulated yet'));
    if (!side()) { if (!s.engine) out.push(row('Joins', [...(m.part.attach_nodes)].map(n => exact(n.size_m)).filter((x, i, a) => a.indexOf(x) === i).join(' and ')), row('Cross-section', area(f.area_m2))); if (s.kind !== 'tank') out.push(row('Empty room', volume(f.empty_m3))); }
    facts.classList.remove('wait'); facts.replaceChildren(h('dl', {}, ...out));
  }

  const newId = () => 'own_' + Math.random().toString(36).slice(2, 10);
  function build() { name.value = s.name; pickKind.set(s.kind); shown = places = null; changed(); }
  return {
    el, cancel,
    /** Null starts a new part, as wide as the end of the rocket. */
    open(old: Sketch | null) {
      const nodes = store.facts.layout.parts.filter(p => !p.surface), last = nodes.at(-1)?.part;
      widths = [...new Set(nodes.flatMap(p => p.part.attach_nodes.map(n => n.size_m)).filter(w => w > 0))];
      const kind: OwnKind = !nodes.length ? 'nose' : 'tank', wide = last?.attach_nodes.find(n => n.id === 'bottom')?.size_m ?? last?.diameter_m ?? 1;
      isNew = !old; open = true; good = false; at = old ? 0 : 0; s = old ? structuredClone(old) : fresh(kind, wide, newId());
      bin.hidden = copy.hidden = isNew; save.textContent = isNew ? 'Add to the rocket' : 'Save'; build();
    },
  };
}
