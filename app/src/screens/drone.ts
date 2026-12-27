// Drone test: load it, then fly it by hand with a controller, the keyboard or the sticks on the page.
import type { DroneEvent, DroneLook, DroneOrder, DroneReport, FlyMode, Sticks, Wind } from '../contract.ts';
import { damage, force } from '../flight.ts';
import { fieldSolids } from '../field.ts';
import { balanced, machine, places, saveSetup, savedSetup, siteFor } from '../drone.ts';
import { Controller, type Pad } from '../gamepad.ts';
import type { App } from '../main.ts';
import { timePick } from './time.ts';
import { BEACH_M, Whirr, ambience } from '../sound.ts';
import { WIND } from '../view/site.ts';
import { choice, clock, far, h, icon, iconButton, mass, num } from '../ui.ts';
import { clamp } from '../view/math.ts';
import type { CameraMode } from '../view/view.ts';

const still: Sticks = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
const SVG = 'http://www.w3.org/2000/svg';
function s<K extends keyof SVGElementTagNameMap>(tag: K, at: Record<string, string | number>, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, String(v)); e.append(...kids); return e;
}
const news: Partial<Record<DroneEvent, string>> = {
  landed: 'Landed', battery_low: 'Battery low: 20% left', landing_itself: 'Battery nearly empty. It is landing itself.', battery_empty: 'The battery is empty',
  hit_ground: 'Crashed into the ground', hit_object: 'Crashed: it flew into something', tipped_over: 'It tipped over',
};
const keys: Record<string, [keyof Sticks, number]> = { w: ['throttle', 1], s: ['throttle', -1], a: ['yaw', -1], d: ['yaw', 1], arrowup: ['pitch', 1], arrowdown: ['pitch', -1], arrowleft: ['roll', -1], arrowright: ['roll', 1] };

