// Two small windows that take a table: the weather of a real day, and drag and lift measured elsewhere.
import type { AirTables, Weather } from '../contract.ts';
import type { App } from '../main.ts';
import { fileName, saveFile } from '../save.ts';
import { airText, cleanWeather, MACHS, ours, readAir, readWeather, weatherText } from '../tables.ts';
import { h, iconButton } from '../ui.ts';

/** A box for text that also takes a file. */
function sheet(label: string, hint: string, rows = 9) {
  const text = h('textarea', { rows, spellcheck: false, 'aria-label': label, placeholder: hint });
  const file = h('input', { type: 'file', accept: '.csv,.txt,.tsv,.dat,text/*', hidden: true, onchange: async () => { const f = file.files?.[0]; if (f) text.value = await f.slice(0, 2_000_000).text(); file.value = ''; } });
  return { text, el: h('div', {}, text, file), open: h('button', { type: 'button', onclick: () => file.click() }, 'Open a file') };
}
const frame = (title: string) => { const d = h('dialog', { class: 'sheet', 'aria-label': title }, h('div', { class: 'row' }, h('h2', {}, title), h('div', { class: 'row ends' }, iconButton('close', 'Close', () => d.close())))); document.body.append(d); return d; };

export function weatherWindow(app: App, done: () => void) {
  const { store } = app, d = frame('Weather of a real day'), s = sheet('Weather by height', 'height, wind speed, from direction, temperature\n10, 4.2, 230, 18\n500, 8, 240, 14.5\n1500, 12, 250, 7');
  const over = h('select', { 'aria-label': 'Heights are measured from' }, h('option', { value: 'sea' }, 'the sea'), h('option', { value: 'pad' }, 'the ground at the pad'));
  const box = (min: number, max: number, hint: string) => h('input', { type: 'number', min, max, step: 'any', placeholder: hint }), warm = box(-120, 70, 'average'), press = box(300, 1100, 'average');
  const problem = h('p', { class: 'hint', role: 'alert' }), off = h('button', { type: 'button', onclick: () => void put(null) }, 'Back to an average day');
  const put = async (w: Weather | null) => {
    const before = store.design.weather;
    if (w) try { await app.core.land({ ...store.site, wind: 'calm', weather: w }, []); } catch (e) { problem.textContent = (e as Error).message; return; }
    if (JSON.stringify(before) !== JSON.stringify(w)) { await store.edit('the weather', x => { x.weather = w; }); done(); } d.close();
  };
  d.append(h('p', { class: 'hint' }, 'Paste the rows of a weather balloon, a forecast or your own list. Columns need names if they are in another order or other units: knots, feet, km/h and Fahrenheit are understood. Leave out what you do not know. Between rows the values change evenly, above the last one the wind stays the same.'), s.el,
    h('div', { class: 'setrow' }, h('label', {}, 'Heights are above', over), h('label', {}, 'At the pad, °C', warm), h('label', {}, 'Air pressure there, hPa', press)), problem,
    h('div', { class: 'row' }, s.open, off, h('div', { class: 'row ends' }, h('button', { type: 'button', class: 'primary', onclick: () => {
      problem.textContent = '';
      try { const rows = s.text.value.trim() ? readWeather(s.text.value, over.value === 'pad' ? store.site.altitude_m : 0) : { winds: [], temperatures: [] }; void put(cleanWeather({ ...rows, ground_c: warm.value === '' ? null : warm.valueAsNumber, ground_hpa: press.value === '' ? null : press.valueAsNumber })); }
      catch (e) { problem.textContent = (e as Error).message; }
    } }, 'Use this weather'))));
  return { open() { const w = store.design.weather; s.text.value = w && (w.winds.length || w.temperatures.length) ? weatherText(w) : ''; over.value = 'sea'; warm.value = String(w?.ground_c ?? ''); press.value = String(w?.ground_hpa ?? ''); off.hidden = !w; problem.textContent = ''; d.showModal(); } };
}

export function airWindow(app: App) {
  const { store, core } = app, d = frame('Drag and lift from a table'), s = sheet('Drag and lift by Mach number', 'mach, drag coefficient, drag engines on, lift slope per radian, place from the nose in m\n0.3, 0.45, 0.41, 11.2, 1.9\n1.1, 0.72, 0.63, 12.8, 2.0');
  const problem = h('p', { class: 'hint', role: 'alert' }), off = h('button', { type: 'button', onclick: () => void put(null) }, 'Back to our own values');
  const put = async (a: AirTables | null) => {
    await store.edit('the air table', x => { if (a) x.build.air = a; else delete x.build.air; x.path = null; });
    const wrong = store.facts.problems.find(p => /air table/i.test(p)); if (a && wrong) { problem.textContent = wrong; await store.undo(); return; }
    d.close();
  };
  const mine = async () => { const { air: _, ...build } = store.design.build; return airText(ours(await Promise.all(MACHS.map(async m => [m, await core.effects(build, m)] as [number, Awaited<ReturnType<typeof core.effects>>])))); };
  d.append(h('p', { class: 'hint' }, 'From a wind tunnel, a flow calculation or another program. Coefficients are on the widest cross-section of the whole rocket. A table with only drag is fine too. A second drag column with “on” in its name counts while the engines burn. The table is for the complete rocket: once a stage has dropped, our own values take over. If you change the rocket, the table stays as it is.'), s.el, problem,
    h('div', { class: 'row' }, s.open, h('button', { type: 'button', onclick: async () => { app.say(await saveFile(fileName(store.design.name + ' air', 'csv'), await mine())); } }, 'Save our values (CSV)'), off, h('div', { class: 'row ends' }, h('button', { type: 'button', class: 'primary', onclick: () => { problem.textContent = ''; try { void put(readAir(s.text.value)); } catch (e) { problem.textContent = (e as Error).message; } } }, 'Use this table'))));
  return { open() { if (!store.facts.report) { app.say('Fix what the rocket still needs first.'); return; } const a = store.design.build.air; s.text.value = a ? airText(a) : ''; off.hidden = !a; problem.textContent = ''; d.showModal(); } };
}
