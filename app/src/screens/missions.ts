// The achievements, and which rocket earned them.
import type { App } from '../main.ts';
import { finished, missions } from '../missions.ts';
import type { Design } from '../contract.ts';
import { h, icon } from '../ui.ts';

export function missionsWindow(app: App, load: (d: Design) => Promise<void>) {
  const d = h('dialog', { class: 'wide', 'aria-label': 'Achievements' }); document.body.append(d);
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  const start = async (id: string) => { d.close(); const m = missions.find(x => x.id === id)!; await load(m.design()); await app.go(m.id === 'home' || m.help.includes('Path screen') ? 'path' : 'fly'); app.say(m.help); };
  return { start, open() {
    const had = finished(), n = Object.keys(had).length;
    d.replaceChildren(h('div', { class: 'row' }, h('h2', {}, 'Achievements'), h('span', { class: 'hint' }, `${n} of ${missions.length} earned`)), h('div', { class: 'earned', role: 'img', 'aria-label': `${n} of ${missions.length} earned` }, h('span', { style: `width:${n / missions.length * 100}%` })),
      h('p', { class: 'hint' }, 'Just fly. Every flight of any rocket is checked for all of them.'),
      h('ul', { class: 'missions' }, missions.map(m => h('li', { class: had[m.id] ? 'done' : '' }, h('i', { 'aria-hidden': 'true' }, had[m.id] ? icon('check') as unknown as Node : ''), h('div', {}, h('b', {}, m.name), h('p', {}, m.text),
        had[m.id] ? h('p', { class: 'hint' }, `Earned with ${had[m.id]}.`) : h('div', { class: 'row' }, h('details', {}, h('summary', {}, 'Hint'), h('p', { class: 'hint' }, m.help)), h('button', { type: 'button', 'aria-label': `Open a rocket for ${m.name}`, onclick: () => void start(m.id) }, 'Open a rocket for it')))))), h('div', { class: 'row ends' }, h('button', { type: 'button', onclick: () => d.close() }, 'Close')));
    d.showModal();
  } };
}
