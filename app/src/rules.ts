// The player's own control rules, in words and units people use. The flight core keeps SI.
import type { Act, Program, Rule, Watch, When } from './contract.ts';

/** `times`: from the core's unit to the one shown. */
export const watches: Record<Watch, { name: string; unit: string; times: number; value: number }> = {
  time_s: { name: 'Time since launch', unit: 's', times: 1, value: 10 }, height_m: { name: 'Height', unit: 'm', times: 1, value: 1000 }, climb_m_s: { name: 'Climb speed', unit: 'm/s', times: 1, value: 0 },
  speed_m_s: { name: 'Speed', unit: 'm/s', times: 1, value: 100 }, mach: { name: 'Mach number', unit: '', times: 1, value: 1 }, pressure_pa: { name: 'Air pressure on it', unit: 'kPa', times: 0.001, value: 20_000 }, felt_g: { name: 'What the crew feels', unit: 'g', times: 1, value: 4 },
  propellant: { name: 'Propellant left', unit: '%', times: 100, value: 0.2 }, since_burnout_s: { name: 'Time since the engine ran out', unit: 's', times: 1, value: 2 }, since_staging_s: { name: 'Time since a stage dropped', unit: 's', times: 1, value: 2 }, since_top_s: { name: 'Time since the highest point', unit: 's', times: 1, value: 5 },
};
type Kind = Act['type'];
export const acts: Record<Kind, { name: string; unit?: string; times?: number; min?: number; max?: number; value?: number; key?: string }> = {
  throttle: { name: 'throttle to', unit: '%', times: 100, min: 0, max: 100, value: 0.6, key: 'level' }, hold_speed: { name: 'keep the speed at', unit: 'm/s', times: 1, min: 0, max: 12_000, value: 200, key: 'm_s' }, shutdown: { name: 'stop the engine' }, ignite: { name: 'light the engine' }, stage: { name: 'drop the stage' },
  deploy_parachute: { name: 'open the next parachute' }, spin: { name: 'spin it at', unit: '° a second', times: 1, min: -720, max: 720, value: 0, key: 'deg_s' }, end: { name: 'end the flight' },
};
export const amount = (a: Act): number | null => { const k = acts[a.type].key; return k ? (a as unknown as Record<string, number>)[k]! : null; };
export const makeAct = (type: Kind, value?: number): Act => { const a = acts[type]; return { type, ...(a.key && { [a.key]: value ?? a.value }) } as Act; };
const tidy = (x: number) => Number(x.toPrecision(6));
export const actWords = (a: Act) => { const k = acts[a.type], v = amount(a); return v === null ? k.name : a.type === 'spin' && !v ? 'stop the spin' : `${k.name} ${tidy(v * k.times!)}${k.unit === '%' ? '' : ' '}${k.unit}`; };

export const examples: { name: string; hint: string; program: Partial<Program> }[] = [
  { name: 'Easy through the thick air', hint: 'Less thrust while the air pushes hardest', program: { rules: [{ when: [{ what: 'pressure_pa', above: true, value: 25_000 }], act: { type: 'throttle', level: 0.6 } }, { when: [{ what: 'pressure_pa', above: false, value: 15_000 }, { what: 'mach', above: true, value: 1.3 }], act: { type: 'throttle', level: 1 } }] } },
  { name: 'Coast before the next stage', hint: 'Drop the empty stage 5 seconds late', program: { stages_by_rule: true, rules: [{ when: [{ what: 'since_burnout_s', above: true, value: 5 }], act: { type: 'stage' } }] } },
  { name: 'Steady climb', hint: 'Keep 200 m/s with the throttle', program: { rules: [{ when: [{ what: 'speed_m_s', above: true, value: 200 }], act: { type: 'hold_speed', m_s: 200 } }] } },
  { name: 'Stop the spin', hint: 'Needs a part with thrusters', program: { rules: [{ when: [{ what: 'since_burnout_s', above: true, value: 1 }], act: { type: 'spin', deg_s: 0 } }] } },
];

/** From a file or a link: keep what makes sense. Undefined if nothing is left. */
export function cleanProgram(raw: unknown): Program | undefined {
  const p = raw as Partial<Program> | null; if (!p || typeof p !== 'object') return undefined;
  const good = (w: When) => !!w && w.what in watches && Number.isFinite(w.value);
  const rules = (Array.isArray(p.rules) ? p.rules : []).filter((r: Rule) => Array.isArray(r?.when) && r.when.length > 0 && r.when.length <= 4 && r.when.every(good) && r.act?.type in acts && (amount(r.act) === null || Number.isFinite(amount(r.act))))
    .slice(0, 24).map(r => ({ when: r.when.map(w => ({ what: w.what, above: w.above !== false, value: w.value })), act: makeAct(r.act.type, amount(r.act) ?? undefined) }));
  const s = p.start, start = s && Number.isFinite(s.height_m) && Number.isFinite(s.speed_m_s) ? { height_m: Math.min(60_000, Math.max(10, s.height_m)), speed_m_s: Math.min(1500, Math.max(0, s.speed_m_s)) } : null;
  const out: Program = { rules, start, stages_by_rule: p.stages_by_rule === true, parachutes_by_rule: p.parachutes_by_rule === true };
  return rules.length || start || out.stages_by_rule || out.parachutes_by_rule ? out : undefined;
}
