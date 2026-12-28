// Thrust curves of real motors, in the two kinds of files that rocket programs share: RASP (.eng) and RockSim (.rse).
import type { Motor } from './contract.ts';
import { all, kid, readXml, xmlText } from './files.ts';

/** Same motor, however its name is written. */
export const sameName = (a: string, b: string) => { const f = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, ''); return f(a) === f(b) && f(a) !== ''; };
/** The same name, or the same letter and thrust in a case of the same width. */
export const fitsName = (m: Motor, name: string, wide: number) => { const short = (t: string) => t.toUpperCase().match(/[A-T]\d+/)?.[0]; return sameName(m.name, name) || (short(name) !== undefined && short(name) === short(m.name) && Math.abs(m.diameter_m - wide) < 0.0015); };
export const pushOf = (m: Motor) => m.curve.reduce((a, p, i, c) => i ? a + (p[0] - c[i - 1]![0]) * (p[1] + c[i - 1]![1]) / 2 : 0, 0);

/** Times in order, a start at nothing if there is none, and an end at nothing. */
function tidy(m: Motor): Motor {
  const c: [number, number][] = []; for (const [t, f] of m.curve) if (Number.isFinite(t) && Number.isFinite(f) && t >= 0 && t > (c.at(-1)?.[0] ?? -1)) c.push([t, Math.max(0, f)]);
  const known = c.length; if (known && c[0]![0] > 0) c.unshift([0, 0]);
  while (c.length > 2 && c.at(-1)![1] === 0 && c.at(-2)![1] === 0) c.pop();
  if (c.length && c.at(-1)![1] > 0) c.push([c.at(-1)![0] + 0.001, 0]);
  if (known < 2 || c.length < 3 || !(m.diameter_m > 0 && m.length_m > 0 && m.propellant_kg > 0 && m.loaded_kg > m.propellant_kg)) throw new Error(`The motor ${m.name || 'in this file'} is not complete.`);
  const { exit_m, ...rest } = m;
  return { ...rest, ...(exit_m! > 0 && exit_m! <= 1.5 * m.diameter_m && { exit_m }), name: m.name.slice(0, 60), maker: m.maker.slice(0, 40), curve: c.slice(0, 1900) };
}

/** One line of name, width mm, length mm, delays, propellant kg, loaded kg, maker, then lines of seconds and newtons. */
export function readEng(text: string): Motor[] {
  const out: Motor[] = []; let now: Motor | null = null;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim(); if (t.startsWith(';')) { if (now?.curve.length) now = null; continue; } if (!t) continue;
    const w = t.split(/\s+/), n = w.map(Number);
    if (w.length === 2 && n.every(Number.isFinite)) { if (!now) throw new Error('This file has a thrust curve without a motor.'); now.curve.push([n[0]!, n[1]!]); if (n[0]! > 0 && n[1] === 0) now = null; continue; }
    if (w.length < 6 || ![1, 2, 4, 5].every(i => Number.isFinite(n[i]))) throw new Error(`This line of the file cannot be read: ${t.slice(0, 60)}`);
    out.push(now = { name: w[0]!, maker: w.slice(6).join(' '), diameter_m: n[1]! / 1000, length_m: n[2]! / 1000, propellant_kg: n[4]!, loaded_kg: n[5]!, curve: [] });
  }
  if (!out.length) throw new Error('There is no motor in this file.');
  return out.map(tidy);
}
/** Sizes in millimetres, weights in grams. */
export function readRse(text: string): Motor[] {
  const out = all({ tag: '', at: {}, kids: [readXml(text)], text: '' }, 'engine').map(e => {
    const n = (k: string) => Number(e.at[k]);
    return tidy({ name: e.at.code ?? '', maker: e.at.mfg ?? '', diameter_m: n('dia') / 1000, length_m: n('len') / 1000, propellant_kg: n('propWt') / 1000, loaded_kg: n('initWt') / 1000, curve: (kid(e, 'data')?.kids ?? []).map((d): [number, number] => [Number(d.at.t), Number(d.at.f)]) });
  });
  if (!out.length) throw new Error('There is no motor in this file.');
  return out;
}
export const readMotors = (text: string) => /^\s*(<\?xml|<engine)/.test(text.replace(/^\ufeff/, '')) ? readRse(text) : readEng(text.replace(/^\ufeff/, ''));

