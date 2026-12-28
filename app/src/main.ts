// Starts everything and moves between the main menu, the rocket's three screens.
import './style.css';
import './view/sharp.ts';
import type { Estimate, Motor, Sketch } from './contract.ts';
import { Core } from './core.ts';
import { caseOf, presets } from './kit.ts';
import { request } from './flight.ts';
import { buildScreen } from './screens/build.ts';
import { flyScreen } from './screens/fly.ts';
import { farther } from './missions.ts';
import { drop, keep, kept } from './shelf.ts';
import { missionsWindow } from './screens/missions.ts';
import { solarWindow } from './screens/solar.ts';
import { menuScreen } from './screens/menu.ts';
import { pathScreen } from './screens/path.ts';
import { Store, emptyDesign, forSharing, fromPreset, readDesign, withOwn } from './store.ts';
import { fitsName, readMotors, shelf, stock, writeEng } from './motor.ts';
import { readOrk, writeOrk, type Opened } from './ork.ts';
import { opened, readFlight } from './record.ts';
import { firstRocket } from './guide.ts';
import { fileName, objText, saveFile, stlFile } from './save.ts';
import { h, iconButton, mass, short, toClipboard } from './ui.ts';
import { blow, padWind } from './view/site.ts';
import { View } from './view/view.ts';

export type Mode = 'menu' | 'build' | 'path' | 'fly';
interface Screen { enter(): void; leave(): void; resize(): void; key?(k: string): boolean }
export interface App {
  readonly core: Core; readonly store: Store; readonly view: View;
  go(mode: Mode): Promise<void>;
  /** A short message that fades by itself. */
  say(text: string): void;
  busy(text: string | null): void;
  /** Work out a path to the aim and make it the design's path. */
  /** Save the view as a picture. */
  photo(): Promise<void>;
  plan(): Promise<Estimate>;
  /** The small ready-made rocket, on the pad and ready to launch. */
  quick(): Promise<void>;
  /** The window with all rockets. */
  rockets(): void;
  /** Opens a rocket that can earn this achievement. */
  aim(mission: string): Promise<void>;
}

/** Keeps the design when the page is updated while open. */
interface Hot { data?: unknown; ready?(fn: (d: unknown) => void): void; snapshot?(fn: () => unknown): void }
const hot = (globalThis as { claude?: { hot?: Hot } }).claude?.hot;

const at = (id: string) => document.getElementById(id)!;
const boot = at('boot'), bootText = at('boot-text'), bootBar = at('boot-bar');
const step = (text: string, share: number) => { bootText.textContent = text; bootBar.style.width = `${share * 100}%`; };

