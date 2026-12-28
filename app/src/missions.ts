// Achievements, from a first soft landing to the Moon and beyond. Any rocket may earn them: only what the flight did counts.
import type { Design, FlightEvent, Look, Program } from './contract.ts';
import { fromPreset } from './store.ts';
import { fresh } from './screens/make.ts';

/** What a flight came to. */
export interface Outcome {
  start: 'pad' | 'air' | 'earth_orbit' | 'moon_orbit';
  crew: number;
  top_m: number;
  felt_g: number;
  orbit: { low_m: number; high_m: number } | null;
  /** Touchdown on Earth. */
  landed: { speed_m_s: number; away_m: number; whole: boolean; /** Upright, without a parachute. */ stands: boolean; /** Only for one that came down in the sea. */ floats: boolean | null } | null;
  /** Been in a closed path round the Moon that clears its ground. */
  /** Dropped stages that stand on the ground in one piece, and the speed of the fastest of them at touchdown. */
  back: { count: number; speed_m_s: number };
  round_moon: boolean;
  /** Farthest from the ground so far. */
  far_m: number;
  moon_m_s: number | null;
}
export interface Mission { id: string; name: string; text: string; help: string; design: () => Design; done: (o: Outcome) => boolean }

const program = (p: Partial<Program>): Program => ({ rules: [], start: null, stages_by_rule: false, parachutes_by_rule: false, ...p });
const lander = (): Design => ({
  ...fromPreset('meridian'), name: 'Moon lander', limit_g: null, build: { loose: true, stages: [{ stack: ['capsule_lantern', 'tank_storable', 'engine_topaz'], surface: [] }] },
  program: program({ start: { at: 'moon_orbit', height_m: 50_000 } }),
});
const braked = (): Design => {
  const d = fromPreset('first_flight'), first = d.build.stages[0]!, on = first.stack.indexOf('avionics_bay');
  first.surface = [...(first.surface ?? []), { part: 'own_brakes', on, offset_y_m: 0.02 }];
  const s = fresh('brakes', 0.3048, 'own_brakes'); s.wall_m = 0.003;
  return { ...d, name: 'First Flight with air brakes', own: [...d.own, { ...s, name: 'Air brakes' }], program: program({ rules: [{ when: [{ what: 'time_s', above: true, value: 1 }], act: { type: 'top_at', m: 2000 } }] }) };
};
/** A cloth wing in place of the parachutes. */
const glider = (): Design => {
  const d = fromPreset('first_flight'), first = d.build.stages[0]!, s = fresh('recovery', 0.3048, 'own_wingbay');
  first.stack = first.stack.map(p => p === 'recovery_bay' ? 'own_wingbay' : p);
  return { ...d, name: 'First Flight with a wing', own: [...d.own, { ...s, name: 'Wing bay', outline_m: [[0, 0.1524], [0.7, 0.1524]], chutes: [{ diameter_m: 3.6, cd: 1, wing_m: [5.5, 1.9] }] }], rail_elevation_deg: 86 };
};
const hopper = (): Design => ({
  ...fromPreset('meridian'), name: 'Hopper', limit_g: null, own: [{ ...fresh('legs', 3.2, 'own_hopperlegs'), name: 'Hopper legs' }],
  build: { loose: true, stages: [{ stack: ['capsule_lantern', 'tank_storable', 'engine_jasper'], surface: [{ part: 'own_hopperlegs', on: 1, offset_y_m: 0.05 }] }] },
  program: program({ rules: [{ when: [{ what: 'height_m', above: true, value: 500 }], act: { type: 'land' } }] }),
});
/** The large rocket with a lander for one in place of its crew ship. */
export const farther = (): Design => {
  const d = fromPreset('meridian'), rest = structuredClone(d.build.stages.slice(1)); rest[0]!.stack = ['adapter_320_700', ...rest[0]!.stack.slice(1)];
  return { ...d, name: 'Meridian with a lander', own: [{ ...fresh('legs', 3.2, 'own_moonlegs'), name: 'Lander legs' }],
    build: { ...d.build, stages: [{ stack: ['capsule_lantern', 'adapter_200_320', 'tank_storable', 'tank_storable', 'engine_topaz'], surface: [{ part: 'own_moonlegs', on: 3, offset_y_m: 0.05 }] }, ...rest] } };
};
/** A small rocket on a first stage that comes back. */
const pair = (): Design => {
  const d = hopper(), top = fromPreset('first_flight').build.stages[0]!;
  return { ...d, name: 'Two ways home', wind: 'light', goal: { aim: 'height', height_m: 3000 }, build: { loose: true, stages: [top, { stack: ['interstage', 'tank_storable', 'engine_jasper'], surface: [{ part: 'own_hopperlegs', on: 1, offset_y_m: 0.05 }] }] },
    program: program({ stages_by_rule: true, stages_return: true, rules: [{ when: [{ what: 'speed_m_s', above: true, value: 45 }], act: { type: 'hold_speed', m_s: 45 } }, { when: [{ what: 'height_m', above: true, value: 500 }], act: { type: 'stage' } }] }) };
};
/** A crewed rocket between two boosters that come back. */
const trio = (): Design => {
  const d = hopper(), stack = d.build.stages[0]!.stack, surface = d.build.stages[0]!.surface;
  return { ...d, name: 'Three ways home', wind: 'calm', goal: { aim: 'height', height_m: 3000 }, build: { loose: true, stages: [{ stack, surface: [] }], sides: [{ stack, surface, count: 2 }] }, program: program({ stages_return: true, sides_keep: 0.6 }) };
};
const soft = (o: Outcome, m_s: number) => !!o.landed && o.landed.whole && o.landed.speed_m_s <= m_s, pad = (o: Outcome) => o.start === 'pad';

