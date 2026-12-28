// The list of missions, and which are done.
import type { App } from '../main.ts';
import { finished, missions } from '../missions.ts';
import type { Design } from '../contract.ts';
import { h, icon } from '../ui.ts';

export function missionsWindow(app: App, load: (d: Design) => Promise<void>) {
  const d = h('dialog', { class: 'wide', 'aria-label': 'Missions' }); document.body.append(d);
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  const start = async (id: string) => { d.close(); const m = missions.find(x => x.id === id)!; await load(m.design()); await app.go('path'); app.say(m.help); };
  return { open() {
    const had = finished(), n = Object.keys(had).length;
    d.replaceChildren(h('div', { class: 'row' }, h('h2', {}, 'Missions'), h('span', { class: 'hint' }, `${n} of ${missions.length} done`)), h('p', { class: 'hint' }, 'Fly any rocket, your own too. Every flight is checked against all missions.'),
      h('ul', { class: 'missions' }, missions.map(m => h('li', { class: had[m.id] ? 'done' : '' }, h('i', { 'aria-hidden': 'true' }, had[m.id] ? icon('check') as unknown as Node : ''), h('div', {}, h('b', {}, m.name), h('p', {}, m.text), h('p', { class: 'hint' }, had[m.id] ? `Done with ${had[m.id]}.` : m.help)),
        h('button', { type: 'button', 'aria-label': `Start ${m.name}`, onclick: () => void start(m.id) }, had[m.id] ? 'Again' : 'Start')))), h('div', { class: 'row ends' }, h('button', { type: 'button', onclick: () => d.close() }, 'Close')));
    d.showModal();
  } };
}