/** The drone seen from above. Shows what each fan does, and where the weight sits. With `moved` it is a close-up in which the battery and cargo can be dragged. */
function fanMap(moved?: (what: 'battery' | 'cargo', at: [number, number], done: boolean) => void) {
  const R = machine.rotors.radius_m * 1000, round = 2 * Math.PI * (R - 13), mm = (m: number) => m * 1000;
  const el = s('svg', { viewBox: moved ? '-215 -215 430 430' : '-372 -372 744 744', class: moved ? 'fans near' : 'fans', role: 'group', 'aria-label': 'Drone from above, front at the top' });
  for (const [x, , z] of machine.rotors.at) el.append(s('line', { x1: 0, y1: 0, x2: mm(x), y2: mm(z), class: 'arm' }));
  el.append(s('rect', { x: -70, y: -100, width: 140, height: 200, rx: 30, class: 'hull' }), s('path', { d: 'M-22 -116 0 -146 22 -116z', class: 'nose' }));
  const fans = machine.rotors.at.map(([x, , z], i) => {
    const arc = s('circle', { r: R - 13, class: 'load', 'stroke-dasharray': `0 ${round}`, transform: 'rotate(-90)' }), rpm = s('text', { y: 14, class: 'rpm' }), thrust = s('text', { y: 56, class: 'thrust' });
    // Which way it turns, as an arrow.
    const way = machine.rotors.spin[i]! > 0, arrow = s('path', { d: way ? 'M34 -76 A84 84 0 0 0 -34 -76 M-34 -76l22 -12M-34 -76l20 14' : 'M-34 -76 A84 84 0 0 1 34 -76 M34 -76l-22 -12M34 -76l-20 14', class: 'way' });
    el.append(s('g', { transform: `translate(${mm(x)} ${mm(z)})` }, s('title', {}, `${machine.rotors.names[i]} fan, turns ${way ? 'anticlockwise' : 'clockwise'}`), s('circle', { r: R - 13, class: 'ring' }), arc, arrow, rpm, thrust));
    return { arc, rpm, thrust };
  });
  const piece = (what: 'battery' | 'cargo', name: string) => {
    const box = s('rect', { rx: 8 }), way = what === 'battery' ? -1 : 1, tag = s('g', { class: 'tag' }, s('rect', { x: -58, y: -21, width: 116, height: 42, rx: 21 }), s('text', { y: 11 }, name)), g = s('g', { class: `piece ${what}` }, box);
    if (moved) { g.append(tag); g.setAttribute('tabindex', '0'); g.setAttribute('role', 'slider'); g.setAttribute('aria-label', `${name} position. Arrow keys move it.`); }
    const limit = machine.reach_m[what]; let at: [number, number] = [0, 0], held: { x: number; y: number; at: [number, number] } | null = null;
    const put = (p: [number, number], done: boolean) => { at = [clamp(p[0], -limit[0], limit[0]), clamp(p[1], -limit[1], limit[1])]; g.setAttribute('transform', `translate(${mm(at[0])} ${mm(at[1])})`); moved?.(what, at, done); };
    const point = (e: PointerEvent) => new DOMPoint(e.clientX, e.clientY).matrixTransform(el.getScreenCTM()!.inverse());
    g.addEventListener('pointerdown', e => { if (!moved) return; const p = point(e); held = { x: p.x, y: p.y, at }; g.setPointerCapture(e.pointerId); });
    g.addEventListener('pointermove', e => { if (held) { const p = point(e); put([held.at[0] + (p.x - held.x) / 1000, held.at[1] + (p.y - held.y) / 1000], false); } });
    const up = () => { if (held) { held = null; put(at, true); } }; g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    g.addEventListener('keydown', e => { const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]; if (!d || !moved) return; e.preventDefault(); e.stopPropagation(); put([at[0] + d[0] * 0.005, at[1] + d[1] * 0.005], true); });
    return { g, set(p: [number, number], w: number, d: number, on: boolean) {
      at = p; g.style.display = on ? '' : 'none'; g.setAttribute('transform', `translate(${mm(p[0])} ${mm(p[1])})`); g.setAttribute('aria-valuetext', `${num(p[0] * 100, 1)} cm right, ${num(-p[1] * 100, 1)} cm forward`); g.setAttribute('aria-valuenow', String(Math.round(p[0] * 1000)));
      for (const [k, v] of Object.entries({ x: -mm(w) / 2, y: -mm(d) / 2, width: mm(w), height: mm(d) })) box.setAttribute(k, String(v));
      tag.setAttribute('transform', `translate(0 ${way * (mm(d) / 2 + 16)})`);
    } };
  };
  const cargo = piece('cargo', 'Cargo'), battery = piece('battery', 'Battery'), centre = s('g', { class: 'centre' }, s('circle', { r: 11 }), s('path', { d: 'M-20 0H20M0 -20V20' }));
  el.append(cargo.g, battery.g, centre);
  return { el, cargo, battery,
    centre(x: number, z: number) { centre.setAttribute('transform', `translate(${mm(x)} ${mm(z)})`); },
    fans(list: { rpm: number; share: number; thrust_n: number }[]) { fans.forEach((f, i) => { const l = list[i]!; f.arc.setAttribute('stroke-dasharray', `${clamp(l.share) * round} ${round}`); f.arc.classList.toggle('full', l.share > 0.93); f.rpm.textContent = num(Math.round(l.rpm / 10) * 10); f.thrust.textContent = `lifts ${num(Math.round(l.thrust_n / 0.0980665) * 10)} g`; }); } };
}

/** A stick like on a transmitter. It follows the controller, and can be dragged. */
function stick(name: string, words: [string, string, string, string], moved: (x: number, y: number) => void) {
  const knob = h('i'), el = h('div', { class: 'stick', 'aria-hidden': true }, h('span', { class: 'n' }, words[0]), h('span', { class: 'e' }, words[1]), h('span', { class: 's' }, words[2]), h('span', { class: 'w' }, words[3]), knob); el.title = name;
  let held = false;
  const go = (e: PointerEvent) => { const b = el.getBoundingClientRect(), r = b.width * 0.36, x = (e.clientX - b.left - b.width / 2) / r, y = -(e.clientY - b.top - b.height / 2) / r; moved(clamp(x, -1, 1), clamp(y, -1, 1)); };
  el.addEventListener('pointerdown', e => { e.preventDefault(); held = true; el.setPointerCapture(e.pointerId); go(e); });
  el.addEventListener('pointermove', e => { if (held) go(e); });
  const up = () => { held = false; moved(0, 0); }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  return { el, set(x: number, y: number) { knob.style.transform = `translate(-50%,-50%) translate(${x * 36}cqw,${-y * 36}cqw)`; } };
}

