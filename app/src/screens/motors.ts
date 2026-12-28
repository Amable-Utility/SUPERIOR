// Finding a motor by its name: in the open collection of certified motors, or made up from the name alone.
import type { Motor } from '../contract.ts';
import type { App } from '../main.ts';
import { fetchMotor, fromName, searchMotors, stock } from '../motor.ts';
import { h, iconButton, mass, short } from '../ui.ts';

export function motorWindow(app: App) {
  let use: (m: Motor) => void = () => {}, turn = 0;
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'K550', 'aria-label': 'Name of the motor', onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); void look(); } } });
  const list = h('ul', { class: 'motors' }), said = h('p', { class: 'hint', role: 'status' });
  const take = (m: Motor) => { stock([m]); d.close(); use(m); };
  const look = async () => {
    const t = name.value.trim(), mine = ++turn; list.replaceChildren(); if (!t) { said.textContent = 'Write a name first, or only a letter such as K.'; return; }
    said.textContent = 'Looking…';
    try {
      const found = await searchMotors(t); if (mine !== turn) return;
      said.textContent = found.length ? `${found.length === 100 ? 'The first 100' : found.length} found.` : 'No motor of that name is in the collection.';
      list.replaceChildren(...found.map(m => h('li', {}, h('button', { type: 'button', onclick: async () => { said.textContent = `Getting ${m.name}…`; try { const got = await fetchMotor(m); if (mine === turn) take(got); } catch (e) { said.textContent = `${(e as Error).message}.`; } } },
        h('b', {}, m.name), h('span', {}, `${m.maker}, ${Number((m.diameter_m * 1000).toFixed(1))} × ${Math.round(m.length_m * 1000)} mm, ${short(m.push_ns)} N s, ${short(m.thrust_n)} N on average, ${mass(m.loaded_kg)}`)))));
    } catch (e) { if (mine === turn) said.textContent = `${(e as Error).message}.`; }
  };
  const makeUp = () => { const m = fromName(name.value); if (!m) { said.textContent = 'A name such as K550 is needed: the letter gives the size, the number the average thrust.'; return; } take(m); app.say(`${m.name} is made up from its name: an even thrust and a usual size. Its real file puts the real curve in.`); };
  const d = h('dialog', { class: 'sheet', 'aria-label': 'Find a motor' }, h('div', { class: 'row' }, h('h2', {}, 'Find a motor'), h('div', { class: 'row ends' }, iconButton('close', 'Close', () => d.close()))),
    h('p', { class: 'hint' }, 'Looks up measured thrust curves at ThrustCurve.org, an open collection of certified motors. This needs the internet and sends only the name you write.'),
    h('div', { class: 'row' }, name, h('button', { type: 'button', class: 'primary', onclick: () => void look() }, 'Look it up')), said, list,
    h('p', { class: 'hint' }, 'Without the internet: open the motor’s .eng or .rse file under Rockets, or fly with one made up from its name.'), h('div', { class: 'row' }, h('button', { type: 'button', onclick: makeUp }, 'Make one up from the name')));
  document.body.append(d);
  return { open(then: (m: Motor) => void) { use = then; turn++; list.replaceChildren(); said.textContent = ''; d.showModal(); name.focus(); } };
}