const fix = (x: number, n: number) => String(Number(x.toFixed(n))), word = (t: string) => t.trim().replace(/[\s;]+/g, '-') || 'Unknown';
/** The first point is after the start, and the last one is at no thrust, as the format wants it. */
export const writeEng = (list: Motor[]) => list.map(m => `; ${m.name}, written by Superior\n${word(m.name)} ${fix(m.diameter_m * 1000, 2)} ${fix(m.length_m * 1000, 2)} 0 ${fix(m.propellant_kg, 5)} ${fix(m.loaded_kg, 5)} ${word(m.maker)}\n${m.curve.filter(p => p[0] > 0).map(([t, f]) => `   ${fix(t, 4)} ${fix(f, 3)}`).join('\n')}\n;\n`).join('');
/** The propellant left falls with the push delivered, and the balance point stays in the middle. */
export function writeRse(m: Motor): string {
  const push = pushOf(m), burns = m.curve.at(-1)![0], most = Math.max(...m.curve.map(p => p[1])), at = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}="${xmlText(v)}"`).join(' '); let sum = 0;
  const rows = m.curve.map(([t, f], i, c) => { if (i) sum += (t - c[i - 1]![0]) * (f + c[i - 1]![1]) / 2; return `<eng-data ${at({ t: fix(t, 4), f: fix(f, 3), m: fix(m.propellant_kg * 1000 * Math.max(0, 1 - sum / push), 3), cg: fix(m.length_m * 500, 2) })}/>`; });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<engine-database>\n<engine-list>\n<engine ${at({ mfg: m.maker || 'Unknown', code: m.name, Type: 'single-use', dia: fix(m.diameter_m * 1000, 2), len: fix(m.length_m * 1000, 2), initWt: fix(m.loaded_kg * 1000, 3), propWt: fix(m.propellant_kg * 1000, 3), delays: '0', 'auto-calc-mass': 0, 'auto-calc-cg': 0, avgThrust: fix(push / burns, 3), peakThrust: fix(most, 3), throatDia: 0, exitDia: 0, Itot: fix(push, 3), 'burn-time': fix(burns, 4), massFrac: fix(m.propellant_kg / m.loaded_kg * 100, 2), Isp: fix(push / m.propellant_kg / 9.80665, 2), tDiv: 10, tStep: -1, tFix: 1, FDiv: 10, FStep: -1, FFix: 1, mDiv: 10, mStep: -1, mFix: 1, cgDiv: 10, cgStep: -1, cgFix: 1 })}>\n<comments>Written by Superior</comments>\n<data>\n${rows.join('\n')}\n</data>\n</engine>\n</engine-list>\n</engine-database>\n`;
}

/** What a motor's name alone tells: its letter gives the most push it can hold, the number after it the average thrust. Not the real curve. */
export function standIn(name: string, maker: string, diameter_m: number, length_m: number): Motor | null {
  const m = name.toUpperCase().match(/(?:^|[^A-Z0-9])(\d{2,6})?-?([A-T])(\d{1,5})/) ?? name.toUpperCase().match(/(\d{2,6})?([A-T])(\d{1,5})/); if (!m) return null;
  const top = 2.5 * 2 ** (m[2]!.charCodeAt(0) - 65), said = Number(m[1]), push = said > top / 2 && said <= top ? said : top * 0.75, thrust = Number(m[3]); if (!(thrust > 0)) return null;
  // Ordinary composite motors: about 200 s, and half their weight is propellant.
  const kg = push / (200 * 9.80665), t = push / thrust;
  return { name, maker, diameter_m, length_m, propellant_kg: kg, loaded_kg: 2 * kg, curve: [[0, 0], [0.01, thrust], [t, thrust], [t + 0.01, 0]], guessed: true };
}

/** Usual case widths by letter, in metres. */
const cases: [string, number][] = [['C', 0.018], ['D', 0.024], ['G', 0.029], ['I', 0.038], ['K', 0.054], ['M', 0.075], ['N', 0.098], ['O', 0.152]];
/** Only from a name such as K550: a case as wide as is usual for the letter, and long enough for the propellant. */
export function fromName(text: string, diameter_m?: number): Motor | null {
  const name = text.trim().slice(0, 60), letter = name.toUpperCase().match(/([A-T])\d/)?.[1]; if (!letter) return null;
  const wide = diameter_m && diameter_m > 0.005 && diameter_m <= 1 ? diameter_m : cases.find(c => letter <= c[0])?.[1] ?? 0.2, m = standIn(name, '', wide, 1); if (!m) return null;
  // Six tenths of the case are propellant of 1,700 kg/m³.
  return { ...m, length_m: Math.max(2 * wide, Number((m.propellant_kg / (1700 * 0.6 * Math.PI / 4 * wide ** 2)).toFixed(3))) };
}