export function droneScreen(app: App, root: HTMLElement) {
  const { core, view } = app, setup = savedSetup(), sound = new Whirr(), pads = new Controller();
  let look: DroneLook | null = null, report: DroneReport | null = null, here = false, asking = false, owed = 0, visit = 0, touched = false, textClock = 0, padName = '', cam: CameraMode = 'chase', seen = 0, pollId = 0, last = 0, packed = false;
  const hand: Sticks = { ...still }, typed: Sticks = { ...still }, down = new Set<string>(); let sticks: Sticks = { ...still };

  // ---- on the page ----
  const map = fanMap(), near = fanMap((what, at, done) => { setup.loading[`${what}_at`] = at; showLoad(); void weigh(done); });
  const cell = (k: string) => { const v = h('b', {}, '–'), u = h('small'); return { el: h('div', {}, h('span', {}, k), h('p', {}, v, u)), set(a: string, b: string) { if (v.textContent !== a) v.textContent = a; if (u.textContent !== b) u.textContent = b; } }; };
  const c = { height: cell('Height'), speed: cell('Speed'), climb: cell('Climb'), away: cell('From start') };
  const charge = h('b', {}, '100%'), level = h('u'), power = h('p', { class: 'hint' });
  const read = h('section', { class: 'panel dread', 'aria-label': 'Instruments' }, h('div', { class: 'cells' }, c.height.el, c.speed.el, c.climb.el, c.away.el),
    h('div', { class: 'charge' }, h('span', {}, 'Battery'), charge, h('i', {}, level)), power, map.el);

  const batteries = choice<string>('Battery', machine.batteries.map(b => [b.id, b.name]), id => { setup.loading.battery = id; showLoad(); void weigh(true); });
  const cargoText = h('output'), cargo = h('input', { type: 'range', id: 'cargo', min: 0, max: machine.cargo.heaviest_kg, step: 0.1, oninput: () => { setup.loading.cargo_kg = Number(cargo.value); showLoad(); void weigh(false); }, onchange: () => void weigh(true) });
  const even = h('button', { type: 'button', onclick: () => { if (!report) return; const l = setup.loading, b = report.weights.find(w => w.name === 'Battery')!; l.battery_at = balanced(l, report.mass_kg, b.kg, report.balance_m); showLoad(); void weigh(true); } }, 'Balance with battery');
  const windPick = h('select', { id: 'dwind', onchange: () => { setup.wind = windPick.value as Wind; void ready(); } }, ([['calm', 'No wind'], ['light', 'Light breeze'], ['jet_stream', 'Strong wind']] as const).map(([v, t]) => h('option', { value: v }, t)));
  const day = timePick(view);
  const placePick = h('select', { id: 'dplace', onchange: () => { setup.site = placePick.value; void ready(); } }, places.map(p => h('option', { value: p.id }, `${p.name}, ${num(p.altitude_m)} m`)));
  const joints = h('dl', {}), facts = h('dl', { class: 'dfacts' }), wrong = h('div', { class: 'problems', role: 'status' });
  const load = h('section', { class: 'panel dload', 'aria-label': 'Load the drone' }, h('div', { class: 'group' }, h('span', {}, 'Battery'), batteries.el), h('label', { class: 'cargorow', for: 'cargo' }, h('span', {}, 'Cargo ', cargoText), cargo),
    h('div', { class: 'balance' }, h('div', { class: 'nearbox' }, near.el), facts), h('p', { class: 'hint' }, 'Drag them. Fans near the weight work harder.'), even, wrong,
    h('details', { class: 'joints' }, h('summary', {}, 'How much force breaks it'), h('p', { class: 'hint' }, 'The smallest push on the far end of each part that breaks its joint, and the weight that pushes as hard.'), joints),
    h('div', { class: 'two' }, h('label', {}, 'Wind', windPick), h('label', {}, 'Place', placePick)), h('label', {}, 'Time of day', day), h('button', { type: 'button', class: 'primary big gofly', onclick: () => { packed = true; draw(true); } }, 'Go fly'));

  const broke = h('section', { class: 'panel dbroke', 'aria-label': 'What broke', hidden: true });
  const title = h('p', { class: 'headline', role: 'status' });
  const left = stick('Left stick', ['Up', 'Turn right', 'Down', 'Turn left'], (x, y) => { hand.yaw = x; hand.throttle = y; }), right = stick('Right stick', ['Forward', 'Right', 'Back', 'Left'], (x, y) => { hand.roll = x; hand.pitch = y; });
  const fly = h('button', { type: 'button', class: 'primary big', onclick: () => upOrDown() }, 'Take off'), engines = h('button', { type: 'button', onclick: () => startStop() }, 'Start fans'), again = h('button', { type: 'button', onclick: () => void ready() }, 'Back to start');
  const modes = choice<FlyMode>('Flight mode', [['steady', 'Steady'], ['tilt', 'Tilt'], ['manual', 'Manual']], m => setMode(m)), cams = choice<CameraMode>('Camera', [['chase', 'Follow'], ['onboard', 'On board'], ['ground', 'Pilot']], m => setCam(m));
  const mute = iconButton('sound', 'Sound off', () => { sound.on = ambience.on = !sound.on; hear(0); mute.replaceChildren(icon(sound.on ? 'sound' : 'mute') as unknown as Node); mute.setAttribute('aria-label', sound.on ? 'Sound off' : 'Sound on'); mute.title = sound.on ? 'Sound off' : 'Sound on'; });
  const state = h('span', {}), modeHint = h('p', { class: 'hint' });
  const rows: [string, string, string][] = [['Left stick up, down', 'W, S', 'Climb, sink'], ['Left stick sideways', 'A, D', 'Turn'], ['Right stick', 'Arrow keys', 'Fly forward, back, sideways'], ['✕', 'F', 'Start or stop the fans'], ['△', 'T', 'Take off or land by itself'], ['□', 'M', 'Next flight mode'], ['○', 'C', 'Next camera'], ['D-pad up, down', 'R, V', 'Lean the camera'], ['Options', 'Backspace', 'Back to start']];
  const helpBox = h('dialog', { class: 'keys', 'aria-label': 'Controls' }, h('h2', {}, 'Controls'), h('p', { class: 'hint' }, 'Same layout as most drone transmitters (mode 2). Plug the PS4 controller in by USB or pair it by Bluetooth, then press any button. On the ground, holding the left stick down for a second also stops the fans.'),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'PS4 controller'), h('th', {}, 'Keyboard'), h('th', {}, 'What it does'))), h('tbody', {}, rows.map(r => h('tr', {}, r.map(x => h('td', {}, x)))))),
    h('h2', {}, 'Flight modes'), h('dl', {}, h('dt', {}, 'Steady'), h('dd', {}, 'Holds its place and height when you let go. The right stick sets speed.'), h('dt', {}, 'Tilt'), h('dd', {}, 'Stays level and holds height, but drifts with the wind. The right stick sets the lean.'), h('dt', {}, 'Manual'), h('dd', {}, 'The left stick drives the fans directly and the right one sets how fast it rolls. It can flip, and nothing levels it for you.')),
    h('button', { type: 'button', onclick: () => helpBox.close() }, 'Close'));
  helpBox.addEventListener('click', e => { if (e.target === helpBox) helpBox.close(); });
  const middle = h('div', { class: 'dmid' }, h('div', { class: 'row' }, engines, fly, again), h('div', { class: 'row' }, modes.el, cams.el), modeHint, h('div', { class: 'row padstate' }, state, h('button', { type: 'button', class: 'link', onclick: () => helpBox.showModal() }, 'Controls'), mute));
  const controls = h('section', { class: 'panel dctl', 'aria-label': 'Drone controls' }, left.el, middle, right.el);
  root.append(read, load, broke, title, controls, helpBox);

  const on = () => look?.phase !== undefined && look.phase !== 'off' && look.phase !== 'crashed';
  const order = (o: DroneOrder) => { sound.start(); touched = touched || o === 'start' || o === 'take_off'; view.setLive(true); return core.droneOrder(o); };
  const say = (t: string) => { title.textContent = t; title.classList.remove('go'); void title.offsetWidth; title.classList.add('go'); };
  function startStop() { if (look?.phase === 'off') void order('start'); else if (look?.phase === 'idle') void order('stop'); else if (look?.phase === 'crashed') void ready(); }
  function upOrDown() { if (look?.phase === 'flying') void order('land'); else if (look?.phase === 'crashed') void ready(); else void order('take_off'); }
  const hints: Record<FlyMode, string> = { steady: 'Let go and it stays put.', tilt: 'Stays level, drifts with the wind.', manual: 'Nothing levels it. Middle of the left stick just carries its weight.' };
  function setMode(m: FlyMode) { setup.mode = m; modes.set(m); modeHint.textContent = hints[m]; saveSetup(setup); }
  function setCam(m: CameraMode) { cam = m; view.setMode(m); cams.set(m); }

  function showLoad() {
    const l = setup.loading, b = machine.batteries.find(x => x.id === l.battery)!, k = machine.cargo;
    batteries.set(l.battery); cargo.value = String(l.cargo_kg); cargoText.textContent = l.cargo_kg ? `${num(l.cargo_kg, 1)} kg` : 'none';
    for (const m of [map, near]) { m.battery.set(l.battery_at, b.size_m[0], b.size_m[2], true); m.cargo.set(l.cargo_at, k.size_m[0], k.size_m[2], l.cargo_kg > 0); }
    view.drone.load(l); view.redraw();
  }
  let weighing = 0;
  /** Ask the core what this load means. When the player is done moving, put that drone on the ground. */
  async function weigh(done: boolean) {
    const mine = ++weighing, l = structuredClone(setup.loading), r = await core.droneReport(l, siteFor(setup));
    if (mine !== weighing || !here) return;
    report = r;
    for (const m of [map, near]) m.centre(r.balance_m[0], r.balance_m[2]);
    for (const m of [map, near]) m.fans(r.fans.map(f => ({ rpm: f.rpm, share: Math.sqrt(f.thrust_n / r.most_thrust_n), thrust_n: f.thrust_n })));
    const off = Math.hypot(r.balance_m[0], r.balance_m[2]);
    facts.replaceChildren(...([['Weight', mass(r.mass_kg)], ['Hovers for', `${num(r.hover_minutes)} min`], ['Balance', off < 0.002 ? 'even' : `${num(off * 100, 1)} cm off`], ['Hover power', `${num(r.hover_w)} W`]] as const).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
    joints.replaceChildren(...r.joints.map(j => h('div', {}, h('dt', {}, j.name), h('dd', {}, force(j.push_n), h('small', {}, ` ${mass(j.push_n / 9.80665)}`)))));
    wrong.textContent = r.problems.join(' '); even.disabled = off < 0.002;
    if (done) { saveSetup(setup); await ready(true); }
  }
  async function ready(same = false) {
    const mine = ++visit; owed = 0;
    const l = await core.droneReady(setup.loading, siteFor(setup), fieldSolids(places.find(p => p.id === setup.site)!)); if (mine !== visit || !here) return;
    look = l; touched = packed = false; saveSetup(setup); title.textContent = ''; view.gaze = -0.15; view.setLive(false);
    if (!same) { void weigh(false); view.flyer = l; view.field.blow(setup.wind); try { await view.setField(places.find(p => p.id === setup.site)!, l); } catch (e) { app.say(`The scenery did not load. ${(e as Error).message}`); } if (mine !== visit) return; setCam(cam); }
    view.flyer = l; draw(true); fit(); view.redraw(); hear(0);
  }

  // ---- flying ----
  function listen(dt: number) {
    const pad: Pad | null = pads.poll();
    for (const k of Object.keys(typed) as (keyof Sticks)[]) {
      let want = 0; for (const [key, [axis, way]] of Object.entries(keys)) if (axis === k && down.has(key)) want += way;
      // Keys are all or nothing, so ease in and out.
      typed[k] += clamp(want * 0.85 - typed[k], -dt * 6, dt * (want ? 2.6 : 6)); if (!want && Math.abs(typed[k]) < 0.02) typed[k] = 0;
    }
    const next = { ...still }; for (const k of Object.keys(next) as (keyof Sticks)[]) next[k] = clamp((pad?.sticks[k] ?? 0) + typed[k] + hand[k], -1, 1);
    sticks = next; left.set(sticks.yaw, sticks.throttle); right.set(sticks.roll, sticks.pitch);
    if ((pad?.name ?? '') !== padName) { padName = pad?.name ?? ''; if (padName) app.say(`${padName} connected.`); }
    const line = pad ? `${pad.name} connected` : pads.blocked ? 'This page may not use controllers' : 'No controller yet: press any button on it'; if (state.textContent !== line) state.textContent = line;
    state.classList.toggle('good', !!pad);
    const tilt = (pad?.held.has('up') || down.has('r') ? 1 : 0) - (pad?.held.has('down') || down.has('v') ? 1 : 0);
    if (tilt) { view.gaze = clamp(view.gaze + tilt * dt * 0.9, -Math.PI / 2, 0.35); view.redraw(); }
    if (pad && !helpBox.open) {
      if (pad.pressed.has('cross')) startStop(); if (pad.pressed.has('triangle')) upOrDown(); if (pad.pressed.has('square')) nextMode(); if (pad.pressed.has('circle')) nextCam(); if (pad.pressed.has('options')) void ready();
    }
    return pad;
  }
  const nextMode = () => { const all: FlyMode[] = ['steady', 'tilt', 'manual'], m = all[(all.indexOf(setup.mode) + 1) % 3]!; setMode(m); app.say(`Flight mode: ${{ steady: 'Steady', tilt: 'Tilt', manual: 'Manual' }[m]}`); };
  const nextCam = () => { const all: CameraMode[] = ['chase', 'onboard', 'ground']; setCam(all[(all.indexOf(cam) + 1) % 3]!); };

  function advance(dt: number) {
    if (!here || !look) return;
    const pad = listen(dt); owed = Math.min(0.1, owed + dt);
    if (asking) return;
    // Nothing moves and nobody asks for anything: leave the core alone.
    if (!touched && !on()) return;
    const mine = visit, piece = owed; owed = 0; asking = true;
    void core.droneFly(piece, sticks, setup.mode).then(l => {
      asking = false; if (mine !== visit || !here) return;
      const was = look; look = l; view.flyer = l;
      for (const e of l.events) { const t = news[e]; if (t) say(t); if (e === 'hit_ground' || e === 'hit_object' || e === 'tipped_over') pad?.rumble(1, 500); else if (e === 'landed') pad?.rumble(0.3, 120); }
      sound.set(l.fans.map(f => f.rpm), view.mode === 'onboard' ? 0.5 : view.mode === 'ground' ? Math.hypot(l.position.x, l.position.y, l.position.z) : view.dist);
      hear(Math.hypot(l.velocity.x, l.velocity.y, l.velocity.z));
      const turning = l.fans.some(f => f.rpm > 1) || [l, ...l.pieces ?? []].some(({ velocity: u }) => Math.hypot(u.x, u.y, u.z) > 0.02);
      if (!on() && !turning) { view.setLive(false); if (l.phase === 'off') touched = false; sound.set([0, 0, 0, 0], 1e6); }
      draw(was?.phase !== l.phase);
    }, e => { asking = false; app.say((e as Error).message); });
  }
  view.onFrame(advance);
  // While nothing moves the picture is not drawn, but the controller still has to be heard.
  const poll = (t: number) => { if (!here) return; pollId = requestAnimationFrame(poll); const dt = Math.min(0.1, (t - last) / 1000); last = t; if (!on() && !touched && !view.held) { const was = JSON.stringify(sticks); listen(dt); if (JSON.stringify(sticks) !== was && look?.phase === 'idle') view.setLive(true); } };

  function draw(all: boolean) {
    const l = look; if (!l) return;
    const p = l.phase;
    if (all) {
      const fresh = p === 'off' && l.battery.left === 1 && !touched;
      root.dataset.phase = p; load.hidden = !fresh || packed; broke.hidden = p !== 'crashed' || !l.joints; seen = 0;
      fly.textContent = p === 'crashed' ? 'Try again' : p === 'flying' ? 'Land' : p === 'landing' ? 'Stop landing' : 'Take off'; engines.textContent = p === 'off' ? 'Start fans' : 'Stop fans'; engines.disabled = p === 'flying' || p === 'landing' || p === 'crashed'; again.hidden = (fresh && !packed) || p === 'crashed'; fit();
    }
    if (l.joints && p === 'crashed') { const n = l.joints.filter(j => j.broke).length; if (n !== seen) { seen = n; broke.hidden = false; broke.replaceChildren(damage(l.joints)); } }
    if (!all && performance.now() - textClock < 90) return; textClock = performance.now();
    c.height.set(num(l.height_m, l.height_m < 100 ? 1 : 0), 'm'); c.speed.set(num(l.speed_m_s * 3.6), 'km/h'); c.climb.set((l.climb_m_s > 0.05 ? '+' : '') + num(Math.abs(l.climb_m_s) < 0.05 ? 0 : l.climb_m_s, 1), 'm/s');
    const d = Math.hypot(l.position.x, l.position.z), away = far(d).split(' '); c.away.set(away[0]!, away[1]!);
    const b = l.battery; charge.textContent = `${num(Math.ceil(b.left * 100))}%`; level.style.width = `${b.left * 100}%`; level.classList.toggle('low', b.left < 0.2);
    power.textContent = b.minutes !== null ? `${b.minutes >= 1 ? num(b.minutes) : 'under 1'} min left at ${num(b.watts)} W, ${num(b.volts, 1)} V` : `${num(b.volts, 1)} V${l.time_s > 1 ? `, flown ${clock(l.time_s, false)}` : ''}`;
    if (on() || touched || p === 'crashed') map.fans(l.fans);
  }

  /** What the place sounds like from where the camera is. The fans are too quiet to scare the birds. */
  function hear(speed_m_s: number) {
    const e = view.ears; ambience.set({ surface: places.find(p => p.id === setup.site)!.surface, time: view.time, wind: WIND[setup.wind], height_m: e.y, speed_m_s: view.mode === 'onboard' ? speed_m_s : view.mode === 'chase' ? speed_m_s * 0.4 : 0, beach_m: BEACH_M - e.x, noisy: false });
  }

  function fit() {
    const small = innerWidth <= 760, b = controls.getBoundingClientRect(), r = read.getBoundingClientRect(); title.style.bottom = `${innerHeight - b.top + 14}px`;
    root.style.setProperty('--low', `${b.height}px`);
    const low = load.hidden || !small ? innerHeight - b.top : innerHeight - load.getBoundingClientRect().top;
    view.setInsets(small ? { left: 0, right: 0, top: r.bottom, bottom: low } : { left: r.right * 0.6, right: load.hidden ? 0 : innerWidth - load.getBoundingClientRect().left, top: 40, bottom: low * 0.8 });
  }
  const keyDown = (e: KeyboardEvent) => { if (helpBox.open || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range' || e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key.toLowerCase(); if (k in keys || k === 'r' || k === 'v') { if ((e.target as HTMLElement).closest?.('.piece, input')) return; down.add(k); e.preventDefault(); } };
  const keyUp = (e: KeyboardEvent) => { down.delete(e.key.toLowerCase()); }, letGo = () => down.clear();
  return {
    enter() {
      here = true; ambience.on = sound.on; hear(0); ambience.start(); view.flyer = null; windPick.value = setup.wind; placePick.value = setup.site; day.value = view.time; setMode(setup.mode); showLoad(); void ready();
      addEventListener('keydown', keyDown); addEventListener('keyup', keyUp); addEventListener('blur', letGo); last = performance.now(); pollId = requestAnimationFrame(poll);
    },
    leave() { here = false; visit++; down.clear(); look = null; cancelAnimationFrame(pollId); removeEventListener('keydown', keyDown); removeEventListener('keyup', keyUp); removeEventListener('blur', letGo); sound.set([0, 0, 0, 0], 1e6); ambience.stop(); view.setLive(false); helpBox.close(); },
    resize: fit,
    key(k: string) {
      const does: Record<string, () => void> = { f: startStop, t: upOrDown, m: nextMode, c: nextCam, Backspace: () => void ready() }, f = does[k.length === 1 ? k.toLowerCase() : k];
      f?.(); return !!f;
    },
  };
}