async function start(given: unknown) {
  step('Starting the flight core', 0.05);
  const core = await Core.start();
  step('Setting up the picture', 0.6);
  const store = new Store(core, readDesign(given) ?? Store.saved() ?? emptyDesign());
  let view: View;
  try { view = new View(at('scene') as HTMLCanvasElement); } catch { throw new Error('This browser has no 3D graphics (WebGL 2) switched on, and the simulator needs it.'); }
  view.onTrouble = t => app.say(t);
  view.hills.survey = (site, at) => core.land({ latitude_deg: site.latitude_deg, longitude_deg: site.longitude_deg, altitude_m: site.altitude_m, wind: 'calm', surface: site.surface }, at);

  const roots = { menu: at('menu-screen'), build: at('build'), path: at('path'), fly: at('fly') };
  let mode: Mode = 'menu', sayTimer = 0;
  const toast = at('toast'), work = at('work');
  const app: App = {
    core, store, view,
    async go(next) {
      if (next !== mode) screens[mode].leave();
      const rocket = next !== 'menu';
      mode = next; document.body.dataset.mode = next;
      for (const [k, r] of Object.entries(roots)) r.hidden = k !== next;
      for (const b of tabs) b.setAttribute('aria-current', b.dataset.go === next ? 'page' : 'false');
      if (rocket && !first) {
        boot.hidden = false; boot.classList.remove('bad');
        try { await openFile(); } catch (e) { fail(e); return; }
        if (mode !== next) return;
      }
      title(); screens[next].enter();
    },
    say(text) { toast.textContent = text; try { toast.hidePopover(); toast.showPopover(); } catch { /* older browsers: it lies under open windows */ } toast.classList.add('on'); clearTimeout(sayTimer); sayTimer = window.setTimeout(() => toast.classList.remove('on'), 2600 + text.length * 45); },
    busy(text) { work.textContent = text ?? ''; work.classList.toggle('on', !!text); },
    async quick() { await put(fromPreset('first_flight')); await app.go('fly'); },
    rockets() { rockets(); },
    async aim(id) { await goals.start(id); },
    async photo() { const p = await view.photo(); app.say(p ? await saveFile(fileName(store.design.name, 'png'), p) : 'The picture could not be taken.'); },
    async plan() {
      const d = store.design, q = request(app);
      const e = await core.estimate({ build: q.build, site: q.site, limit_g: d.limit_g, azimuth_deg: d.azimuth_deg, goal: d.goal });
      await store.setPath('estimating the path', e.path);
      return e;
    },
  };

  // ---- the bar at the top ----
  const name = h('input', { id: 'name', 'aria-label': 'Name of this rocket', maxlength: 60, spellcheck: false, onchange: () => void store.edit('the name', d => { d.name = name.value.trim() || 'Untitled'; }) });
  const undo = iconButton('undo', 'Undo', () => store.undo()), redo = iconButton('redo', 'Redo', () => store.redo());
  const menu = at('menu') as HTMLDialogElement, code = h('textarea', { id: 'design-code', rows: 4, spellcheck: false, 'aria-label': 'Design as text' });
  const objSize = h('select', { id: 'obj-size' }, [[1, 'Life size'], [10, '1 to 10'], [24, '1 to 24'], [48, '1 to 48'], [100, '1 to 100'], [200, '1 to 200']].map(([v, t]) => h('option', { value: v, selected: v === 100 }, t)));
  /** What became of a file, line by line. */
  function report(title: string, lines: string[]) {
    const d = h('dialog', { class: 'told', 'aria-label': title, onclose: () => d.remove() }, h('h2', {}, title), h('ul', {}, lines.map(t => h('li', {}, t))), h('div', { class: 'row ends' }, h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'))); document.body.append(d); d.showModal();
  }
  const opener = h('input', { type: 'file', multiple: true, accept: '.json,.ork,.eng,.rse,.gz,.zip,.xml,.txt', hidden: true, onchange: async () => {
    const files = [...opener.files ?? []].filter(f => f.size < 50_000_000); opener.value = ''; if (!files.length) return; menu.close();
    const lines: string[] = [], motors: Motor[] = []; let ork: Opened | null = null;
    // One of our own designs.
    if (files.length === 1 && /\.(json|txt)$/i.test(files[0]!.name)) { const d = readDesign(await files[0]!.text()); if (d) { load(d); app.say(`${d.name} is on the base.`); return; } if (/json$/i.test(files[0]!.name)) { report('This did not work', [`${files[0]!.name} is not a rocket design.`]); return; } }
    // Motors first, so that a design opened with them finds them.
    for (const f of files.filter(f => /\.(eng|rse)(\.txt)?$/i.test(f.name))) try { motors.push(...readMotors(await f.text())); } catch (e) { lines.push(`${f.name}: ${(e as Error).message}`); }
    if (motors.length) stock(motors);
    for (const f of files.filter(f => !/\.(eng|rse)(\.txt)?$/i.test(f.name))) try { ork = await readOrk(new Uint8Array(await f.arrayBuffer()), [...motors, ...shelf()]); } catch (e) { lines.push(`${f.name}: ${(e as Error).message}`); }
    if (ork) {
      const o = ork, bad = (await core.ownParts(o.own)).flatMap((m, i) => 'part' in m ? [] : [`${o.own[i]!.name} cannot be made here: ${m.error}.`]);
      load({ ...emptyDesign(), name: o.name, build: o.build, own: o.own, rail_elevation_deg: o.elevation ?? 86, azimuth_deg: o.azimuth ?? 90, goal: { aim: 'height', height_m: o.height ?? 1000 } });
      lines.push(`${o.name} is on the base. Weights and balance points are those of the file.`, ...bad, ...o.said);
      if (o.csv) try { const got = readFlight(`${o.name}, from its file`.slice(0, 40), o.csv).flight; opened.push(got); lines.push(`The file holds a flight worked out by another program${o.height ? `, up to ${short(o.height)} m` : ''}. After your own flight you can lay it over yours: Graphs, Compare with.`); } catch { /* no flight in it */ }
    } else if (motors.length) {
      // A made-up curve gives way to the real one.
      let put = 0; const fits = (o: Sketch) => motors.find(m => o.engine?.motor && fitsName(m, o.engine.motor.name, o.engine.motor.diameter_m) && m.length_m <= o.outline_m.at(-1)![0]);
      if (store.design.own.some(o => o.engine?.motor?.guessed && fits(o))) await store.edit('putting in the real motor', d => {
        for (const o of d.own) {
          const old = o.engine?.motor, m = old?.guessed ? fits(o) : null; if (!m || !old) continue;
          // Its empty case has another weight than the guess, which counts in the weight that was set.
          const more = (m.loaded_kg - m.propellant_kg - old.loaded_kg + old.propellant_kg) * o.engine!.count;
          for (const s of d.build.stages) for (const w of s.set_weights ?? []) if (s.stack[w.on] === o.id && w.dry_kg !== undefined) w.dry_kg = Math.max(0.001, w.dry_kg + more);
          o.engine!.motor = m; o.engine!.exit_diameter_m = m.diameter_m; put++;
        }
      });
      lines.push(`${motors.length === 1 ? `The motor ${motors[0]!.name} is` : `${motors.length} motors are`} ready. When you make an engine, choose it under Works like, From motor files.`); if (put) lines.push('The real thrust curve is now in your rocket, in place of the made-up one.');
    }
    report(ork ? 'Design opened' : motors.length ? 'Motors opened' : 'This did not work', lines);
  } });
  const put = async (d: ReturnType<typeof fromPreset>) => { if (keep(store.design)) app.say(`${store.design.name} is kept under Rockets, Your rockets.`); await store.edit('opening another rocket', x => { delete x.program; delete x.shelf; Object.assign(x, withOwn(d, x.own)); }); view.frame(); };
  const load = (d: ReturnType<typeof fromPreset>) => { menu.close(); void put(d).then(() => { if (mode !== 'build') void app.go(mode); }); };
  const goals = missionsWindow(app, put), solar = solarWindow(app, () => mode === 'fly' ? view.moment?.time_s ?? 0 : 0);
  const mine = h('div', { class: 'presets kept' }), mineBox = h('section', {}, h('h2', {}, 'Your rockets'), h('p', { class: 'hint' }, 'A rocket you built is kept here by itself when you open another one.'), mine);
  const drawMine = () => { const all = kept(); mineBox.hidden = !all.length; mine.replaceChildren(...all.map(k => h('div', {}, h('button', { type: 'button', onclick: () => load(k.design) }, h('b', {}, k.name), h('span', {}, `${k.design.build.stages.length} ${k.design.build.stages.length === 1 ? 'stage' : 'stages'}, kept ${new Date(k.at).toLocaleDateString()}`)), iconButton('close', `Delete ${k.name}`, () => { if (confirm(`Delete ${k.name}? This cannot be undone.`)) { drop(k.id); drawMine(); } })))); };
  const rockets = () => { code.value = ''; drawMine(); if (!menu.open) menu.showModal(); menu.scrollTop = 0; };
  menu.append(mineBox, h('h2', {}, 'Open a rocket'), h('div', { class: 'presets' }, h('button', { type: 'button', onclick: () => load(emptyDesign()) }, h('b', {}, 'Empty base'), h('span', {}, 'Start with nothing and build your own, with ready parts or parts you make.')), presets.map(p => h('button', { type: 'button', onclick: () => load(fromPreset(p.id)) }, h('b', {}, p.name), h('span', {}, p.description))), h('button', { type: 'button', onclick: () => load(farther()) }, h('b', {}, 'Meridian with a lander'), h('span', {}, 'Our moon rocket with a lander for one on top. It can go from the pad to the ground of the Moon.'))),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => opener.click() }, 'Open a file'), opener, h('span', { class: 'hint' }, 'Designs saved here (.json), rocket designs (.ork) and thrust curves of motors (.eng, .rse).')),
    h('details', { class: 'guide' }, h('summary', {}, 'How to build your first rocket'), h('ol', {}, firstRocket.map(([a, b]) => h('li', {}, h('b', {}, a), ' ', b)))),
    h('h2', {}, 'Save or share a design'), h('p', { class: 'hint' }, 'Your rockets are kept in this browser. To keep one elsewhere or send it to someone, save it to a file. They open it with Open a file. Or copy its text, and paste it here to open it.'), code,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: async () => { if (!store.items.length) { app.say('Nothing on the base yet.'); return; } app.say(await saveFile(fileName(store.design.name, 'json'), JSON.stringify({ schema: 'superior/build@1', ...forSharing(store.design) }, null, 1))); } }, 'Save to a file'),
      h('button', { type: 'button', onclick: async () => { code.value = JSON.stringify({ schema: 'superior/build@1', ...forSharing(store.design) }); code.select(); app.say(await toClipboard(code.value) ? 'Design copied.' : 'Copy the selected text to keep it.'); } }, 'Copy this design'),
      h('button', { type: 'button', onclick: () => { const d = readDesign(code.value); if (d) load(d); else app.say('That text is not a rocket design.'); } }, 'Open pasted design'), h('button', { type: 'button', onclick: () => menu.close() }, 'Close')),
    h('details', { class: 'guide' }, h('summary', {}, 'For 3D printing and other programs'), h('p', { class: 'hint' }, 'The outer shape of the whole rocket, for 3D printing and drawing programs. In millimetres.'),
    h('div', { class: 'row' }, h('label', { class: 'inline', for: 'obj-size' }, 'Size', objSize), (['STL', 'OBJ'] as const).map(kind => h('button', { type: 'button', onclick: async () => { if (!store.items.length) { app.say('Nothing on the base yet.'); return; } const text = await saveFile(fileName(store.design.name, kind.toLowerCase()), (kind === 'STL' ? stlFile : objText)(view.rocket.bodies(), Number(objSize.value), view.rocket.group)); menu.close(); app.say(text); } }, `Save the shape (${kind})`))),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: async () => {
      if (!store.items.length) { app.say('Nothing on the base yet.'); return; }
      const w = await writeOrk(store.design, store.facts.layout, store.facts.weights), text = await saveFile(fileName(store.design.name, 'ork'), w.blob); menu.close(); report('As an .ork file', [text, ...w.said]);
    } }, 'Save as .ork'), h('button', { type: 'button', onclick: async () => {
      const list = store.facts.layout?.engines.flatMap(e => { const x = e.engine, own = store.design.own.find(o => o.id === x.id)?.engine?.motor, [wide, long] = caseOf(x.id); return own ? [own] : x.thrust_curve_s_N && x.propellant_mass_kg ? [{ name: x.display, maker: 'Superior', diameter_m: wide, length_m: long, propellant_kg: x.propellant_mass_kg, loaded_kg: x.loaded_mass_kg ?? x.propellant_mass_kg * 1.2, curve: x.thrust_curve_s_N }] : []; }) ?? [];
      if (!list.length) { app.say('This rocket has no solid motor.'); return; } const text = await saveFile(fileName(`${store.design.name} motors`, 'eng'), writeEng(list)); menu.close(); app.say(text);
    } }, 'Save its motors (.eng)'))));
  menu.addEventListener('click', e => { if (e.target === menu) menu.close(); });
  at('bar').append(h('button', { type: 'button', class: 'rockets', onclick: () => rockets() }, 'Rockets'), h('button', { type: 'button', onclick: () => goals.open() }, 'Achievements'), h('button', { type: 'button', onclick: () => void solar.open() }, 'Solar system'), undo, redo);
  const sub = at('sub'); at('bar-name').append(name);
  const title = () => {
    const f = store.facts;
    sub.textContent = f && !f.layout.parts.length ? 'Empty base' : f ? `${f.report?.volume ? mass(f.report.volume.total_kg) + ', ' : ''}${short(f.layout.length_m)} m tall, ${f.layout.stages.length} ${f.layout.stages.length === 1 ? 'stage' : 'stages'}` : '';
  };
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-go]')];
  for (const b of tabs) // Let go of the button, so that the keys go to the screen.
    b.addEventListener('click', () => { b.blur(); if (b.dataset.go !== mode) void app.go(b.dataset.go as Mode); });

  const tip = at('tip');
  view.onHover = (text, x, y) => { tip.textContent = text ?? ''; tip.hidden = !text || mode !== 'build'; tip.style.transform = `translate(${Math.min(x + 14, innerWidth - 180)}px,${y + 14}px)`; };

  const screens: Record<Mode, Screen> = { menu: menuScreen(app, roots.menu), build: buildScreen(app, roots.build), path: pathScreen(app, roots.path), fly: flyScreen(app, roots.fly) };
  let drawn = '';
  const show = async () => {
    blow(store.design.wind, padWind(store.design.weather, store.site.altitude_m));
    const key = JSON.stringify([store.design.build, store.design.site]); if (key === drawn) return; drawn = key;
    try { await view.setRocket(store.facts.layout, store.site, (a, b) => { if (!boot.hidden) step('Loading the 3D parts', 0.3 + 0.7 * a / b); }); }
    catch (e) { drawn = ''; app.say(`A 3D model did not load. ${(e as Error).message}`); }
  };
  let first: Promise<void> | null = null;
  const follow = () => store.on(() => {
    if (document.activeElement !== name) name.value = store.design.name;
    undo.disabled = !store.undoLabel; redo.disabled = !store.redoLabel;
    undo.title = store.undoLabel ? `Undo ${store.undoLabel}` : 'Undo'; redo.title = store.redoLabel ? `Redo ${store.redoLabel}` : 'Redo';
    title(); const p = show(); first ??= p;
  });
  /** The rocket and its pad are only loaded when someone goes there. */
  async function openFile() {
    step('Laying out the rocket', 0.25);
    await store.refresh(); follow(); await first; view.frame(true); boot.hidden = true;
  }
  at('home').addEventListener('click', () => void app.go('menu'));
  hot?.snapshot?.(() => store.design);

  window.addEventListener('resize', () => screens[mode].resize());
  window.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range';
    const rocket = mode !== 'menu';
    if (typing || document.querySelector('dialog[open]')) return;
    if (!rocket) { if (!e.ctrlKey && !e.metaKey && !e.altKey && screens[mode].key?.(e.key)) e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); }
    else if (!e.ctrlKey && !e.metaKey && !/BUTTON|SUMMARY/.test((e.target as HTMLElement).tagName) && screens[mode].key?.(e.key)) e.preventDefault();
  });

  await app.go('menu');
  boot.hidden = true;
  if (import.meta.env.DEV || location.search === '?test') Object.assign(globalThis, { app });
}

const fail = (e: unknown) => { bootText.textContent = `It could not start. ${(e as Error).message ?? e}`; boot.classList.add('bad'); };
const run = (d: unknown) => { start(d).catch(fail); };
if (hot?.ready) hot.ready(run); else run(hot?.data ?? null);