/** The open collection of certified motors, kept by volunteers. Asked only when the player presses the button. */
const COLLECTION = 'https://www.thrustcurve.org/api/v1/';
export interface Found { id: string; name: string; maker: string; diameter_m: number; length_m: number; push_ns: number; thrust_n: number; propellant_kg: number; loaded_kg: number; letter: string; exit_m: number }
type Ask = (url: string, init?: RequestInit) => Promise<Response>;
async function collection(ask: Ask, what: string, q: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  let r: Response; try { r = await ask(COLLECTION + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q), signal: AbortSignal.timeout(20_000) }); } catch { throw new Error('ThrustCurve.org cannot be reached from here. Get the motor’s .eng or .rse file from its page and open it instead'); }
  if (!r.ok) throw new Error(`ThrustCurve.org answered with an error (${r.status}). Try again later`);
  const a = await r.json() as { results?: unknown; error?: unknown }; if (typeof a.error === 'string' && a.error) throw new Error(`ThrustCurve.org says: ${a.error.slice(0, 200)}`);
  return Array.isArray(a.results) ? a.results.filter(x => x && typeof x === 'object') as Record<string, unknown>[] : [];
}
const text = (v: unknown) => typeof v === 'string' ? v.slice(0, 60) : '';
export async function searchMotors(name: string, ask: Ask = fetch.bind(globalThis)): Promise<Found[]> {
  const t = name.trim(), common = t.toUpperCase().match(/[A-T]\d+/)?.[0], letter = /^[a-t]$/i.test(t) ? t.toUpperCase() : null;
  const rows = await collection(ask, 'search.json', { ...(letter ? { impulseClass: letter } : common ? { commonName: common } : { designation: t }), maxResults: 100 });
  return rows.map(r => ({ id: text(r.motorId), name: text(r.designation) || text(r.commonName), maker: text(r.manufacturerAbbrev) || text(r.manufacturer), letter: text(r.impulseClass), diameter_m: Number(r.diameter) / 1000, length_m: Number(r.length) / 1000, push_ns: Number(r.totImpulseNs), thrust_n: Number(r.avgThrustN), propellant_kg: Number(r.propWeightG) / 1000, loaded_kg: Number(r.totalWeightG) / 1000, exit_m: (Number(r.nozzleExitDiameter) || 0) / 1000 }))
    .filter(m => m.id && m.name && m.diameter_m > 0 && m.length_m > 0);
}
/** Its thrust curve: the one from its certification, else the maker's, else a player's. */
export async function fetchMotor(m: Found, ask: Ask = fetch.bind(globalThis)): Promise<Motor> {
  const rows = await collection(ask, 'download.json', { motorIds: [m.id], data: 'samples', maxResults: 10 }), rank = (r: Record<string, unknown>) => ['cert', 'mfr', 'user'].indexOf(text(r.source)) >>> 0;
  for (const r of rows.sort((a, b) => rank(a) - rank(b))) {
    const curve = (Array.isArray(r.samples) ? r.samples : []).map((s): [number, number] => [Number(s?.time), Number(s?.thrust)]);
    try { return tidy({ name: m.name, maker: m.maker, diameter_m: m.diameter_m, length_m: m.length_m, propellant_kg: m.propellant_kg, loaded_kg: m.loaded_kg, curve, ...(m.exit_m > 0 && { exit_m: m.exit_m }) }); } catch { /* the next one */ }
  }
  throw new Error(`Nobody has put a usable thrust curve of ${m.name} there`);
}

const KEY = 'superior.motors.v1';
/** Motors opened from files, kept in this browser. */
export function shelf(): Motor[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Motor[]; return Array.isArray(v) ? v.flatMap(m => { try { return [tidy(m)]; } catch { return []; } }) : []; } catch { return []; } }
export function stock(more: Motor[]) { const out = [...more, ...shelf().filter(o => !more.some(m => sameName(m.name, o.name) && m.maker === o.maker))].slice(0, 100); try { localStorage.setItem(KEY, JSON.stringify(out)); } catch { /* full, or refused in a private window */ } }
