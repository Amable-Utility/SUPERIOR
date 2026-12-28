// Asking the core to fly: requests, quick test flights, and turning its answers into something to draw.
import type { BodyPose, BodyView, FlightEvent, How, JointLoad, LaunchRequest, Look, Moment, Summary } from './contract.ts';
import { padOf } from './ground.ts';
import type { App } from './main.ts';
import { h, num, short } from './ui.ts';
import { sunLongitude } from './view/light.ts';
import { blend, mix, scale, sub } from './view/math.ts';

/** `space`: allow a start in orbit, which only a flight by hand can use. */
export function request(app: App, space = false): LaunchRequest {
  const { design: d, site, facts } = app.store, steers = facts.steers, s = d.program?.start, orbit = space && !!s && s.at !== 'air', start = orbit || !steers && s?.at === 'air' ? s! : null;
  return {
    build: d.build, site: { latitude_deg: site.latitude_deg, longitude_deg: site.longitude_deg, ...padOf(site, facts.layout), wind: d.wind, surface: site.scenery ?? site.surface, gusts: d.gusts, gust_seed: d.gust_seed, weather: d.weather, sun_longitude_deg: sunLongitude(site.longitude_deg, app.view?.time ?? 'morning', site.scenery === 'cliffs') },
    path: steers && !orbit ? d.path : null, limit_g: d.limit_g, rail_length_m: steers ? 1 : Math.max(site.rail_length_m, facts.layout.length_m * 0.9),
    elevation_deg: steers ? 90 : d.rail_elevation_deg, azimuth_deg: steers && !orbit ? 0 : d.azimuth_deg,
    ...(d.program && { program: { ...d.program, start } }),
  };
}

export interface TestFlight {
  /** Distance, height, time. */
  track: [number, number, number][];
  marks: { at: [number, number]; name: string }[];
  end: Summary; time_s: number; lifted: boolean; off_m: number;
  orbit: { low_m: number; high_m: number } | null;
  landed: { range_m: number; speed_m_s: number } | null;
}
export const place = (l: Look): [number, number] => {
  if (l.on_path) return [l.on_path[0], l.on_path[1]];
  const p = l.bodies[0]!.position_scene_m;
  return [Math.hypot(p.x, p.z), l.bodies[0]!.telemetry?.height_m ?? p.y];
};

/** Distance from a line, or 0 once past its end. */
export function offLine(p: [number, number], line: [number, number][]): number {
  if (p[0] >= line.at(-1)![0]) return 0;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!], dx = b[0] - a[0], dy = b[1] - a[1], k = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy));
  }
  return best;
}

/** Fly the whole mission in the background. Null if something newer came along. */
export async function flyTest(app: App, wanted: () => boolean): Promise<TestFlight | null> {
  const q = request(app), { core } = app;
  if (app.store.facts.steers && !q.path) return null;
  const curve = q.path ? await core.curve(q.path) : [];
  let l = await core.launch('test', q);
  await core.command('test', { type: 'ignite' });
  const out: TestFlight = { track: [q.program?.start ? [...place(l), 0] : [0, 0, 0]], marks: [], end: l.summary, time_s: 0, lifted: !!q.program?.start, off_m: 0, orbit: null, landed: null };
  for (let i = 0; i < 1500; i++) {
    l = await core.run('test', l.time_s < 30 ? 0.5 : l.time_s < 900 ? 2 : 10);
    if (!wanted()) return null;
    const at = place(l), nose = l.bodies[0]!; let done = l.finished || nose.down;
    if (!nose.down || out.track.length < 2) out.track.push([at[0], at[1], l.time_s]);
    if (nose.engine_on && curve.length) { out.off_m = Math.max(out.off_m, offLine(at, curve)); }
    for (const e of l.events) {
      if (e.type === 'liftoff') out.lifted = true;
      if (e.type === 'no_liftoff') done = true;
      if (e.type === 'orbit') out.orbit = e;
      if ((e.type === 'separation' || e.type === 'sides_away') && e.body === 0) out.marks.push({ at, name: 'separation' });
      if (e.type === 'touchdown' && e.body === 0) { out.landed = { range_m: at[0], speed_m_s: e.speed_m_s }; done = true; }
    }
    if (done || l.time_s > 5400) break;
  }
  const s = l.bodies[0]!.position_scene_m;
  if (out.landed) out.landed.range_m = Math.abs(l.on_path?.[0] ?? Math.hypot(s.x, s.z));
  out.end = l.summary; out.time_s = l.time_s;
  return out;
}

function landing(a: BodyView, b: BodyView | undefined, k: number): BodyPose['landing'] {
  if (!a.landing) return null;
  const to = b?.landing?.pieces;
  return { ground: a.landing.ground, pieces: to ? a.landing.pieces.map((p, i) => { const q = to[i]!; return { ...p, position: mix(p.position, q.position, k), attitude: blend(p.attitude, q.attitude, k), crushed_m: q.crushed_m }; }) : a.landing.pieces, water: a.landing.water };
}

