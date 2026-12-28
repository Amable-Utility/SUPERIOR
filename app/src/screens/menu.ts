// The main menu: two things to fly.
import type { App, Mode } from '../main.ts';
import { Controller } from '../gamepad.ts';
import { h } from '../ui.ts';
import dronePic from '../img/drone.jpg';
import rocketPic from '../img/rocket.jpg';

export function menuScreen(app: App, root: HTMLElement) {
  const pads = new Controller(); let here = false;
  const back = [rocketPic, dronePic].map(src => h('img', { src, alt: '', class: 'back' })), show = (i: number) => back.forEach((b, k) => b.classList.toggle('on', k === i)); show(0);
  const card = (to: Mode, i: number, name: string, text: string, pic: string) => h('button', { type: 'button', class: 'way', onclick: () => void app.go(to), onfocus: () => show(i), onpointerenter: () => show(i) }, h('img', { src: pic, alt: '' }), h('span', {}, h('b', {}, name), h('em', {}, text)));
  const cards = [card('build', 0, 'Rocket test', 'Build a rocket from real parts, plan its path and launch it.', rocketPic), card('drone', 1, 'Drone test', 'Fly a four-fan drone with a PS4 controller or the keyboard.', dronePic)];
  const about = h('dialog', { 'aria-label': 'About' }, h('h2', {}, 'About'), h('p', {}, 'Superior is a rocket and drone simulator for play and learning. It is not a tool for designing real aircraft or rockets.'),
    h('p', {}, 'Stars: Hipparcos catalogue, packed by d3-celestial, © 2015 Olaf Frohn, BSD 3-Clause licence. Moon and Earth pictures: NASA.'),
    h('p', {}, 'Some 3D models are based on NASA’s free 3D resources. NASA does not endorse this game.'), h('button', { type: 'button', onclick: () => about.close() }, 'Close'));
  about.addEventListener('click', e => { if (e.target === about) about.close(); });
  root.append(...back, h('div', { class: 'panel title' }, h('span', {}, 'Superior'), h('p', {}, 'Rocket and drone simulator')), h('section', { class: 'panel dock', 'aria-label': 'What to fly' }, h('div', { class: 'ways' }, ...cards),
    h('div', { class: 'foot' }, h('small', {}, 'For play and learning. Not a tool for designing real aircraft or rockets.'), h('button', { type: 'button', class: 'link', onclick: () => about.showModal() }, 'About'))), about);
  const pick = (i: number) => cards[i]!.focus();
  const now = () => cards.indexOf(document.activeElement as HTMLButtonElement);
  let tipped = false;
  function listen() {
    if (!here) return; requestAnimationFrame(listen);
    const p = pads.poll(); if (!p || about.open) return;
    const lean = p.sticks.yaw || p.sticks.roll, side = Math.abs(lean) > 0.6 ? Math.sign(lean) : 0;
    if (p.pressed.has('left') || p.pressed.has('up') || (side < 0 && !tipped)) pick(0);
    if (p.pressed.has('right') || p.pressed.has('down') || (side > 0 && !tipped)) pick(1);
    tipped = !!side;
    if (p.pressed.has('cross')) { if (now() < 0) pick(0); else cards[now()]!.click(); }
  }
  return {
    enter() { here = true; listen(); }, leave() { here = false; about.close(); }, resize() {},
    key(k: string) { if (about.open) return false; if (k === 'ArrowLeft' || k === 'ArrowUp') pick(0); else if (k === 'ArrowRight' || k === 'ArrowDown') pick(1); else return false; return true; },
  };
}
