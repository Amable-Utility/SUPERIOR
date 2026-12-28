// The main menu: a rocket that is ready to go, and one to build.
import type { App, Mode } from '../main.ts';
import { h } from '../ui.ts';
import firstPic from '../img/first.jpg';
import rocketPic from '../img/rocket.jpg';
import type { Picture } from '../view/picture.ts';

export function menuScreen(app: App, root: HTMLElement) {
  const card = (to: Mode | 'first', name: string, text: string, pic: string) => h('button', { type: 'button', class: 'way', onclick: () => void (to === 'first' ? app.quick() : app.go(to)) }, h('img', { src: pic, alt: '' }), h('span', {}, h('b', {}, name), h('em', {}, text)));
  const cards = [card('first', 'First flight', 'A small rocket stands ready on the pad. Press Launch.', firstPic), card('build', 'Rocket test', 'Build a rocket part by part, plan its path and launch it.', rocketPic)];
  const about = h('dialog', { 'aria-label': 'About' }, h('h2', {}, 'About'), h('p', {}, 'Superior is a rocket simulator for play and learning. It is not a tool for designing real rockets.'),
    h('p', {}, 'Stars: Hipparcos catalogue, packed by d3-celestial, © 2015 Olaf Frohn, BSD 3-Clause licence. Moon and Earth pictures: NASA.'),
    h('p', {}, 'Land at the launch sites: Copernicus DEM, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Its colour contains modified Copernicus Sentinel data 2023–2025.'),
    h('p', {}, 'The rockets and their parts are our own designs. NASA does not endorse this game.'), h('button', { type: 'button', onclick: () => about.close() }, 'Close'));
  about.addEventListener('click', e => { if (e.target === about) about.close(); });
  const picture = h('select', { class: 'link', 'aria-label': 'Picture', title: 'How much is drawn. Automatic follows how fast your graphics card is.', onchange: () => app.view.setPicture(picture.value as Picture) }, ([['auto', 'Picture: automatic'], ['light', 'Picture: light'], ['full', 'Picture: full']] as const).map(([v, t]) => h('option', { value: v, selected: v === app.view.picture }, t)));
  root.append(h('img', { src: rocketPic, alt: '', class: 'back on' }), h('div', { class: 'panel title' }, h('span', {}, 'Superior'), h('p', {}, 'Rocket simulator')), h('section', { class: 'panel dock', 'aria-label': 'What to fly' }, h('div', { class: 'ways' }, ...cards),
    h('div', { class: 'foot' }, h('small', {}, app.view.software ? 'Your graphics card is not used, so this will be slow. Look for “acceleration” in the settings of your browser and switch it on.' : 'For play and learning. Not a tool for designing real rockets.'), h('span', { class: 'ends' }, picture, h('button', { type: 'button', class: 'link', onclick: () => about.showModal() }, 'About')))), about);
  const step = (by: number) => cards[now() < 0 ? 0 : (now() + by + cards.length) % cards.length]!.focus();
  const now = () => cards.indexOf(document.activeElement as HTMLButtonElement);
  return {
    enter() {}, leave() { about.close(); }, resize() {},
    key(k: string) { if (about.open) return false; if (k === 'ArrowLeft' || k === 'ArrowUp') step(-1); else if (k === 'ArrowRight' || k === 'ArrowDown') step(1); else return false; return true; },
  };
}
