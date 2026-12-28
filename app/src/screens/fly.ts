// Fly: countdown, flight, cameras, instruments, and the replay afterwards. The panel holds the controls and the line of the flight; two small cards at the sides hold the readings and the map.
import type { FlightEvent, Heading, LaunchRequest, Look, SkyBody } from '../contract.ts';
import type { App } from '../main.ts';
import type { CameraMode } from '../view/view.ts';
import { between, damage, headline, place, request } from '../flight.ts';
import { award, nextUp, outcome, standing } from '../missions.ts';
import { ruleWords } from './rules.ts';
import { groundMap, spaceMap } from './spacemap.ts';
import { FlightLog, sense, timeline, type Reading } from './timeline.ts';
import { cell, choice, clock, far, gauge, h, icon, iconButton, mass, num, short } from '../ui.ts';
import { about, clamp, dot, padAxes, turn, unit, upAt, v } from '../view/math.ts';
import { BEACH_M, Rumble, ambience } from '../sound.ts';
import { Flight } from '../record.ts';
import { graphWindow } from './graphs.ts';
import { padWind, WIND } from '../view/site.ts';

type State = 'wait' | 'count' | 'fly' | 'done';
const COUNT_S = 5;

export function flyScreen(app: App, root: HTMLElement) {
  const { core, store, view } = app, sound = new Rumble(), graphs = graphWindow(app);
  /** Flights of this visit, newest first. */
  let record: Flight | null = null, flights: Flight[] = [];
  let state: State = 'wait', looks: Look[] = [], shown = 0, warp = 1, paused = false, asking = false, visit = 0, ended = false, slowed = false;
  let events: FlightEvent[] = [], told = 0, passed = 0, countdown = 0, textClock = 0;
  /** This flight, and the same one flown ahead of time by the core. `byHand`: the player stepped in, so what was expected no longer holds. */
  let log = new FlightLog(1, 1, false), expected: FlightLog | null = null, byHand = false;

  // ---- on the page ----
  const time = h('output', { class: 'clock' }, 'T−00:05');
  const title = h('p', { class: 'headline', role: 'status' });
  const say = (t: string) => { title.textContent = t; title.classList.remove('go'); void title.offsetWidth; title.classList.add('go'); };
  /** Said once on the way up. */
  const marks: [number, string][] = [[12_000, '12 km: above the weather'], [50_000, '50 km: the sky is black by day'], [100_000, '100 km: this is space'], [420_000, '420 km: as high as the Space Station'], [2_000_000, '2,000 km: end of low Earth orbit'], [35_786_000, '35,786 km: satellites here stand still over one place']];
  // The readings, as a card at the side. Where there is no room for it the panel shows the first few.
  const c = { alt: cell('Height', true), climb: cell('Climbing'), over: cell('Sideways'), speed: cell('Speed'), mach: cell('Mach'), g: cell('Felt on board'), q: cell('Push of the air'), weight: cell('Weight'), push: cell('Throttle'), lean: cell('Lean'), spin: cell('Spin'), orbit: cell('Orbit if engines stop') };
  const few = { alt: cell('Height'), speed: cell('Speed'), climb: cell('Climbing'), g: cell('Felt on board') }, high = gauge(), rate = gauge(true);
  const fuel = h('div', { class: 'tanks', 'aria-label': 'Propellant left' }), orbitRow = h('div', { class: 'cells' }, c.orbit.el);
  /** On a narrow window only one card is open at a time. `at_`: the look on show. */
  const alone = (d: HTMLDetailsElement) => { if (d.open && innerWidth < 760) (d === maps ? readings : maps).open = false; }; let at_ = 0;
  const readings: HTMLDetailsElement = h('details', { class: 'panel tray', ontoggle: () => { alone(readings); if (root.hidden) return; show(); const l = looks[at_]; if (l) readout(l, sense(l, looks[at_ - 1])); fit(); } }, h('summary', {}, 'Readings'),
    h('div', { class: 'cells one' }, c.alt.el, high.el), h('div', { class: 'cells' }, c.climb.el, c.over.el, rate.el), fuel, h('div', { class: 'cells' }, c.speed.el, c.g.el, c.mach.el, c.q.el), h('div', { class: 'cells' }, c.weight.el, c.push.el, c.lean.el, c.spin.el), orbitRow);
  const read = h('div', { class: 'cells read', 'aria-label': 'Instruments' }, few.alt.el, few.speed.el, few.climb.el, few.g.el);
  const line = timeline(t => seek(t));
  /** Move the replay to this second and hold it there. */
  const seek = (t: number) => { shown = t; setPause(true); view.fire.clear(); view.redraw(); again(true); };
  /** Between the result and the flight seen again. */
  const again = (on: boolean) => { if (replaying === on || state !== 'done') return; replaying = on; show(); fit(); };
  const fromStart = () => { again(true); shown = 0; told = events.length; view.fire.clear(); setPause(false); };
  const playPause = () => { if (state === 'done' && paused && shown >= looks.at(-1)!.time_s - 0.05) fromStart(); else { if (paused) again(true); setPause(!paused); } };
  const state_ = document.getElementById('sub')!, tell = () => { const t = state === 'wait' ? !store.items.length ? 'No rocket yet' : store.facts?.problems.length ? 'Not ready to fly' : spaceStart() ? 'Ready, in orbit' : 'Ready on the pad' : state === 'count' ? 'Countdown' : (log.at(shown)?.name ?? 'On the pad') + (state === 'done' ? replaying ? ', replay' : '' : paused ? ', paused' : warp > 1 ? `, time ${num(warp)}×` : ''); if (state_.textContent !== t) state_.textContent = t; };
  const cams = choice<CameraMode>('Camera', [['chase', 'Follow'], ['ground', 'From the ground'], ['onboard', 'On board'], ['lens', 'With the Moon']], m => setCam(m));
  /** Of use only once the sky is dark. */
  const far_ = cams.el.children[3] as HTMLElement; ['Behind the rocket (key 1)', 'From where people stand (key 2)', 'From a camera on the rocket (key 3)', 'Through a long lens with the Moon behind (key 4)'].forEach((t, i) => { (cams.el.children[i] as HTMLElement).title = t; });
  // Through a long lens, from beside the rocket. Only once the sky is dark.
  const gaze = h('select', { class: 'gaze short', 'aria-label': 'Look at', hidden: true, onchange: () => { view.gazeAt = gaze.value || null; view.redraw(); } }, h('option', { value: '' }, 'Look at…'), ['Sun', 'Moon', 'Earth', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'].map(n => h('option', { value: n }, n)));
  const noGaze = () => { gaze.value = ''; view.gazeAt = null; };
  function setCam(m: CameraMode) { noGaze(); view.setMode(m); cams.set(m); if (m === 'lens' && view.moonHidden) app.say('The Moon is behind the Earth right now. Wait for it to rise.'); }
  const speeds = choice<number>('Speed of time', [[1, '1×'], [2, '2×'], [5, '5×'], [20, '20×'], [60, '60×'], [300, '300×'], [1500, '1,500×'], [10000, '10,000×']], w => { warp = w; speeds.set(w); });
  // In orbit, after the climb.
  let roaming = false;
  const aims = choice<Heading>('Nose points', [['forward', 'Forward'], ['backward', 'Backward'], ['outward', 'Up'], ['inward', 'Down'], ['north', 'Left'], ['south', 'Right']], to => { aims.set(to); void core.command('live', { type: 'point', to }); });
  const by = h('input', { type: 'number', id: 'boost-by', min: 1, max: 5000, step: 1, value: 50 });
  const burn = h('button', { type: 'button', onclick: () => {
    const v = Number(by.value), b = looks.at(-1)!.bodies[0]!; if (!(v > 0)) return;
    if (b.engine_on) { void core.command('live', { type: 'shutdown' }); return; }
    if (!b.can_light) { app.say('This engine cannot be lit again. Drop this stage to use the next one.'); return; }
    warp = 1; speeds.set(1); void core.command('live', { type: 'boost', by_m_s: v });
  } }, 'Burn');
  const home = h('button', { type: 'button', title: 'How much to slow down, right here, to fall back', onclick: () => {
    const t = looks.at(-1)!.bodies[0]!.telemetry; if (!t) return;
    // Size of the orbit now, and of one whose low point is 40 km up: both follow from energy.
    const R = 6_371_000, mu = 3.986004418e14, r = R + t.altitude_m, a = R + (t.orbit_m[0] + t.orbit_m[1]) / 2, v = Math.sqrt(mu * (2 / r - 1 / a)), w = Math.sqrt(mu * (2 / r - 2 / (r + R + 40_000)));
    by.value = String(Math.max(1, Math.round(v - w))); aims.set('backward'); void core.command('live', { type: 'point', to: 'backward' }); app.say('Turning round. Wait until it points backward, then burn.');
  } }, 'Come down');
  /** A burn planned for later: the core lights the engine at that second. */
  let due: { at: number; by: number } | null = null;
  /** The way to come, asked for about once a second. */
  const map = spaceMap(), ground = groundMap(); let mapAsked = 0, lookedAt = 0, skyAsked = 0, sky: SkyBody[] | null = null;
  const maps: HTMLDetailsElement = h('details', { class: 'panel tray', ontoggle: () => { alone(maps); mapAsked = 0; if (!root.hidden) drawMap(); } }, h('summary', {}, 'Map'), ground.el, map.el);
  const drawMap = () => { map.el.hidden = !roaming || state !== 'fly' || !mapped; ground.el.hidden = !map.el.hidden; if (!maps.open || maps.hidden) return; if (map.el.hidden) ground.draw(log, state === 'done' ? null : expected, shown); };
  /** Whether the way to come through space is known. */
  let mapped = false;
  const nearMoon = () => !!looks.at(-1)?.bodies[0]!.telemetry?.moon?.orbit_m;
  const toMoon = h('button', { type: 'button', title: 'Work out when to burn, and how much', onclick: async () => {
    if (due) { due = null; moonWords(); return; }
    const l = looks.at(-1)!; if (!l.bodies[0]!.can_light) { app.say('This engine cannot be lit again. Drop this stage to use the next one.'); return; }
    warp = 1; speeds.set(1); const stay = nearMoon(), trip = await (stay ? core.moonStay('live') : core.moonTrip('live')), from = looks.at(-1)!.time_s;
    if (!trip) { app.say(stay ? 'It is already on its way out, or its path ends in the Moon.' : 'No single burn leads there from this orbit. Launch with the heading “To the Moon” from the Path screen.'); return; }
    due = { at: Math.max(from, l.time_s + trip.wait_s), by: trip.by_m_s }; by.value = String(Math.round(trip.by_m_s)); aims.set(stay ? 'backward' : 'forward'); void core.command('live', { type: 'point', to: stay ? 'backward' : 'forward' });
    toMoon.textContent = 'Cancel the burn';
    app.say(`Burn of ${num(trip.by_m_s)} m/s in ${clock(trip.wait_s, false)}. It lights by itself. ${stay ? `Then it stays about ${far(trip.pass_m)} above the Moon.` : `At the Moon after ${num(trip.arrive_s / 86400, 1)} days.`}`);
  } }, 'To the Moon');
  const land = h('button', { type: 'button', title: 'Leave the orbit, brake with the engine and set down softly', onclick: () => {
    const b = looks.at(-1)!.bodies[0]!; if (!b.can_light) { app.say('This engine cannot be lit again. Drop this stage to use the next one.'); return; }
    due = null; void core.command('live', { type: 'land' }); aims.set('backward'); app.say('It lands by itself now. Pick a direction for the nose to stop that.');
  } }, 'Land here');
  /** Going round the Moon or away has no end by itself, so it is looked for on the way. */
  const roundMoon = () => { for (const m of award(outcome(store.design, 0, looks.slice(-1), events, 0), store.design.name)) say(`Achievement: ${m.name}`); };
  const moonWords = () => { const o = looks.at(-1)?.bodies[0]!.telemetry?.moon?.orbit_m; land.hidden = !o || o[1] < 0; home.hidden = !!o; toMoon.hidden = !due && !!o && o[1] >= 0; if (!due) toMoon.textContent = nearMoon() ? 'Stay at the Moon' : 'To the Moon'; };
  const roam = h('div', { class: 'row roam' }, h('span', { class: 'hint' }, 'Nose points'), aims.el, h('label', { class: 'inline', for: 'boost-by' }, 'Change speed by, m/s ', by), burn, home, toMoon, land);
  const pause = iconButton('pause', 'Pause', () => playPause());
  const mute = iconButton('sound', 'Sound off', () => { sound.on = ambience.on = !sound.on; hear(0, false); mute.replaceChildren(icon(sound.on ? 'sound' : 'mute') as unknown as Node); mute.setAttribute('aria-label', sound.on ? 'Sound off' : 'Sound on'); mute.title = sound.on ? 'Sound off' : 'Sound on'; });
  const go = h('button', { type: 'button', class: 'primary', title: 'Space bar', onclick: () => launch() }, 'Launch');
  // Side boosters are many and alike: only those that come back are worth a look.
  const isSide = (i: number) => { const b = view.moment!.bodies[i]!, all = store.facts!.layout.stages; return b.stages[1] > all.length || !!all[b.stages[0]]?.side; };
  const others = () => { const back = !!(store.design.program?.stages_return && store.design.program.sides_keep); return view.moment ? view.moment.bodies.flatMap((_, i) => i && (back || !isSide(i)) ? [i] : []) : []; };
  const other = h('button', { type: 'button', onclick: () => { const all = [0, ...others()]; view.watch = all[(all.indexOf(view.watch) + 1) % all.length]!; if (view.mode === 'ground' || view.mode === 'lens') setCam('chase'); otherWords(); view.redraw(); } }), otherWords = () => { const all = others(); other.hidden = !all.length; const next = [0, ...all][([0, ...all].indexOf(view.watch) + 1) % (all.length + 1)]; const alike = next ? all.filter(i => isSide(i) === isSide(next)) : [], what = next && isSide(next) ? 'side booster' : 'dropped stage'; other.textContent = next ? alike.length > 1 ? `Watch ${what} ${alike.indexOf(next) + 1}` : `Watch the ${what}` : 'Watch the rocket'; };
  other.hidden = true;
  const act = (label: string, type: 'stage' | 'shutdown' | 'deploy_parachute' | 'ignite' | 'land' | 'legs', done: string) => h('button', { type: 'button', onclick: () => { if (state === 'fly') stepIn(); if (state === 'fly') void core.command('live', { type }).then(() => app.say(done)); } }, label);
  const legs = act('Legs out', 'legs', 'Legs told to swing out.');
  const plates = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { if (state !== 'fly') return; stepIn(); const open = plates.getAttribute('aria-pressed') !== 'true'; void core.command('live', { type: 'brakes', level: open ? 1 : 0 }).then(() => { plates.setAttribute('aria-pressed', String(open)); app.say(open ? 'Air brakes told to open.' : 'Air brakes told to shut.'); }); } }, 'Air brakes');
  const hands = h('details', { class: 'hands' }, h('summary', {}, 'Take over by hand'), h('div', {}, act('Drop this stage', 'stage', 'Stage dropped.'), act('Stop engine', 'shutdown', 'Engine told to stop. Solid motors cannot stop.'), act('Relight engine', 'ignite', 'Engine told to light.'), act('Open parachute', 'deploy_parachute', 'Parachute told to open.'), act('Land on the engine', 'land', 'It tries to land by itself.'), legs, plates));
  const crash = h('input', { type: 'checkbox', id: 'crash-test', onchange: () => void ready() }), crashRow = h('label', { class: 'check', for: 'crash-test' }, crash, 'Crash test: parachutes stay packed');
  const jump = (way: 1 | -1) => seek(line.step(way)), result = h('button', { type: 'button', onclick: () => { seek(looks.at(-1)!.time_s); again(false); } }, 'Result'), prev = iconButton('before', 'To what happened before', () => jump(-1)), next = iconButton('after', 'To what happens next', () => jump(1));
  const buttons = h('div', { class: 'row transport' }, go, time, h('div', { class: 'row tight' }, prev, pause, next), result, crashRow, speeds.el, cams.el, gaze, other, mute, iconButton('camera', 'Save a picture of the view', () => void app.photo()), hands);
  const card = h('section', { class: 'card', 'aria-label': 'Result' }), controls = h('section', { class: 'panel dock', 'aria-label': 'Flight' }, card, read, line.el, buttons, roam);
  // How far to the ground and how fast, beside the ring that the view lays on it.
  const aidHigh = h('b'), aidFast = h('small'), aid = h('p', { class: 'aid', 'aria-hidden': 'true', hidden: true }, aidHigh, aidFast); let aidAt = '';
  root.append(aid, h('div', { class: 'aside' }, readings, title), h('div', { class: 'aside right' }, maps), controls);
  const roomy = matchMedia('(min-width: 1100px) and (min-height: 640px)'), sides = () => { readings.open = maps.open = roomy.matches; }; roomy.addEventListener('change', sides); sides();
  cams.set('chase'); speeds.set(1);

  /** From here on the flight is the player's own. */
  const stepIn = () => { byHand = true; expected = null; };
  const setPause = (p: boolean) => { paused = p; pause.replaceChildren(icon(p ? 'play' : 'pause') as unknown as Node); pause.setAttribute('aria-label', p ? 'Play' : 'Pause'); pause.title = p ? 'Play' : 'Pause'; };
  const show = () => { root.dataset.state = state; view.calm = state === 'wait'; go.hidden = state !== 'wait'; pause.hidden = state === 'wait' || state === 'count'; hands.hidden = state !== 'fly'; card.hidden = state !== 'done' || replaying; prev.hidden = next.hidden = state !== 'done'; result.hidden = !replaying; line.el.classList.toggle('low', !card.hidden); speeds.el.hidden = !card.hidden || state === 'wait' || state === 'count'; far_.hidden = state === 'wait' || state === 'count' || gaze.hidden; crashRow.hidden = state !== 'wait' || !store.facts?.layout.parts.some(p => p.part.recovery?.length); legs.hidden = !store.facts?.layout.parts.some(p => p.part.legs?.folds); plates.hidden = !store.facts?.layout.parts.some(p => p.part.brakes); if (state !== 'fly') plates.setAttribute('aria-pressed', 'false'); roam.hidden = !roaming || state !== 'fly'; for (const b of [...speeds.el.children].slice(5)) (b as HTMLElement).hidden = !roaming;  readings.hidden = maps.hidden = !card.hidden; read.hidden = readings.open || readings.hidden; tell(); drawMap(); };
  /** The result is put away and the flight is seen again. */
  let replaying = false;

  async function ready() {
    const mine = ++visit;
    state = 'wait'; roaming = replaying = byHand = mapped = false; expected = null; due = null; burnAt = Infinity; map.set(null); sky = null; noGaze(); gaze.hidden = true; looks = []; events = []; told = passed = 0; shown = 0; fastest = 50; log = newLog(); warp = 1; at_ = 0; ended = slowed = false; speeds.set(1); setPause(false); title.textContent = ''; title.classList.remove('go'); view.fire.clear(); show();
    line.set(log, null, 0, false); drawMap(); time.textContent = clock(spaceStart() ? 0 : -COUNT_S); root.classList.toggle('empty', !store.items.length); tell();
    go.disabled = true;
    const bad = store.facts.problems;
    if (!store.items.length) { title.replaceChildren('There is no rocket on the pad yet. ', h('button', { type: 'button', class: 'link', onclick: () => void app.quick() }, 'Take First Flight'), ' or ', h('button', { type: 'button', class: 'link', onclick: () => app.rockets() }, 'open another'), '.'); view.moment = null; return; }
    if (bad.length) { title.textContent = bad[0]!; view.moment = null; return; }
    try {
      if (store.facts.steers && !store.design.path && !spaceStart()) { app.busy('Estimating the path'); await app.plan(); app.busy(null); }
      const q = { ...request(app, true), parachutes: !crash.checked }, l = await core.launch('live', q);
      if (mine !== visit) return;
      record = new Flight(store.design.name); record.add(l); log.add(l);
      looks = [l]; view.watch = 0; view.moment = between(l, l, 0); go.disabled = false; tanks(l); readout(l); line.set(log, null, 0, false); tell(); drawMap(); time.textContent = clock(spaceStart() ? 0 : -COUNT_S); go.textContent = spaceStart() ? 'Take over' : 'Launch'; view.setLive(true); if (!spaceStart()) void flyAhead(mine, q);
    } catch (e) { app.busy(null); title.textContent = (e as Error).message; }
  }
  const newLog = () => new FlightLog(store.facts?.layout.stages.length ?? 1, Math.max(0, ...(store.facts?.layout.parts ?? []).map(p => p.part.recovery?.length ?? 0)), !!store.design.program?.start, inOrbit() ? null : startHeight());
  /** The same flight in the background, so that the line can show what is to come. */
  async function flyAhead(mine: number, q: LaunchRequest) {
    const l = newLog(), wanted = () => mine === visit && !byHand && state !== 'done';
    try {
      let x = await core.launch('test', q); l.add(x); if (!wanted()) return; await core.command('test', { type: 'ignite' });
      while (wanted()) {
        x = await core.run('test', x.time_s < 30 ? 0.25 : x.time_s < 900 ? 1 : 5); l.add(x);
        if (!x.finished && !x.bodies[0]!.down && !x.in_orbit && x.time_s < 21_600 && !x.events.some(e => e.type === 'no_liftoff')) continue;
        if (wanted()) { expected = l; line.set(log, expected, shown, false); drawMap(); } return;
      }
    } catch { /* the flight itself will say what is wrong */ }
  }
  function launch() { if (state !== 'wait' || !looks.length) return; const at = spaceStart(); if (at) { sound.start(); flyOn(); setCam('chase'); return; } sound.start(); countdown = COUNT_S; state = 'count'; show(); fit(); }

  const spaceStart = () => { const s = store.design.program?.start; return s && s.at !== 'air' ? s.at : null; };

  /** When a planned burn begins on screen, time goes back to normal. */
  let burnAt = Infinity;
  /** Keep a little flight ahead of what is on screen, so drawing never waits for the core. */
  function feed(mine: number) {
    if (asking || ended || state !== 'fly') return;
    const last = looks.at(-1)!; let piece = Math.min(roaming ? (warp > 1500 ? 300 : 30) : 5, Math.max(1 / 30, warp / 30));
    if (last.time_s - shown > piece * 2.5) return;
    if (due) {
      if (last.time_s >= due.at - 0.02) { void core.command('live', { type: 'boost', by_m_s: due.by }); burnAt = due.at; due = null; }
      else piece = Math.min(piece, due.at - last.time_s);
    }
    asking = true;
    void core.run('live', piece).then(l => {
      asking = false; if (mine !== visit) return;
      events.push(...l.events); looks.push(l); record?.add(l); log.add(l);
      // Older flight is kept more coarsely, for the replay.
      const old = looks.length - 200;
      if (old > 1 && looks[old]!.time_s - looks[old - 1]!.time_s < 0.19 && looks[old + 1]!.time_s - looks[old - 1]!.time_s < 0.21) looks.splice(old, 1);
      if (l.finished || l.bodies[0]!.down || l.events.some(e => e.type === 'no_liftoff') || l.time_s > (roaming ? 864_000 : 21_600)) ended = true;
    }, e => { asking = false; ended = true; app.say((e as Error).message); });
  }

  view.onFrame(dt => {
    if (root.hidden || !looks.length) return;
    if (state === 'count') {
      countdown -= dt; time.textContent = clock(-Math.ceil(countdown));
      if (countdown <= 0) { state = 'fly'; show(); fit(); void core.command('live', { type: 'ignite' }); }
      return;
    }
    if (state === 'wait') return;
    const mine = visit, last = looks.at(-1)!;
    feed(mine);
    const before = shown;
    if (!paused) shown = Math.min(last.time_s, shown + dt * warp);
    // Find the two looks around the time on screen.
    let lo = 0, hi = looks.length - 1;
    if (state === 'fly' && hi > 60 && looks[hi - 60]!.time_s < shown) lo = hi - 60;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (looks[m]!.time_s <= shown) lo = m; else hi = m; }
    const a = looks[lo]!, b = looks[hi]!;
    view.moment = between(a, b, Math.min(1, Math.max(0, (shown - a.time_s) / Math.max(b.time_s - a.time_s, 1e-6)))); view.moment.sky = sky;
    if (shown > before) for (const e of events) if (e.type === 'touchdown' && e.water && e.time_s > before && e.time_s <= shown) view.splashAt(e.body, e.speed_m_s);
    // High up the planets come out. They move so little that a look a second is enough.
    if (state === 'fly' && (b.bodies[0]!.telemetry?.height_m ?? 0) > 9000 && !(far_.hidden = gaze.hidden = false) && performance.now() - skyAsked > 1000) { skyAsked = performance.now(); void core.sky('live').then(s => { if (mine === visit) sky = s; }, () => {}); }
    at_ = shown >= b.time_s - 1e-6 ? hi : lo; const near = looks[at_]!, t = near.bodies[0]!.telemetry, r = sense(near, near === b ? a : looks[lo - 1]);
    if (shown >= burnAt) { burnAt = Infinity; warp = Math.min(warp, 5); speeds.set(warp); }
    // Nobody should miss the landing: back to real speed shortly before it. Faster again is one click away.
    if (state === 'fly' && !slowed && warp > 1 && r && r.climb_m_s < -2 && r.height_m < -r.climb_m_s * (3 + warp * 0.15)) { slowed = true; warp = 1; speeds.set(1); }
    while (told < events.length && events[told]!.time_s <= shown + 0.02) { const e = events[told]!, t = e.type === 'rule' ? ruleWords(store.design.program, e.index) : headline(e); if (t) say(t); if (events[told]!.type === 'liftoff') sound.start(); told++; }
    if (t && passed < marks.length && t.climb_m_s > 0 && t.height_m > marks[passed]![0]) say(marks[passed++]![1]);
    const thrust = a.bodies.reduce((s, x) => s + (x.engine_on ? 1 : 0), 0);
    sound.set(thrust && !paused ? store.facts.layout.diameter_m : 0, view.listener, Math.exp(-Math.max(view.moment.height_m, 0) / 7200), view.mode === 'onboard', view.ears.y);
    hear(t && !paused ? t.speed_m_s : 0, !!thrust && !paused);
    line.now(shown); if (r) guide(r, dt);
    if ((textClock += dt) > 0.1) { textClock = 0; moonWords(); otherWords(); if (roaming && performance.now() - lookedAt > 1000) { lookedAt = performance.now(); roundMoon(); }
      if (roaming && maps.open && state === 'fly' && performance.now() - mapAsked > 900) { mapAsked = performance.now(); void core.ahead('live', 9e5).then(a => { if (mine === visit) { mapped = !!a; drawMap(); map.set(a, near.bodies[0]!.engine_on); } }, () => {}); }
      if (roaming) burn.textContent = near.bodies[0]!.engine_on ? 'Stop' : 'Burn'; time.textContent = clock(shown); if (r) readout(near, r); tanks(near); tell(); }
    if ((slowClock += dt) > 0.3) { slowClock = 0; line.draw(); drawMap(); }
    if (state === 'fly' && ended && shown >= last.time_s - 1e-6) finish();
  });

  let slowClock = 0, guided = 0;
  /** The ring on the ground, and the label beside it. */
  function guide(r: Reading, dt: number) {
    const m = view.moment!, i = view.watch, b = m.bodies[i]; if (!b) return;
    view.descends = i ? b.engine_on && b.velocity.y < -1 : log.at(shown)?.name === 'Landing burn';
    const l = view.descends && view.mode !== 'lens' && !view.gazeAt ? view.aid.label : null, free = l && l.y < controls.offsetTop - 24 && l.x < innerWidth - 110; aid.hidden = !free; if (!l || !free) return;
    const at = `translate(${Math.round(l.x + 12)}px,${Math.round(l.y - 18)}px)`; if (at !== aidAt) { aidAt = at; aid.style.transform = at; } aid.style.opacity = l.strength.toFixed(2);
    if ((guided += dt) < 0.1 && aidHigh.textContent) return; guided = 0;
    const down = Math.max(0, -(i ? b.velocity.y : r.climb_m_s)); aidHigh.textContent = far(Math.max(0, i ? b.position.y : above(r))); aidFast.textContent = `${num(down, 1)} m/s down`;
  }
  const inOrbit = () => store.design.program?.start?.at.endsWith('_orbit') ?? false;
  const startHeight = () => { const s = store.design.program?.start; return s?.at === 'air' ? s.height_m : 0; };
  const above = (r: Reading, l: Look = looks.at(-1)!) => log.above(r, l);
  /** How far the nose leans from straight up, in degrees, over the Earth or the Moon. */
  function lean(l: Look, r: Reading): number {
    const b = l.bodies[0]!, t = b.telemetry!, pad = padAxes(store.site.latitude_deg, store.site.longitude_deg), [x, y, z] = pad;
    const up = r.moon ? about(unit(t.moon!.to_m), v(x.z, y.z, z.z), -7.292115e-5 * l.time_s) : upAt(pad, t.latitude_deg, t.longitude_deg);
    return Math.acos(clamp(dot(turn(b.attitude_scene, v(0, 1, 0)), up) * (r.moon ? -1 : 1), -1, 1)) * 180 / Math.PI;
  }
  function readout(l: Look, r = sense(l)) {
    const b = l.bodies[0]!, t = b.telemetry; if (!t || !r) return;
    const up = above(r, l), km = up >= 10_000, high_ = km ? short(up / 1000) : num(up), unit_ = km ? 'km' : 'm', space = roaming && !r.moon, speed = space ? t.space_speed_m_s : r.speed_m_s, sinks = r.climb_m_s < -0.05, rate_ = num(Math.abs(r.climb_m_s), Math.abs(r.climb_m_s) < 10 ? 1 : 0), way = sinks ? 'Sinking' : 'Climbing';
    if (read.offsetParent) { few.alt.set(high_, unit_); few.speed.set(num(speed), 'm/s'); few.climb.set(rate_, 'm/s', way); few.g.set(num(t.felt_g, 1), 'g'); }
    if (!readings.open || readings.hidden) return;
    c.alt.set(high_, unit_, r.moon ? 'Height over the Moon' : 'Height'); c.climb.set(rate_, 'm/s', way); c.over.set(num(r.across_m_s), 'm/s'); c.speed.set(num(speed), 'm/s', space ? 'Speed in space' : 'Speed');
    const seen = (expected ?? log).samples, top = seen.reduce((m, s) => s.moon === r.moon ? Math.max(m, s.h) : m, 1); high.set(up / top); fastest = Math.max(fastest, Math.abs(r.climb_m_s)); rate.set(0.5 + r.climb_m_s / fastest / 2);
    c.g.set(num(t.felt_g, 1), 'g'); c.weight.set(...mass(b.mass_kg).split(' ') as [string, string]); c.push.set(b.engine_on ? num(b.throttle * 100) : 'off', b.engine_on ? '%' : ''); c.lean.set(num(lean(l, r)), '°');
    const air = t.altitude_m < 100_000 && !r.moon; c.mach.el.hidden = c.q.el.hidden = !air; if (air) { c.mach.set(num(t.mach, 2), ''); c.q.set(short(t.dynamic_pressure_pa / 1000), 'kPa'); }
    c.spin.el.hidden = Math.abs(t.spin_hz) < 0.01; if (!c.spin.el.hidden) c.spin.set(short(Math.abs(t.spin_hz)), 'turns/s');
    const o = r.moon ? t.moon!.orbit_m! : t.orbit_m, out = r.moon && o[1] < 0; orbitRow.hidden = r.moon ? o[0] < 0 && !out : !(o[1] > 0 && o[1] < 1e9 && t.height_m > 1000 && o[0] > -2e6);
    if (!orbitRow.hidden) c.orbit.set(out ? num(o[0] / 1000) : `${num(o[0] / 1000)} by ${num(o[1] / 1000)}`, 'km', out ? 'Flies by the Moon at' : 'Orbit if engines stop');
  }
  /** Fastest up or down so far, for the marks beside it. */
  let fastest = 50;
  function tanks(l: Look) {
    const order = store.facts.report?.firing_order ?? [], b = l.bodies[0]!;
    // The core reports the lowest stage; those above it are still full.
    const sides = (store.facts.report?.sides ?? []).map((s, set) => ({ s, on: b.sides.find(x => x.set === set) })).filter(x => x.s.propellant_kg > 0);
    fuel.replaceChildren(...sides.map(({ s, on }, i) => {
      const left = on ? Math.min(1, on.propellant_kg / s.propellant_kg) : 0;
      return h('div', { class: on ? '' : 'gone' }, h('span', {}, sides.length > 1 ? `Boosters ${i + 1}` : 'Boosters'), h('i', {}, h('u', { style: `width:${left * 100}%` })), h('span', {}, on ? `${num(left * 100)}%` : 'dropped'));
    }), ...order.map((s, i) => {
      const gone = s.stage >= b.stages[1], left = gone ? 0 : s.stage === b.stages[1] - 1 ? Math.min(1, b.propellant_kg / s.propellant_kg) : 1;
      return h('div', { class: gone ? 'gone' : '' }, h('span', {}, `Stage ${i + 1}`), h('i', {}, h('u', { style: `width:${left * 100}%` })), h('span', {}, gone ? 'dropped' : `${num(left * 100)}%`));
    }));
  }
  /** What the place sounds like from where the camera is. */
  function hear(speed_m_s: number, noisy: boolean) {
    const e = view.ears; ambience.set({ surface: store.site.surface, time: view.time, wind: padWind(store.design.weather, store.site.altitude_m)?.hard ?? WIND[store.design.wind], height_m: e.y, speed_m_s: view.mode === 'onboard' ? speed_m_s : view.mode === 'chase' ? speed_m_s * 0.2 : 0, beach_m: BEACH_M - e.x, noisy });
  }

  /** Names the part, how hot it got and what it stands. */
  const heated = (k: NonNullable<Look['summary']['skin']>) => { const p = store.facts.layout.parts.find(p => p.stage === k.stage && p.index === k.index && p.surface === k.surface)?.part, c = (x: number) => `${num(x - 273.15)} °C`; return `${p?.display ?? 'one part'}, ${c(k.hottest_k)}; ${k.hottest_k > k.stands_k ? 'more than' : 'can take'} ${k.hottest_k > k.stands_k ? 'the ' : ''}${c(k.stands_k)}${k.hottest_k > k.stands_k ? ' it can take' : ''}`; };
  function finish() {
    if (record && flights[0] !== record) flights = [record, ...flights].slice(0, 6);
    const l = looks.at(-1)!, s = l.summary, o = events.find(e => e.type === 'orbit'), d = events.find(e => e.type === 'touchdown' && !e.body), moon = events.find(e => e.type === 'moon_landing' && !e.body), struck = events.find(e => e.type === 'hit_body' && !e.body), no = events.some(e => e.type === 'no_liftoff');
    readout(l); time.textContent = clock(l.time_s);
    state = 'done'; expected = null; paused = true; setPause(true); view.descends = false; aid.hidden = true; line.set(log, null, l.time_s, true); show(); fit(); sound.set(0, 1, 0, false);
    const joints = l.bodies[0]!.landing?.joints, lost = joints?.filter(j => j.broke).length ?? 0, wet = l.bodies[0]!.landing?.water, hard = d?.type === 'touchdown' && d.speed_m_s > 12, end = place(l);
    const crew = store.facts.layout.parts.reduce((n, p) => n + (p.part.crew ?? 0), 0), won = award(outcome(store.design, crew, looks, events, Math.abs(end[0])), store.design.name);
    const name = struck?.type === 'hit_body' ? `You hit ${struck.name === 'Sun' ? 'the Sun' : struck.name}` : moon?.type === 'moon_landing' ? (moon.speed_m_s < 4 ? 'You landed on the Moon' : 'You hit the Moon') : o?.type === 'orbit' && !d ? 'You are in orbit' : no ? 'It stayed on the pad' : wet === 'sunk' ? 'It sank' : lost ? `It broke into ${lost + 1} pieces` : hard ? 'A hard landing' : wet ? 'Splashdown: it floats' : d ? 'Safe landing' : 'End of the flight';
    const tank = looks.findLast(x => !x.bodies[0]!.down)?.bodies[0]!.propellant_kg ?? 0;
    // What the climb measured says nothing about a flight that began in orbit.
    const climb: [string, string][] = spaceStart() ? [] : [...(o?.type === 'orbit' && !d ? [['Orbit', `${num(o.low_m / 1000)} by ${num(o.high_m / 1000)} km`], ['Tilt to the equator', `${num(o.inclination_deg, 1)}°`]] as [string, string][] : [['Highest point', far(s.apogee_m)] as [string, string]]),
      ['Top speed', `${num(s.max_speed_m_s)} m/s`], ['Most felt on board', `${num(s.max_felt_acceleration_m_s2 / 9.80665, 1)} g`], ['Hardest push of the air', `${short(s.max_dynamic_pressure_pa / 1000)} kPa`],
      ...(s.max_flutter > 0 ? [['Fins', s.max_flutter >= 1 ? `may shake: ${num(s.max_flutter * 100)}% of the speed they can take` : `reached ${num(s.max_flutter * 100)}% of the speed where they may shake`]] as [string, string][] : []),
      ...(s.skin && s.skin.hottest_k > 320 ? [['Hottest skin', heated(s.skin)]] as [string, string][] : []), ...(s.shield_m ? [['Heat shield', `${short(s.shield_m[0] * 1000)} of ${num(s.shield_m[1] * 1000)} mm charred away`]] as [string, string][] : [])];
    const back = standing(l, events), rows: [string, string][] = [...climb,
      ...(struck?.type === 'hit_body' ? [['Speed at the hit', `${num(struck.speed_m_s)} m/s`]] as [string, string][] : []),
      ...(moon?.type === 'moon_landing' ? [['Speed on touching the Moon', `${num(moon.speed_m_s, 1)} m/s`], ['Propellant left', `${num(tank)} kg`]] as [string, string][] : []),
      ...(d?.type === 'touchdown' ? [['Touchdown speed', `${num(d.speed_m_s, 1)} m/s`], ['Distance from the pad', far(Math.abs(end[0]))]] as [string, string][] : []), ...(back.count ? [[back.count > 1 ? 'Dropped stages' : 'Dropped stage', back.count > 1 ? `${back.count} stand, at most ${num(back.speed_m_s, 1)} m/s at touchdown` : `stands, ${num(back.speed_m_s, 1)} m/s at touchdown`]] as [string, string][] : []), ['Flight time', clock(l.time_s, false)]];
    const onward = nextUp();
    card.replaceChildren(h('h2', {}, name),  h('dl', {}, rows.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))), joints ? damage(joints, l.bodies[0]!.landing!.pieces.reduce((n, p) => n + p.folds.length, 0)) : '', won.length ? h('p', { class: 'won' }, icon('check') as unknown as Node, `Achievement: ${won.map(m => m.name).join(', ')}`) : '', onward && h('p', { class: 'onward' }, h('span', {}, h('b', {}, `Next: ${onward.name}. `), onward.text), ' ', h('button', { type: 'button', class: 'link', onclick: () => void app.aim(onward.id) }, 'Open a rocket for it')) || '', h('div', { class: 'row' }, l.in_orbit && !d && !moon && !struck && h('button', { type: 'button', class: 'primary', onclick: flyOn }, 'Fly on'),
      h('button', { type: 'button', class: l.in_orbit && !d && !moon && !struck ? '' : 'primary', onclick: () => void ready() }, 'Fly again'), h('button', { type: 'button', onclick: () => graphs.show(flights) }, 'Graphs'), h('button', { type: 'button', onclick: () => app.go('path') }, 'Edit path'), h('button', { type: 'button', onclick: () => app.go('build') }, 'Edit rocket'),
      h('button', { type: 'button', onclick: fromStart }, 'Replay'))); fit();
  }

  /** On from the moment the orbit was reached, by hand. */
  function flyOn() {
    void core.command('live', { type: 'fly_on' }); roaming = true; stepIn(); replaying = ended = slowed = false; shown = looks.at(-1)!.time_s; told = events.length; state = 'fly'; warp = 1; speeds.set(1); aims.set('forward'); setPause(false); view.fire.clear(); line.set(log, null, shown, false); show(); fit();
  }

  function fit() {
    view.setInsets({ left: 0, right: 0, top: innerWidth <= 640 ? 96 : 64, bottom: (innerHeight - controls.getBoundingClientRect().top) * 0.9 }); }
  return {
    enter() { ambience.on = sound.on; hear(0, false); ambience.start(); show(); fit(); cams.set('chase'); view.setMode('chase'); void ready().then(() => { fit(); if (view.mode === 'chase' && state === 'wait') view.setMode('chase'); }); },
    leave() { visit++; view.descends = false; aid.hidden = true; noGaze(); state = 'wait'; looks = []; view.moment = null; view.setLive(false); sound.set(0, 1, 0, false); ambience.stop(); view.mode = 'orbit'; },
    resize() { fit(); drawMap(); map.draw(); },
    key(k: string) { if (k === ' ') { if (state === 'wait') launch(); else playPause(); return true; } const i = ['1', '2', '3', '4'].indexOf(k); if (i >= 0) { const m = (['chase', 'ground', 'onboard', 'lens'] as const)[i]!; setCam(m); return true; } return false; },
  };
}