export const missions: Mission[] = [
  { id: 'up_down', name: 'Up and down', text: 'Climb above 1 km and land in one piece, at 9 m/s or slower.', help: 'First Flight can do this as it is.', design: () => fromPreset('first_flight'), done: o => pad(o) && o.top_m > 1000 && soft(o, 9) },
  { id: 'exact', name: 'On the mark', text: 'Turn round between 1,950 and 2,050 m, and land in one piece.', help: 'This First Flight has air brakes, and a control rule that turns it round at 2,000 m.', design: braked, done: o => pad(o) && Math.abs(o.top_m - 2000) <= 50 && !!o.landed?.whole },
  { id: 'home', name: 'Back home', text: 'Climb above 1 km and land within 100 m of the pad.', help: 'Lean the rail into the wind: about 85°, heading 240°.', design: () => fromPreset('first_flight'), done: o => pad(o) && o.top_m > 1000 && !!o.landed?.whole && o.landed.away_m <= 100 },
  { id: 'glide', name: 'Glide home', text: 'Climb above 1 km and land within 50 m of the pad at 8 m/s or slower, without an engine. A snapped fin is allowed.', help: 'This First Flight has a gliding wing. It steers to the pad by itself and lands against the wind.', design: glider, done: o => pad(o) && o.top_m > 1000 && !!o.landed && o.landed.speed_m_s <= 8 && o.landed.away_m <= 50 && !o.landed.stands },
  { id: 'splash', name: 'Splashdown', text: 'Climb above 1 km, come down in the sea in one piece, and float.', help: 'On Kauaʻi the sea is about 550 m west of the pad.', design: () => ({ ...fromPreset('first_flight'), name: 'First Flight to the sea', site: 'kauai', rail_elevation_deg: 76, azimuth_deg: 270 }), done: o => pad(o) && o.top_m > 1000 && !!o.landed?.whole && o.landed.floats === true },
  { id: 'air', name: 'From an aircraft', text: 'Let go of a rocket in the air and climb above 20 km.', help: 'On the Path screen, choose where it starts from.', design: () => ({ ...fromPreset('first_flight'), name: 'Air launch', rail_elevation_deg: 86, program: program({ start: { at: 'air', height_m: 12_000, speed_m_s: 230 } }) }), done: o => o.start === 'air' && o.top_m > 20_000 },
  { id: 'space', name: 'Edge of space', text: 'Climb above 100 km from the ground.', help: 'Space Shot is made for this.', design: () => fromPreset('space_shot'), done: o => pad(o) && o.top_m > 100_000 },
  { id: 'crew', name: 'A crew in space', text: 'Take someone above 100 km and bring them down in one piece, at 12 m/s or slower.', help: 'Lantern carries one person.', design: () => fromPreset('lantern'), done: o => pad(o) && o.crew > 0 && o.top_m > 100_000 && soft(o, 12) },
  { id: 'hop', name: 'Hop', text: 'Climb above 500 m and stand on the ground again, on the engine alone, at 3 m/s or slower.', help: 'Hopper has a control rule for it. The engine has to swivel, and push with less than the rocket weighs.', design: hopper, done: o => pad(o) && o.top_m > 500 && !!o.landed?.stands && soft(o, 3) },
  { id: 'both', name: 'Two ways home', text: 'Drop the first stage and have it land standing, on its engine. Climb above 2 km with the rest and land that in one piece too.', help: 'Control rules, on the Path screen: the first stage climbs gently, lets go at 500 m and comes back.', design: pair, done: o => pad(o) && o.top_m > 2000 && soft(o, 9) && o.back.count > 0 && o.back.speed_m_s <= 3 },
  { id: 'trio', name: 'Three ways home', text: 'Drop two side boosters and have both land standing, on their engines. Climb above 2 km with the rest and land that in one piece too.', help: 'Control rules, on the Path screen: the boosters stop with 60% of their propellant left.', design: trio, done: o => pad(o) && o.top_m > 2000 && soft(o, 12) && o.back.count > 1 && o.back.speed_m_s <= 3 },
  { id: 'orbit', name: 'Into orbit', text: 'Reach an orbit that stays above 150 km.', help: 'Tandem gets two people there.', design: () => fromPreset('tandem'), done: o => pad(o) && !!o.orbit && o.orbit.low_m >= 150_000 },
  { id: 'lander', name: 'Moon landing', text: 'From an orbit round the Moon, touch down at 4 m/s or slower.', help: 'Press Land here, or try it by hand.', design: lander, done: o => o.moon_m_s !== null && o.moon_m_s <= 4 },
  { id: 'round_moon', name: 'Round the Moon', text: 'Leave from Earth and enter an orbit round the Moon.', help: 'With Meridian: set the heading to the Moon on the Path screen. In orbit, choose Fly on, then To the Moon. When close, Stay at the Moon.', design: () => fromPreset('meridian'), done: o => pad(o) && o.round_moon },
  { id: 'all_the_way', name: 'All the way', text: 'Leave from Earth and touch down on the Moon at 4 m/s or slower.', help: 'Meridian with a lander: heading to the Moon on the Path screen, then in orbit Fly on and To the Moon. Near it, Stay at the Moon. Drop the big stage, then Land here.', design: farther, done: o => pad(o) && o.moon_m_s !== null && o.moon_m_s <= 4 },
  { id: 'leave', name: 'Leaving home', text: 'Get 1.5 million km away from the Earth, where the Sun takes over.', help: 'From an orbit, one long burn forward: about 3,300 m/s.', design: () => fromPreset('meridian'), done: o => o.start !== 'moon_orbit' && o.far_m > 1.5e9 },
];