/** The picture between two looks, k from 0 to 1. */
export function between(a: Look, b: Look, k: number): Moment {
  const dt = Math.max(b.time_s - a.time_s, 1e-6), t = a.bodies[0]!.telemetry!, u = b.bodies[0]!.telemetry ?? t, m = (x: number, y: number) => x + (y - x) * k;
  const bodies = a.bodies.map((x, i): BodyPose => {
    const y = b.bodies[i], same = y && !x.down;
    return {
      stages: x.stages, position: same ? mix(x.position_scene_m, y.position_scene_m, k) : x.position_scene_m, attitude: same ? blend(x.attitude_scene, y.attitude_scene, k) : x.attitude_scene,
      engine_on: x.engine_on, engines: x.engines, throttle: x.throttle, swivel: x.swivel, parachute: x.parachute, legs_out: x.legs_out, brakes: x.brakes, bank: x.bank, escape_tower: x.escape_tower, down: x.down,
      velocity: y ? scale(sub(y.position_scene_m, x.position_scene_m), 1 / dt) : { x: 0, y: 0, z: 0 }, sides: x.sides, landing: landing(x, y, k),
    };
  });
  return { time_s: m(a.time_s, b.time_s), bodies, latitude_deg: m(t.latitude_deg, u.latitude_deg), longitude_deg: Math.abs(u.longitude_deg - t.longitude_deg) > 180 ? t.longitude_deg : m(t.longitude_deg, u.longitude_deg),
    height_m: m(t.height_m, u.height_m), altitude_m: m(t.altitude_m, u.altitude_m), mach: t.mach, dynamic_pressure_pa: t.dynamic_pressure_pa, moon_m: t.moon ? mix(t.moon.to_m, u.moon?.to_m ?? t.moon.to_m, k) : null };
}

export function headline(e: FlightEvent): string | null {
  switch (e.type) {
    case 'liftoff': return 'Liftoff';
    case 'no_liftoff': return 'It did not leave the pad';
    case 'burnout': return e.body ? null : 'Engine out of propellant';
    case 'side_burnout': return 'Side boosters empty';
    case 'sides_away': return e.body ? null : 'Side boosters away';
    case 'engine_stop': return 'Engine stopped';
    case 'engine_out': return 'Middle engine stopped, to go easy on the crew';
    case 'separation': return e.body ? null : 'Stage separation';
    case 'escape_tower_away': return 'Escape tower away';
    case 'legs_out': return e.body ? 'Dropped stage: landing legs out' : 'Landing legs out';
    case 'no_landing': return e.body ? 'The dropped stage cannot land: its engine cannot set it down' : 'This engine cannot set it down here';
    case 'orbit': return 'In orbit';
    case 'boost_end': return 'Burn complete';
    case 'entry': return 'Back into the air';
    case 'too_hot': return e.body ? null : 'Its skin is hotter than it can take';
    case 'flutter': return e.body ? null : 'The fins may begin to shake';
    case 'apogee': return e.body ? null : 'Highest point';
    case 'parachute': return e.body ? null : e.index ? 'Main parachutes open' : 'First parachute open';
    case 'touchdown': return e.water ? e.body ? 'A dropped part fell into the sea' : 'Splashdown' : e.body ? e.speed_m_s < 3 ? 'Dropped stage has landed' : 'A dropped part hit the ground' : 'Touchdown';
    case 'hit_body': return `${e.body ? 'A dropped part hit' : 'It hit'} ${e.name === 'Sun' ? 'the Sun' : e.name}`;
    case 'moon_landing': return e.body ? 'A dropped part hit the Moon' : 'On the Moon';
    case 'broke': return e.body ? null : 'It is breaking apart';
    default: return null;
  }
}

const push = (n: number) => n >= 1e6 ? `${short(n / 1e6)} MN` : n >= 1e3 ? `${short(n / 1e3)} kN` : `${num(n)} N`;
/** A load on a joint: newtons, or newton metres for bending and twisting. */
export const force = (x: number, how: How = 'pull') => how === 'bend' || how === 'twist' ? `${x < 10 ? num(x, 1) + ' N' : push(x)} m` : push(x);
export const howWords: Record<How, string> = { pull: 'pulled apart', push: 'squeezed', side: 'pushed sideways', bend: 'bent', twist: 'twisted' };

/** What gave way in a crash, in the order it happened, and how close the rest came. */
export function damage(joints: JointLoad[], folds = 0): HTMLElement {
  if (!joints.length) return h('p', { class: 'hint' }, 'It came down as one part, so there was no joint to break.');
  const broken = joints.filter(j => j.broke), held = joints.filter(j => !j.broke), worst = held[0];
  const list = h('ol', { class: 'broken' }, broken.map(j => h('li', {}, h('b', {}, j.name), h('span', {}, `${howWords[j.how]} with ${force(j.load, j.how)}, holds ${force(j.limit, j.how)}`))));
  const more = [
    folds > 0 && h('p', { class: 'hint' }, `The walls folded in at ${folds} ${folds === 1 ? 'place' : 'places'}. Where they fold is an estimate from how the force of the blow spreads.`),
    worst && worst.load > 0 && h('p', { class: 'hint' }, `${broken.length ? 'Closest of those that held' : 'Closest to breaking'}: ${worst.name}, ${worst.load / worst.limit < 0.005 ? 'under 1' : num(worst.load / worst.limit * 100)}% of what it can take.`)];
  return h('section', { class: 'damage' }, h('h3', {}, broken.length ? `${broken.length} of ${joints.length} joints broke` : 'Every joint held'), broken.length > 0 && list,
    broken.length ? more : more.some(Boolean) && h('details', {}, h('summary', {}, 'How close it came'), more));
}
