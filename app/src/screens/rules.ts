// The window with the player's own control rules.
import type { Act, Program, Rule, Watch } from '../contract.ts';
import type { App } from '../main.ts';
import { actWords, acts, amount, cleanProgram, codeExamples, examples, makeAct, watches } from '../rules.ts';
import { h, iconButton } from '../ui.ts';

const round = (x: number) => Number(x.toPrecision(8));
const empty = (): Program => ({ rules: [], start: null, stages_by_rule: false, parachutes_by_rule: false });

export function rulesWindow(app: App, done: () => void) {
  const { store } = app; let p = empty();
  const list = h('ol', { class: 'rules' }), drops = h('input', { type: 'checkbox', onchange: () => { p.stages_by_rule = !drops.checked; } }), opens = h('input', { type: 'checkbox', onchange: () => { p.parachutes_by_rule = !opens.checked; } }), returns = h('input', { type: 'checkbox', onchange: () => { p.stages_return = returns.checked; if (returns.checked && store.design.build.sides?.length) p.sides_keep ??= 0.3; draw(); } }), keep = h('input', { type: 'number', min: 0, max: 90, step: 5, 'aria-label': 'Propellant side boosters keep, %', onchange: () => { p.sides_keep = Math.min(90, Math.max(0, keep.valueAsNumber || 0)) / 100; draw(); } }), keeps = h('label', { class: 'check' }, 'Side boosters stop with this much propellant left for it, %', keep);
  const sample = h('select', { 'aria-label': 'Add an example', onchange: () => { const x = examples[Number(sample.value)]; sample.value = ''; if (!x) return; const { rules = [], ...rest } = structuredClone(x.program); Object.assign(p, rest); p.rules = [...p.rules, ...rules].slice(0, 24); draw(); } }, h('option', { value: '' }, 'Add an example'), examples.map((x, i) => h('option', { value: i, title: x.hint }, x.name)));
  const code = h('textarea', { rows: 9, spellcheck: false, 'aria-label': 'Your own code', oninput: () => { wrong.textContent = ''; } }), wrong = h('p', { class: 'hint', role: 'alert' });
  const codeSample = h('select', { 'aria-label': 'Add an example of code', onchange: () => { const x = codeExamples[Number(codeSample.value)]; codeSample.value = ''; if (x) { code.value = [code.value.trimEnd(), x.code].filter(Boolean).join('\n\n'); wrong.textContent = ''; } } }, h('option', { value: '' }, 'Add an example'), codeExamples.map((x, i) => h('option', { value: i }, x.name)));
  const own = h('details', { class: 'guide' }, h('summary', {}, 'Your own code'), h('p', { class: 'hint' }, 'Runs 40 times a second during the flight, next to the rules. Text after # is a remark.'), code, wrong, h('div', { class: 'row' }, codeSample),
    h('dl', { class: 'words' }, ([['Read', 'time, height, climb, speed (m/s), mach, air_push (kPa), g_force, propellant (%), since_burnout, since_staging, since_top (s, -1 before it happens), throttle, brakes (%), step (s between two runs)'], ['Set with =', 'throttle, brakes (%), spin (° a second), hold_speed (m/s), turn_round_at (m), or any name of your own. Your own values are kept from one run to the next and begin at 0'],
      ['Do', 'ignite, shutdown, stage, parachute, land, legs, end_flight. Each acts when the code comes to it anew'], ['Choose', 'if … , else, end, each on its own line, with < > <= >= == != and, or, not'], ['Work out', '+ - * / ^ and abs, sqrt, exp, ln, sin, cos, tan, atan (degrees), round, sign, min(a, b), max(a, b), limit(x, lowest, highest)']]).flatMap(([a, b]) => [h('dt', {}, a!), h('dd', {}, b!)])));
  const d = h('dialog', { class: 'sheet wide', 'aria-label': 'Control rules' }, h('div', { class: 'row' }, h('h2', {}, 'Control rules'), h('div', { class: 'row ends' }, iconButton('close', 'Close', () => d.close()))),
    h('p', { class: 'hint' }, 'When something is so, do something. Every rule acts once, the first time all its conditions are true together.'), list,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { p.rules.push({ when: [{ what: 'height_m', above: true, value: 1000 }], act: makeAct('throttle') }); draw(); } }, 'Add a rule'), sample), own,
    h('label', { class: 'check' }, drops, 'Drop empty stages by itself'), h('label', { class: 'check' }, opens, 'Open the parachutes by itself'), h('label', { class: 'check' }, returns, 'Dropped stages land on their engines, if they have propellant left'), keeps,
    h('div', { class: 'row' }, h('div', { class: 'row ends' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: async () => {
      p.code = code.value; if (p.code.trim()) try { await app.core.code(p.code); } catch (e) { own.open = true; wrong.textContent = (e as Error).message.replace(/^./, c => c.toUpperCase()) + '.'; code.focus(); return; }
      const next = cleanProgram(p), before = store.design.program; d.close(); if (JSON.stringify(next) === JSON.stringify(before)) return;
      void store.edit('the control rules', x => { if (next) x.program = next; else delete x.program; }).then(done);
    } }, 'Use these rules'))));
  document.body.append(d);

  const number = (label: string, value: number, set: (x: number) => void, extra: object = {}) => { const i = h('input', { type: 'number', step: 'any', 'aria-label': label, value: round(value), ...extra, onchange: () => { if (i.value === '' || !Number.isFinite(i.valueAsNumber)) { i.value = String(round(value)); return; } const x = Math.min(Number(i.max || Infinity), Math.max(Number(i.min || -Infinity), i.valueAsNumber)); i.value = String(x); set(x); } }); return i; };
  const pick = <T extends string>(label: string, options: [T, string][], now: T, set: (v: T) => void) => { const s = h('select', { 'aria-label': label, onchange: () => { set(s.value as T); draw(); } }, options.map(([v, t]) => h('option', { value: v }, t))); s.value = now; return s; };
  function row(r: Rule, n: number) {
    const conditions = r.when.map((w, i) => h('div', { class: 'cond' }, h('span', {}, i ? 'and' : 'When'), pick<Watch>('What to look at', (Object.keys(watches) as Watch[]).map(k => [k, watches[k].name.toLowerCase()]), w.what, v => { w.what = v; w.value = watches[v].value; w.above = v !== 'propellant'; }),
      pick<'a' | 'b'>('Above or below', [['a', 'is at least'], ['b', 'is at most']], w.above ? 'a' : 'b', v => { w.above = v === 'a'; }), number('Value', w.value * watches[w.what].times, x => { w.value = x / watches[w.what].times; }), h('em', {}, watches[w.what].unit),
      i > 0 && iconButton('close', 'Leave out this condition', () => { r.when.splice(i, 1); draw(); })));
    const a = acts[r.act.type], v = amount(r.act);
    return h('li', {}, h('div', {}, conditions, h('div', { class: 'cond' }, h('span', {}, 'then'), pick<Act['type']>('What to do', (Object.keys(acts) as Act['type'][]).map(k => [k, acts[k].name]), r.act.type, t => { r.act = makeAct(t); }), v !== null && number('How much', v * a.times!, x => { r.act = makeAct(r.act.type, x / a.times!); }, { min: a.min, max: a.max }), v !== null && h('em', {}, a.unit!))),
      h('div', { class: 'row' }, r.when.length < 4 && iconButton('plus', 'Add a condition', () => { r.when.push({ what: 'climb_m_s', above: true, value: 0 }); draw(); }), n > 0 && iconButton('up', 'Move up', () => { p.rules.splice(n - 1, 0, ...p.rules.splice(n, 1)); draw(); }), iconButton('bin', 'Remove this rule', () => { p.rules.splice(n, 1); draw(); })));
  }
  function draw() { drops.checked = !p.stages_by_rule; opens.checked = !p.parachutes_by_rule; returns.checked = !!p.stages_return; keeps.hidden = !p.stages_return || !store.design.build.sides?.length; keep.value = String(round((p.sides_keep ?? 0) * 100)); list.replaceChildren(...(p.rules.length ? p.rules.map(row) : [h('li', { class: 'none hint' }, 'No rules yet. The rocket follows its path, drops empty stages and opens its parachutes by itself.')])); }
  return { open() { p = structuredClone(store.design.program) ?? empty(); code.value = p.code ?? ''; wrong.textContent = ''; own.open = !!p.code; draw(); d.showModal(); } };
}
/** What a rule did, for the line above the flight. */
export const ruleWords = (p: Program | undefined, index: number) => { const r = p?.rules[index]; if (!r) return null; const t = actWords(r.act); return `Rule ${index + 1}: ${t}`; };