const upright = (q: Look['bodies'][0]['attitude_scene']) => 1 - 2 * (q.x * q.x + q.z * q.z) > 0.95;

export function standing(last: Look, events: FlightEvent[]) {
  const speeds = last.bodies.flatMap((b, body) => { const e = events.find(e => e.type === 'touchdown' && e.body === body); return body && b.down && e?.type === 'touchdown' && !e.water && b.parachute === null && upright(b.attitude_scene) && !b.landing?.joints.some(j => j.broke) ? [e.speed_m_s] : []; });
  return { count: speeds.length, speed_m_s: Math.max(0, ...speeds) };
}
export function outcome(d: Design, crew: number, looks: Look[], events: FlightEvent[], away_m: number): Outcome {
  const last = looks.at(-1)!, start = d.program?.start?.at ?? 'pad', orbit = events.find(e => e.type === 'orbit'), down = events.find(e => e.type === 'touchdown' && !e.body), moon = events.find(e => e.type === 'moon_landing' && !e.body);
  return {
    start, crew, top_m: last.summary.apogee_m, felt_g: last.summary.max_felt_acceleration_m_s2 / 9.80665,
    orbit: orbit?.type === 'orbit' ? { low_m: orbit.low_m, high_m: orbit.high_m } : null,
    landed: down?.type === 'touchdown' ? { speed_m_s: down.speed_m_s, away_m, whole: !events.some(e => e.type === 'broke' && !e.body) && !last.bodies[0]!.landing?.joints.some(j => j.broke), floats: down.water ? last.bodies[0]!.landing?.water !== 'sunk' : null, stands: !down.water && last.bodies[0]!.parachute === null && upright(last.bodies[0]!.attitude_scene) } : null,
    back: standing(last, events),
    round_moon: looks.some(l => { const o = l.bodies[0]!.telemetry?.moon?.orbit_m; return !!o && o[0] > 0 && o[1] > 0; }),
    far_m: Math.max(0, ...looks.map(l => l.bodies[0]!.telemetry?.height_m ?? 0)),
    moon_m_s: moon?.type === 'moon_landing' ? moon.speed_m_s : null,
  };
}

const KEY = 'superior.missions';
/** Finished missions, each with the name of the rocket that did it. */
export function finished(): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; return Object.fromEntries(missions.flatMap(m => typeof v?.[m.id] === 'string' ? [[m.id, v[m.id]!.slice(0, 60)]] : [])); } catch { return {}; }
}
/** The first one still to earn, in the order of the list. */
export const nextUp = (): Mission | null => { const had = finished(); return missions.find(m => !had[m.id]) ?? null; };
/** Notes down what this flight has done. Gives back the missions done for the first time. */
export function award(o: Outcome, rocket: string): Mission[] {
  const had = finished(), fresh = missions.filter(m => !had[m.id] && m.done(o));
  if (fresh.length) try { localStorage.setItem(KEY, JSON.stringify({ ...had, ...Object.fromEntries(fresh.map(m => [m.id, rocket])) })); } catch { /* private windows may refuse */ }
  return fresh;
}
