// Starts everything and moves between the main menu, the rocket's three screens and the drone.
import './style.css';
import type { Estimate } from './contract.ts';
import { Core } from './core.ts';
import { presets } from './kit.ts';
import { request } from './flight.ts';
import { buildScreen } from './screens/build.ts';
import { droneScreen } from './screens/drone.ts';
import { flyScreen } from './screens/fly.ts';
import { menuScreen } from './screens/menu.ts';
import { pathScreen } from './screens/path.ts';
import { Store, emptyDesign, forSharing, fromPreset, readDesign, withOwn } from './store.ts';
import { fileName, objText, saveFile, stlFile } from './save.ts';
import { h, iconButton, mass, short, toClipboard } from './ui.ts';
import { blow, padWind } from './view/site.ts';
import { View } from './view/view.ts';

export type Mode = 'menu' | 'build' | 'path' | 'fly' | 'drone';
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
  view.hills.survey = (site, at) => core.land({ latitude_deg: site.latitude_deg, longitude_deg: site.longitude_deg, altitude_m: site.altitude_m, wind: 'calm', surface: site.surface }, at);

  const roots = { menu: at('menu-screen'), build: at('build'), path: at('path'), fly: at('fly'), drone: at('drone') };
  let mode: Mode = 'menu', sayTimer = 0;
  const toast = at('toast'), work = at('work');
  const app: App = {
    core, store, view,
    async go(next) {
      if (next !== mode) screens[mode].leave();
      const rocket = next !== 'menu' && next !== 'drone';
      mode = next; document.body.dataset.mode = next;
      for (const [k, r] of Object.entries(roots)) r.hidden = k !== next;
      for (const b of tabs) b.setAttribute('aria-current', b.dataset.go === next ? 'page' : 'false');
      if (rocket && view.flyer) view.backToPad(store.site);
      if (rocket && !first) {
        boot.hidden = false; boot.classList.remove('bad');
        try { await openRocket(); } catch (e) { fail(e); return; }
        if (mode !== next) return;
      }
      title(); screens[next].enter();
    },
    say(text) { toast.textContent = text; toast.classList.add('on'); clearTimeout(sayTimer); sayTimer = window.setTimeout(() => toast.classList.remove('on'), 2600 + text.length * 45); },
    busy(text) { work.textContent = text ?? ''; work.classList.toggle('on', !!text); },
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
  const load = (d: ReturnType<typeof fromPreset>) => { menu.close(); void store.edit('opening another rocket', x => { Object.assign(x, withOwn(d, x.own)); }).then(() => { view.frame(); if (mode !== 'build') void app.go(mode); }); };
  menu.append(h('h2', {}, 'Open a rocket'), h('div', { class: 'presets' }, h('button', { type: 'button', onclick: () => load(emptyDesign()) }, h('b', {}, 'Empty base'), h('span', {}, 'Start with nothing and build your own, with ready parts or parts you make.')), presets.map(p => h('button', { type: 'button', onclick: () => load(fromPreset(p.id)) }, h('b', {}, p.name), h('span', {}, p.description)))),
    h('h2', {}, 'Save or share a design'), h('p', { class: 'hint' }, 'Your design is kept in this browser. To keep it elsewhere or send it to someone, copy its text. To open one, paste its text here.'), code,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: async () => { code.value = JSON.stringify({ schema: 'superior/build@1', ...forSharing(store.design) }); code.select(); app.say(await toClipboard(code.value) ? 'Design copied.' : 'Copy the selected text to keep it.'); } }, 'Copy this design'),
      h('button', { type: 'button', onclick: () => { const d = readDesign(code.value); if (d) load(d); else app.say('That text is not a rocket design.'); } }, 'Open pasted design'), h('button', { type: 'button', onclick: () => menu.close() }, 'Close')),
    h('h2', {}, 'Save files'), h('p', { class: 'hint' }, 'The outer shape of the whole rocket, for 3D printing and drawing programs. In millimetres.'),
    h('div', { class: 'row' }, h('label', { class: 'inline', for: 'obj-size' }, 'Size', objSize), (['STL', 'OBJ'] as const).map(kind => h('button', { type: 'button', onclick: async () => { if (!store.items.length) { app.say('Nothing on the base yet.'); return; } const text = await saveFile(fileName(store.design.name, kind.toLowerCase()), (kind === 'STL' ? stlFile : objText)(view.rocket.bodies(), Number(objSize.value), view.rocket.group)); menu.close(); app.say(text); } }, `Save the shape (${kind})`))));
  menu.addEventListener('click', e => { if (e.target === menu) menu.close(); });
  at('bar').append(h('button', { type: 'button', class: 'rockets', onclick: () => { code.value = ''; menu.showModal(); } }, 'Rockets'), undo, redo);
  const plainName = h('span', { hidden: true }, 'Drone test'), sub = at('sub'); at('bar-name').append(name, plainName);
  const title = () => {
    const drone = mode === 'drone', f = store.facts; name.hidden = drone; plainName.hidden = !drone;
    sub.textContent = drone ? 'Four fans, one battery' : f && !f.layout.parts.length ? 'Empty base' : f ? `${f.report?.volume ? mass(f.report.volume.total_kg) + ', ' : ''}${short(f.layout.length_m)} m tall, ${f.layout.stages.length} ${f.layout.stages.length === 1 ? 'stage' : 'stages'}` : '';
  };
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-go]')];
  for (const b of tabs) b.addEventListener('click', () => { if (b.dataset.go !== mode) void app.go(b.dataset.go as Mode); });

  const tip = at('tip');
  view.onHover = (text, x, y) => { tip.textContent = text ?? ''; tip.hidden = !text || mode !== 'build'; tip.style.transform = `translate(${Math.min(x + 14, innerWidth - 180)}px,${y + 14}px)`; };

  const screens: Record<Mode, Screen> = { menu: menuScreen(app, roots.menu), drone: droneScreen(app, roots.drone), build: buildScreen(app, roots.build), path: pathScreen(app, roots.path), fly: flyScreen(app, roots.fly) };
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
  async function openRocket() {
    step('Laying out the rocket', 0.25);
    await store.refresh(); follow(); await first; view.frame(true); boot.hidden = true;
  }
  at('home').addEventListener('click', () => void app.go('menu'));
  hot?.snapshot?.(() => store.design);

  window.addEventListener('resize', () => screens[mode].resize());
  window.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range';
    const rocket = mode !== 'menu' && mode !== 'drone';
    if (typing || menu.open) return;
    if (!rocket) { if (!e.ctrlKey && !e.metaKey && !e.altKey && !(mode === 'drone' && (e.target as HTMLElement).tagName === 'BUTTON' && [' ', 'Enter'].includes(e.key)) && screens[mode].key?.(e.key)) e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); }
    else if (!e.ctrlKey && !e.metaKey && (e.target as HTMLElement).tagName !== 'BUTTON' && screens[mode].key?.(e.key)) e.preventDefault();
  });

  await app.go('menu');
  boot.hidden = true;
  if (import.meta.env.DEV || location.search === '?test') Object.assign(globalThis, { app });
}

const fail = (e: unknown) => { bootText.textContent = `It could not start. ${(e as Error).message ?? e}`; boot.classList.add('bad'); };
const run = (d: unknown) => { start(d).catch(fail); };
if (hot?.ready) hot.ready(run); else run(hot?.data ?? null);
