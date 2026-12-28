// Design files with the ending .ork. Written from the published description of that format, not from the program's code:
// https://openrocket.readthedocs.io/en/latest/dev_guide/file_specification.html
import type { Build, BuildStage, Canopy, Design, Layout, Motor, Sketch, Weights } from './contract.ts';
import { kid, readXml, unzip, xmlText, zip, type Node } from './files.ts';
import { fitsName, readRse, sameName, standIn, writeRse } from './motor.ts';
import { caseOf, engines, ownShapes, sideItems, toItems, type Item } from './kit.ts';

type Pt = [number, number];
const num = (n: Node | undefined, tag: string, or = 0) => { const m = kid(n, tag)?.text.match(/-?[\d.]+(?:e[-+]?\d+)?/i), x = m ? Number(m[0]) : NaN; return Number.isFinite(x) ? x : or; };
const say = (n: Node | undefined, tag: string) => kid(n, tag)?.text ?? '';
const yes = (n: Node, tag: string) => say(n, tag) === 'true';

// ---- shapes of noses, as in Crowell, "The Descriptive Geometry of Nose Cones", 1996, and Niskanen 2009, appendix A ----
/** Radius at `x` of a nose this long and this wide at its foot. */
export function noseAt(shape: string, k: number, long: number, foot: number, x: number): number {
  const u = Math.min(1, Math.max(0, x / long));
  if (shape === 'ogive' && k > 0.001) { const a = long / k, rho = Math.sqrt((long * long + foot * foot) * (((2 - k) * long) ** 2 + (k * foot) ** 2) / (4 * (k * foot) ** 2)); return Math.max(0, Math.sqrt(Math.max(0, rho * rho - (a - u * long) ** 2)) - Math.sqrt(Math.max(0, rho * rho - a * a))); }
  if (shape === 'ellipsoid') return foot * Math.sqrt(1 - (1 - u) ** 2);
  if (shape === 'power') return foot * (k > 0 ? u ** k : 1);
  if (shape === 'parabolic') return foot * u * (2 - k * u) / (2 - k);
  if (shape === 'haack') { const t = Math.acos(1 - 2 * u); return foot / Math.sqrt(Math.PI) * Math.sqrt(Math.max(0, t - Math.sin(2 * t) / 2 + k * Math.sin(t) ** 3)); }
  return foot * u;
}
const STEPS = 22;
/** Outline from a narrow end to a wide one. Points stand closer where it bends most, at the narrow end. */
function outline(shape: string, k: number, long: number, thin: number, wide: number, clipped: boolean): Pt[] {
  const n = shape === 'conical' ? 1 : STEPS, x = (i: number) => long * (i / n) ** (thin < 1e-6 ? 2 : 1);
  if (thin > 1e-6 && clipped && shape !== 'conical') { // A longer nose with its tip cut off.
    let low = long, high = long * 1e4; for (let i = 0; i < 100; i++) { const m = Math.sqrt(low * high); if (noseAt(shape, k, m, wide, m - long) < thin) low = m; else high = m; }
    return Array.from({ length: n + 1 }, (_, i) => [x(i), i ? noseAt(shape, k, low, wide, low - long + x(i)) : thin]);
  }
  return Array.from({ length: n + 1 }, (_, i) => [x(i), thin + noseAt(shape, k, long, wide - thin, x(i))]);
}
const mirrored = (p: Pt[]): Pt[] => { const long = p.at(-1)![0]; return [...p].reverse().map(([x, r]) => [long - x, r]); };
/** Radius of an outline at a place. */
function radius(p: Pt[], x: number): number { for (let i = 1; i < p.length; i++) if (x <= p[i]![0]) { const [a, b] = [p[i - 1]!, p[i]!]; return b[0] > a[0] ? a[1] + (b[1] - a[1]) * Math.max(0, x - a[0]) / (b[0] - a[0]) : b[1]; } return p.at(-1)?.[1] ?? 0; }
/** At most so many points, leaving out those that matter least. */
function fewer(p: Pt[], most: number): Pt[] {
  const q = [...p]; const off = (i: number) => { const [a, b, c] = [q[i - 1]!, q[i]!, q[i + 1]!]; return b[0] - a[0] < 1e-9 || c[0] - b[0] < 1e-9 ? Infinity : Math.abs(a[1] + (c[1] - a[1]) * (b[0] - a[0]) / (c[0] - a[0]) - b[1]); };
  for (;;) { let k = 0, low = Infinity; for (let i = 1; i < q.length - 1; i++) { const o = off(i); if (o < low) { low = o; k = i; } } if (!k || (low > 1e-9 && q.length <= most) || q.length <= 2) return q; q.splice(k, 1); }
}

// ---- reading ----
interface Fin { x: number; root: number; kg: number; node: Node; name: string }
interface Mount { x: number; end: number; count: number; motor: Node; over: number }
interface Chute { x: number; canopy: Canopy; early: boolean }
/** What a part and all inside it weighs, as small weights along it, from its front. */
interface Load { lumps: { kg: number; x: number }[]; fins: Fin[]; chutes: Chute[]; mounts: Mount[]; /** Boosters and pods beside it. */ sets: { x: number; node: Node }[] }
interface Seg { name: string; nose: boolean; x0: number; x1: number; pts: Pt[]; wall: number; material: string; finish: string; rough: number }

const sideKinds = ['parallelstage', 'podset'], noNose = 'This rocket does not begin with a nose. Add one to fly it.', noMotor = 'No motor is chosen in the file. Put an engine under it to fly.';
const bodies = ['nosecone', 'bodytube', 'transition'], finKinds = ['trapezoidfinset', 'ellipticalfinset', 'freeformfinset', 'tubefinset'];
const clusters: Record<string, number> = { single: 1, double: 2, '3-row': 3, '4-row': 4, '3-ring': 3, '4-ring': 4, '5-ring': 5, '6-ring': 6, '3-star': 4, '4-star': 5, '5-star': 6, '6-star': 7, '9-grid': 9, '9-star': 9 };
const roughness: Record<string, number> = { rough: 500e-6, roughunfinished: 250e-6, unfinished: 150e-6, normal: 60e-6, smooth: 20e-6, optimum: 5e-6, polished: 2e-6, finishpolished: 0.5e-6, mirror: 0.5e-6 };
const stuffs: [RegExp, string][] = [[/balsa/i, 'balsa'], [/basswood|pine|spruce/i, 'basswood'], [/birch|plywood|\bply\b|maple|wood/i, 'birch'], [/cardboard|paper|kraft|phenolic|fiber$|blue tube/i, 'cardboard'], [/carbon/i, 'carbon_fibre'], [/glass|g-?10|fr-?4/i, 'fiberglass_panel'], [/alumin/i, 'aluminum_6061_t6'], [/titan/i, 'titanium'], [/stainless/i, 'stainless_304'], [/steel|iron/i, 'carbon_steel'], [/copper|brass/i, 'copper'], [/plastic|abs|pvc|styren|nylon|delrin|acrylic|poly|pla\b|petg/i, 'abs_plastic']];
const byWeight: [number, string][] = [[179, 'balsa'], [414, 'basswood'], [680, 'cardboard'], [1050, 'abs_plastic'], [1600, 'carbon_fibre'], [1850, 'fiberglass_panel'], [2700, 'aluminum_6061_t6'], [4430, 'titanium'], [7850, 'carbon_steel']];
function material(n: Node): string { const m = kid(n, 'material'), kg = Number(m?.at.density) || 1000; return stuffs.find(([r]) => r.test(m?.text ?? ''))?.[1] ?? byWeight.reduce((a, b) => Math.abs(Math.log(b[0] / kg)) < Math.abs(Math.log(a[0] / kg)) ? b : a)[1]; }
const density = (n: Node, tag = 'material') => Math.max(0, Number(kid(n, tag)?.at.density) || 0);
function colour(n: Node): string {
  const p = kid(kid(n, 'appearance'), 'paint'); if (!p) return 'white'; const c = [p.at.red, p.at.green, p.at.blue].map(Number);
  return ([['white', [235, 235, 235]], ['black', [25, 25, 25]], ['orange', [230, 80, 20]], ['green', [90, 110, 50]], ['bare', [150, 150, 155]]] as [string, number[]][]).map(([k, v]): [number, string] => [v.reduce((a, x, i) => a + (x - c[i]!) ** 2, 0), k]).sort((a, b) => a[0] - b[0])[0]![1];
}
const points = (n: Node): Pt[] => kid(n, 'finpoints')?.kids.map((p): Pt => [Number(p.at.x), Number(p.at.y)]).filter(p => p.every(Number.isFinite)) ?? [];
const rootOf = (n: Node) => n.tag === 'freeformfinset' ? points(n).at(-1)?.[0] ?? 0 : n.tag === 'tubefinset' ? num(n, 'length') : num(n, 'rootchord');
const longOf = (n: Node): number => sideKinds.includes(n.tag) ? (kid(n, 'subcomponents')?.kids ?? []).reduce((a, k) => a + (bodies.includes(k.tag) ? num(k, 'length') : 0), 0) : finKinds.includes(n.tag) ? rootOf(n) : kid(n, 'length') ? num(n, 'length') : kid(n, 'packedlength') ? num(n, 'packedlength') : num(n, 'outerdiameter');
/** Where a part inside another one begins, from the front of that one. */
function placed(n: Node, host: number): number {
  const p = kid(n, 'axialoffset') ?? kid(n, 'position'), v = Number(p?.text) || 0, how = p?.at.method ?? p?.at.type ?? 'top', own = longOf(n);
  return how === 'bottom' ? host - own + v : how === 'middle' ? (host - own) / 2 + v : how === 'after' ? host + v : v;
}
const round = (r: number) => Math.PI * r * r, spreadOut = (kg: number, x0: number, x1: number, n = 8) => kg > 0 ? Array.from({ length: n }, (_, i) => ({ kg: kg / n, x: x0 + (x1 - x0) * (i + 0.5) / n })) : [];
const moved = <T extends { x: number }>(l: T[], by: number): T[] => l.map(e => ({ ...e, x: e.x + by }));

export interface Opened { name: string; build: Build; own: Sketch[]; said: string[]; elevation: number | null; azimuth: number | null; csv: string | null; height: number | null }

export async function readOrk(bytes: Uint8Array, known: Motor[]): Promise<Opened> {
  const files = await unzip(bytes), main = files.get('rocket.ork') ?? [...files].find(([n]) => n === '' || n.endsWith('.ork'))?.[1]; if (!main) throw new Error('There is no rocket in this file.');
  const doc = readXml(new TextDecoder().decode(main)), rocket = kid(doc, 'rocket'); if (doc.tag !== 'openrocket' || !rocket) throw new Error('This is not a rocket design in the .ork format.');
  return readRocket(doc, files, known);
}
/** `side` is set while reading one booster or pod as a rocket of its own. */
function readRocket(doc: Node, files: Map<string, Uint8Array>, known: Motor[], side?: { setup: string | undefined; mark: string }): Opened {
  const rocket = kid(doc, 'rocket')!;
  const said = new Set<string>(), sims = kid(doc, 'simulations')?.kids.filter(s => s.tag === 'simulation') ?? [], setups = rocket.kids.filter(k => k.tag === 'motorconfiguration');
  const setup = side ? side.setup : (setups.find(s => s.at.default === 'true') ?? setups[0])?.at.configid ?? say(kid(sims[0], 'conditions'), 'configid'), sim = sims.find(s => say(kid(s, 'conditions'), 'configid') === setup && kid(s, 'flightdata')?.kids.some(k => k.tag === 'databranch')) ?? null;
  if (setups.length > 1) said.add(`The file has ${setups.length} sets of motors. This is the one it uses by default.`);

  const stageNodes = kid(rocket, 'subcomponents')?.kids.filter(k => k.tag === 'stage') ?? [], chain = stageNodes.flatMap(s => kid(s, 'subcomponents')?.kids.filter(k => bodies.includes(k.tag)) ?? []);
  if (!chain.length) throw new Error('This rocket has no body.');
  // ---- widths, some of which follow a neighbour ----
  const given = (n: Node, tag: string) => { const t = say(n, tag); return /\d/.test(t) ? num(n, tag) : null; };
  const front = (n: Node) => n.tag === 'nosecone' ? (yes(n, 'isflipped') ? given(n, 'aftradius') : 0) : given(n, n.tag === 'transition' ? 'foreradius' : 'radius'), back = (n: Node) => n.tag === 'nosecone' ? (yes(n, 'isflipped') ? 0 : given(n, 'aftradius')) : given(n, n.tag === 'transition' ? 'aftradius' : 'radius');
  const wide = chain.map((n): [number | null, number | null] => [front(n), back(n)]);
  for (let turn = 0; turn < 2; turn++) {
    wide.forEach((w, i) => { const before = wide[i - 1]?.[1]; if (w[0] === null && before) w[0] = before; if (w[1] === null && chain[i]!.tag === 'bodytube') w[1] = w[0]; });
    for (let i = wide.length - 1; i >= 0; i--) { const w = wide[i]!, after = wide[i + 1]?.[0]; if (w[1] === null && after) w[1] = after; if (w[0] === null && chain[i]!.tag === 'bodytube') w[0] = w[1]; }
  }
  const sizes = new Map(chain.map((n, i) => [n, [wide[i]![0] ?? 0.0125, wide[i]![1] ?? 0.0125] as Pt]));
  function form(n: Node): Pt[] {
    const long = Math.max(num(n, 'length'), 0.001), [a, b] = sizes.get(n)!; if (n.tag === 'bodytube') return [[0, a], [long, a]];
    const p = outline(say(n, 'shape') || 'conical', num(n, 'shapeparameter'), long, Math.min(a, b), Math.max(a, b), yes(n, 'shapeclipped')); return a <= b ? p : mirrored(p);
  }

  // ---- weights ----
  function own(n: Node, host: { r: number; long: number }, mates: Node[]): { kg: number; x: number }[] {
    const long = longOf(n), d = density(n), many = Math.max(1, num(n, 'instancecount', 1)), filled = say(n, 'thickness') === 'filled', t = num(n, 'thickness');
    if (bodies.includes(n.tag)) {
      const p = form(n), out: { kg: number; x: number }[] = [], cuts = n.tag === 'bodytube' ? 8 : 30;
      for (let i = 0; i < cuts; i++) { const a = long * i / cuts, b = long * (i + 1) / cuts, r = radius(p, (a + b) / 2), lean = Math.hypot(1, (radius(p, b) - radius(p, a)) / (b - a)); out.push({ kg: d * (b - a) * (round(r) - (filled ? 0 : round(Math.max(0, r - t * lean)))), x: (a + b) / 2 }); }
      for (const [end, x] of [['fore', -1], ['aft', 1]] as const) { const l = num(n, `${end}shoulderlength`), r = num(n, `${end}shoulderradius`), w = num(n, `${end}shoulderthickness`); if (l > 0 && r > 0) out.push({ kg: d * (l * (round(r) - round(Math.max(0, r - w))) + (yes(n, `${end}shouldercapped`) ? w * round(Math.max(0, r - w)) : 0)), x: x < 0 ? -l / 2 : long + l / 2 }); }
      return out;
    }
    const outer = given(n, 'outerradius') ?? host.r, ring = (r: number, hole: number) => spreadOut(d * long * (round(r) - round(Math.min(r, hole))) * many, 0, long);
    switch (n.tag) {
      case 'innertube': case 'tubecoupler': case 'engineblock': return ring(outer, outer - t).map(l => ({ ...l, kg: l.kg * (clusters[say(n, 'clusterconfiguration')] ?? 1) }));
      case 'centeringring': return ring(outer, given(n, 'innerradius') ?? Math.max(0, ...mates.filter(m => m.tag === 'innertube').map(m => num(m, 'outerradius'))));
      case 'bulkhead': return ring(outer, 0);
      case 'launchlug': return ring(num(n, 'radius'), num(n, 'radius') - t);
      case 'railbutton': return [{ kg: d * round(num(n, 'outerdiameter') / 2) * num(n, 'height') * many, x: long / 2 }];
      case 'masscomponent': return spreadOut(num(n, 'mass'), 0, long, 4);
      case 'parachute': return spreadOut(d * round(num(n, 'diameter') / 2) + density(n, 'linematerial') * num(n, 'linecount') * num(n, 'linelength'), 0, long, 4);
      case 'streamer': return spreadOut(d * num(n, 'striplength') * num(n, 'stripwidth'), 0, long, 4);
      case 'shockcord': return spreadOut(d * num(n, 'cordlength'), 0, long, 4);
      default: return [];
    }
  }
  function finKg(n: Node): number {
    const d = density(n), count = num(n, 'fincount', 3), t = num(n, 'thickness'), root = rootOf(n), tab = num(n, 'tabheight') * num(n, 'tablength');
    if (n.tag === 'tubefinset') { const r = given(n, 'radius') ?? 0; return d * count * root * (round(r) - round(Math.max(0, r - t))); }
    if (n.tag === 'freeformfinset') { const p = points(n); return d * count * t * (tab + Math.abs(p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]!; return a + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2); }
    return d * count * t * (tab + num(n, 'height') * (n.tag === 'ellipticalfinset' ? Math.PI / 4 * root : (root + num(n, 'tipchord')) / 2));
  }
  /** How a setting may differ for the set of motors in use. */
  const chosen = (n: Node, tag: string) => n.kids.find(k => k.tag === tag && k.at.configid === setup) ?? n;
  function load(n: Node, host: { r: number; long: number }, mates: Node[] = []): Load {
    const long = longOf(n), out: Load = { lumps: own(n, host, mates), fins: [], chutes: [], mounts: [], sets: [] }, kids = kid(n, 'subcomponents')?.kids ?? [], r = bodies.includes(n.tag) ? Math.max(...sizes.get(n)!) - (say(n, 'thickness') === 'filled' ? 0 : num(n, 'thickness')) : (given(n, 'outerradius') ?? host.r) - num(n, 'thickness');
    const mine = kid(n, 'overridemass') ? num(n, 'overridemass') : null, whole = yes(n, 'overridesubcomponentsmass') || yes(n, 'overridesubcomponents'), at = kid(n, 'overridecg') ? num(n, 'overridecg') : null, wholeAt = yes(n, 'overridesubcomponentscg') || yes(n, 'overridesubcomponents');
    const sum = (l: { kg: number }[]) => l.reduce((a, b) => a + b.kg, 0);
    const weigh = (kg: number) => { const all = [...out.lumps, ...out.fins], now = sum(all); if (now > 1e-9) for (const l of all) l.kg *= kg / now; else out.lumps = spreadOut(kg, 0, long); };
    const balance = (x: number) => { const all = [...out.lumps, ...out.fins.map(f => ({ kg: f.kg, x: f.x + f.root / 2 }))], now = sum(all), body = sum(out.lumps); if (body > 1e-9) { const by = (x - all.reduce((a, l) => a + l.kg * l.x, 0) / now) * now / body; out.lumps = moved(out.lumps, by); } };
    if (finKinds.includes(n.tag)) { out.lumps = []; out.fins = [{ x: 0, root: long, kg: mine ?? finKg(n), node: n, name: say(n, 'name') }]; return out; }
    if (sideKinds.includes(n.tag)) return { ...out, lumps: [], sets: [{ x: 0, node: n }] };
    if (mine !== null && !whole) weigh(mine); if (at !== null && !wholeAt) balance(at);
    if (kid(n, 'overridecd')) said.add('Drag values that were typed in are left out. The drag here comes from the shape.');
    if (n.tag === 'parachute' || n.tag === 'streamer') {
      const how = chosen(n, 'deploymentconfiguration'), event = say(how, 'deployevent'), cd = given(n, 'cd');
      // An old rule of thumb for ribbons: about 0.3 of their flat area counts. Canopies count 0.8.
      const c: Canopy = n.tag === 'parachute' ? { diameter_m: num(n, 'diameter'), cd: cd ?? 0.8 } : { diameter_m: Math.sqrt(num(n, 'striplength') * num(n, 'stripwidth') * 4 / Math.PI), strip_m: [num(n, 'striplength'), num(n, 'stripwidth')], cd: cd ?? 0.3 };
      if (event === 'ejection') said.add('Parachutes that a motor would push out open at the top of the flight here.');
      if (event !== 'never') for (let i = Math.max(1, num(n, 'instancecount', 1)); i > 0; i--) out.chutes.push({ x: long / 2, early: event !== 'altitude', canopy: { ...c, kg: sum(out.lumps), ...(event === 'altitude' && { at_m: num(how, 'deployaltitude', 200) }) } });
    }
    const mount = kid(n, 'motormount'), motors = mount?.kids.filter(k => k.tag === 'motor') ?? [], motor = motors.find(m => m.at.configid === setup);
    const count = (clusters[say(n, 'clusterconfiguration')] ?? 1) * Math.max(1, num(n, 'instancecount', 1));
    if (motor) { const l = num(motor, 'length'), over = num(mount, 'overhang'); out.mounts.push({ x: long + over - l, end: long, over, count, motor }); }
    for (const k of kids) {
      if (k.tag === 'launchlug' || k.tag === 'railbutton') said.add('Launch lugs and rail buttons count for weight, not for drag.');
      const l = load(k, { r, long }, kids), x = placed(k, long); out.lumps.push(...moved(l.lumps, x)); out.fins.push(...moved(l.fins, x)); out.chutes.push(...moved(l.chutes, x)); out.sets.push(...moved(l.sets, x));
      out.mounts.push(...l.mounts.map(m => ({ ...m, x: m.x + x, end: m.end + x, count: m.count * (clusters[say(n, 'clusterconfiguration')] ?? 1) })));
    }
    if (mine !== null && whole) weigh(mine); if (at !== null && wholeAt) balance(at);
    return out;
  }

  // ---- stages, one behind the other. One without a motor belongs to the next that has one. ----
  interface Group extends Load { segs: Seg[]; long: number }
  const groups: Group[] = []; let open: Group | null = null;
  for (const s of stageNodes) {
    const g: Group = open ?? { segs: [], long: 0, lumps: [], fins: [], chutes: [], mounts: [], sets: [] }, from = g.long, here: Load = { lumps: [], fins: [], chutes: [], mounts: [], sets: [] };
    for (const n of kid(s, 'subcomponents')?.kids ?? []) {
      if (!bodies.includes(n.tag)) { load(n, { r: 0, long: 0 }); continue; }
      const pts = form(n), x0 = g.long, x1 = x0 + pts.at(-1)![0], l = load(n, { r: 0, long: 0 }); g.long = x1;
      g.segs.push({ name: say(n, 'name') || 'Body', nose: n.tag === 'nosecone' && !yes(n, 'isflipped') && !groups.length && !g.segs.length, x0, x1, pts: pts.map(([x, r]) => [x + x0, r]), wall: say(n, 'thickness') === 'filled' ? 1 : num(n, 'thickness'), material: material(n), finish: colour(n), rough: roughness[say(n, 'finish')] ?? 60e-6 });
      here.lumps.push(...moved(l.lumps, x0)); here.fins.push(...moved(l.fins, x0)); here.chutes.push(...moved(l.chutes, x0)); here.sets.push(...moved(l.sets, x0)); here.mounts.push(...l.mounts.map(m => ({ ...m, x: m.x + x0, end: m.end + x0 })));
    }
    if (kid(s, 'overridemass') && (yes(s, 'overridesubcomponentsmass') || yes(s, 'overridesubcomponents'))) { const every = [...here.lumps, ...here.fins], now = every.reduce((a, l) => a + l.kg, 0); if (now > 0) for (const l of every) l.kg *= num(s, 'overridemass') / now; }
    if (kid(s, 'overridecg') && (yes(s, 'overridesubcomponentscg') || yes(s, 'overridesubcomponents'))) { const body = here.lumps.reduce((a, l) => a + l.kg, 0), every = [...here.lumps, ...here.fins.map(f => ({ kg: f.kg, x: f.x + f.root / 2 }))], now = every.reduce((a, l) => a + l.kg, 0); if (body > 0) here.lumps = moved(here.lumps, (from + num(s, 'overridecg') - every.reduce((a, l) => a + l.kg * l.x, 0) / now) * now / body); }
    g.lumps.push(...here.lumps); g.fins.push(...here.fins); g.chutes.push(...here.chutes); g.sets.push(...here.sets); g.mounts.push(...here.mounts);
    if (g.mounts.length) { groups.push(g); open = null; } else open = g;
  }
  if (open) { const last = groups.at(-1); if (!last) groups.push(open); else { const o = open; last.segs.push(...o.segs.map(s => ({ ...s, nose: false, x0: s.x0 + last.long, x1: s.x1 + last.long, pts: s.pts.map(([x, r]): Pt => [x + last.long, r]) }))); last.lumps.push(...moved(o.lumps, last.long)); last.fins.push(...moved(o.fins, last.long)); last.sets.push(...moved(o.sets, last.long)); last.long += o.long; } }

  // ---- motors ----
  const mountsInAll = groups.reduce((a, g) => a + g.mounts.length, 0), alone = mountsInAll === 1 && !groups.some(g => g.sets.length);
  function find(m: Mount): Motor | null {
    const n = m.motor, name = say(n, 'designation') || 'Motor', maker = say(n, 'manufacturer'), dia = num(n, 'diameter'), long = num(n, 'length');
    const near = known.find(k => sameName(k.name, name)) ?? known.find(k => fitsName(k, name, dia)); if (near) return near;
    const packed = files.get(`thrustcurves/${say(n, 'digest')}.rse`); if (packed) try { const [k] = readRse(new TextDecoder().decode(packed)); if (k) return k; } catch { /* the next best */ }
    const branch = kid(sim ?? undefined, 'flightdata')?.kids.find(k => k.tag === 'databranch');
    if (branch && alone) {
      const heads = (branch.at.types ?? '').split(','), col = (t: string) => heads.indexOf(t), t = col('Time'), f = col('Thrust'), kg = col('Motor mass'), left = col('Propellant mass');
      const rows = branch.kids.filter(k => k.tag === 'datapoint').map(k => k.text.split(',').map(Number)), burn = rows.filter(r => r[f]! > 0), w = kg >= 0 ? kg : left;
      if (t >= 0 && f >= 0 && w >= 0 && burn.length > 5) {
        const full = Math.max(...rows.map(r => r[w]!).filter(Number.isFinite)) / m.count, end = Math.min(...rows.map(r => r[w]!).filter(Number.isFinite)) / m.count, propellant_kg = full - end;
        if (propellant_kg > 0) { said.add(`The thrust of the ${name} is taken from the flight stored in the file.${kg < 0 ? ' The weight of its empty case is a guess.' : ''}`); return { name, maker, diameter_m: dia, length_m: long, propellant_kg, loaded_kg: kg >= 0 && end > 0 ? full : 2 * propellant_kg, curve: fewer([[0, 0], ...burn.map((r): Pt => [r[t]!, r[f]! / m.count]).filter((p, i, a) => p[0] > (i ? a[i - 1]![0] : 0)), [burn.at(-1)![t]! + 0.01, 0]], 400) }; }
      }
    }
    const guess = standIn(name, maker, dia, long); said.add(guess ? `The file names the motor ${name} but not its thrust. For now it has an even thrust made up from its name. Open the motor's .eng or .rse file to put the real one in.` : `The motor ${name} is not known. Open its .eng or .rse file, then open this design again.`); return guess;
  }

  // ---- parts ----
  const sketches: Sketch[] = [], stamp = Date.now().toString(36), build: Build = { stages: [] }, id = () => `own_${stamp}${side?.mark ?? ''}${sketches.length.toString(36)}`; let end: number | null = null, engineTop: number | null = null, loose = false;
  groups.forEach((g, gi) => {
    const mount = g.mounts.reduce<Mount | null>((a, b) => !a || b.end > a.end ? b : a, null), motor = mount && find(mount), noseEnd = gi === 0 && g.segs[0]?.nose ? g.segs[0].x1 : 0; if (g.mounts.length > 1) said.add('Only one motor mount for each stage is used, the rearmost.');
    let cut = motor ? Math.max(noseEnd, Math.min(mount!.x, g.long - motor.length_m - 0.001)) : g.long, real = motor;
    const clear = () => { for (const f of g.fins) if (f.x < cut - 1e-6 && f.x + f.root > cut + 1e-6) cut = Math.max(noseEnd, Math.min(cut, f.x)); for (const s of g.segs) if (cut > s.x0 && cut - s.x0 < 0.005) cut = s.x0; };
    if (motor) {
      clear(); clear();
      if (g.long - cut < motor.length_m) { said.add(`The motor ${motor.name} is longer than the body. It is cut to fit.`); real = { ...motor, length_m: g.long - cut - 0.0005 }; }
    }
    // Pieces above the motor. Fins that reach over a joint make one piece of its two sides.
    let segs = g.segs.filter(s => s.x0 < cut - 1e-9).map(s => s.x1 <= cut ? s : { ...s, x1: cut, pts: [...s.pts.filter(p => p[0] < cut), [cut, radius(s.pts, cut)] as Pt] });
    for (const f of g.fins) { const over = segs.filter(s => !s.nose && s.x0 < f.x + f.root - 1e-6 && s.x1 > f.x + 1e-6); if (over.length > 1) { const one = { ...over[0]!, x1: over.at(-1)!.x1, pts: over.flatMap(s => s.pts) }; segs = segs.flatMap(s => s === over[0] ? [one] : over.includes(s) ? [] : [s]); } }
    if (motor) { const tail = g.segs.filter(s => s.x1 > cut + 1e-9), first = tail[0]!; segs.push({ ...first, nose: false, name: `${motor.name} section`, x0: cut, x1: g.long, pts: [[cut, radius(first.pts, cut)], ...tail.flatMap(s => s.pts.filter(p => p[0] > cut))] }); }
    // Cloth takes two and a half times the room of its fibres, as in the flight core. The weights stay those of the file.
    const cloth = g.chutes.reduce((a, c) => a + c.canopy.kg!, 0) / 1140 * 2.5 * 1.05, room = (s: Seg) => s.pts.reduce((a, p, i, all) => i ? a + (p[0] - all[i - 1]![0]) * round(Math.max(0, Math.min(p[1], all[i - 1]![1]) - Math.min(s.wall, p[1] * 0.95))) : 0, 0);
    const bay = gi || !g.chutes.length ? null : segs.slice(0, motor ? -1 : undefined).filter(s => !s.nose).sort((a, b) => Number(room(b) > cloth) - Number(room(a) > cloth) || (room(a) > cloth ? Math.abs((a.x0 + a.x1) / 2 - g.chutes[0]!.x) - Math.abs((b.x0 + b.x1) / 2 - g.chutes[0]!.x) : room(b) - room(a)))[0], tight = bay ? Math.min(1, room(bay) / cloth) : 1;
    if (g.chutes.length && !gi && !bay) said.add('There is no room between nose and motor, so the parachutes are left out.'); if (g.chutes.length && gi) said.add('Lower stages fall without their parachutes here.');
    const stack: string[] = [], surface: NonNullable<Build['stages'][number]['surface']> = [], set: NonNullable<Build['stages'][number]['set_weights']> = [];
    if (motor && real) for (const l of spreadOut((real.loaded_kg - real.propellant_kg) * mount!.count, Math.max(cut, g.long - real.length_m), g.long)) g.lumps.push(l);
    segs.forEach((s, i) => {
      const long = s.x1 - s.x0, isEngine = !!motor && i === segs.length - 1, most = Math.max(...s.pts.map(p => p[1])), pts = s.pts.map(([x, r], k): Pt => [Math.max(0, x - s.x0), s.nose && k < s.pts.length - 1 ? r : Math.max(r, 0.004)]); pts[0]![0] = 0; pts.at(-1)![0] = long;
      // A step in width belongs to the lower part, so that both faces fit exactly.
      const above = i || !gi ? end : engineTop; if (i || gi) { if (gi && !i && above !== null && Math.abs(above - pts[0]![1]) > 1e-9) loose = true; else if (above !== null && Math.abs(above - pts[0]![1]) > 1e-9) pts.unshift([0, above]); }
      if (above !== null) for (const p of pts) if (Math.abs(p[1] - above) < 1e-8) p[1] = above;
      const o = fewer(pts, 24); end = o.at(-1)![1]; if (isEngine) engineTop = o[0]![1];
      const k: Sketch = { id: id(), name: s.name.slice(0, 60), kind: s.nose ? 'nose' : isEngine ? 'engine' : s === bay ? 'recovery' : 'tube', outline_m: o, smooth: false, wall_m: Math.min(0.5, Math.max(0.0002, Math.min(s.wall || 0.001, most * 0.95))), material: s.material, finish: s.finish };
      if (s === bay) { k.chutes = g.chutes.map(c => ({ ...c.canopy, kg: c.canopy.kg! * tight })).filter(c => c.diameter_m >= 0.03).slice(0, 6); k.chute_m = Math.max(...g.chutes.map(c => c.canopy.diameter_m)); }
      if (isEngine) k.engine = { like: 'solid_n2501', exit_diameter_m: real!.diameter_m, count: mount!.count, motor: real! };
      if (gi && !i) k.separates = true;
      sketches.push(k); stack.push(k.id);
      const mine = g.lumps.filter(l => (i === 0 || l.x >= s.x0) && (i === segs.length - 1 || l.x < s.x1)), kg = mine.reduce((a, l) => a + l.kg, 0);
      set.push({ on: i, dry_kg: Math.max(0.001, kg), ...(kg > 0.001 && { balance_m: Math.min(long, Math.max(0, s.x1 - mine.reduce((a, l) => a + l.kg * l.x, 0) / kg)) }), ...(Math.abs(s.rough - 60e-6) > 1e-9 && { rough_m: s.rough }) });
    });
    for (const f of g.fins) {
      const on = segs.findIndex((s, i) => f.x + f.root / 2 < s.x1 || i === segs.length - 1), s = segs[on]!, n = f.node, long = s.x1 - s.x0, free = n.tag === 'freeformfinset' ? points(n) : [], tube = n.tag === 'tubefinset', fits = 2 * Math.max(...sketches.find(k => k.id === stack[on])!.outline_m.map(p => p[1]));
      if (s.nose || f.root > long + 1e-6) { said.add(`${f.name || 'A set of fins'} is longer than the part it stands on, and is left out.`); continue; }
      const cross = say(n, 'crosssection'), high = tube ? 2 * (given(n, 'radius') ?? fits / 2) : num(n, 'height'), count = Math.min(8, Math.max(1, num(n, 'fincount', 3)));
      const k: Sketch = { id: id(), name: (f.name || 'Fins').slice(0, 60), kind: 'fins', outline_m: [], smooth: false, wall_m: Math.max(0.0002, num(n, 'thickness')), material: material(n), finish: colour(n), fits_m: fits, fins: { count, root_chord_m: f.root, tip_chord_m: tube ? f.root : num(n, 'tipchord'), span_m: high || Math.max(0.003, ...free.map(p => p[1])), sweep_length_m: num(n, 'sweeplength'), cant_deg: num(n, 'cant'), edge: cross === 'airfoil' ? 'airfoil' : cross === 'rounded' ? 'rounded' : 'square', ...(tube && { tube: true }) } };
      if (n.tag === 'ellipticalfinset') k.fin_round = true;
      if (free.length) { const p = fewer(free.map(([x, y]): Pt => [x - free[0]![0], Math.max(0, y - free[0]![1])]), 24); p[0] = [0, 0]; p.at(-1)![1] = 0; k.fin_outline_m = p; }
      if (num(n, 'filletradius') > 0) said.add('The rounded joints at the foot of fins are left out.');
      sketches.push(k); surface.push({ part: k.id, on, offset_y_m: Math.min(long - f.root, Math.max(0, s.x1 - f.x - f.root)), dry_kg: Math.max(0.001, f.kg), ...(roughness[say(n, 'finish')] && Math.abs(roughness[say(n, 'finish')]! - 60e-6) > 1e-9 && { rough_m: roughness[say(n, 'finish')]! }) });
    }
    build.stages.push({ stack, surface, set_weights: set });
  });
  // ---- boosters and pods beside the lowest stage, each read as a small rocket ----
  groups.forEach((g, gi) => g.sets.forEach(({ x, node }) => {
    const name = say(node, 'name') || 'A set of side boosters', long = longOf(node), low = g.long - x - long, pod = node.tag === 'podset';
    if (gi < groups.length - 1 || side) { said.add(`${name} is left out. Boosters and pods can only stand beside the lowest stage here.`); return; }
    if ((build.sides?.length ?? 0) >= 4 || !long) { said.add(`${name} is left out.`); return; }
    const one: Node = { ...rocket, kids: [{ ...node, tag: 'subcomponents', kids: [{ ...node, tag: 'stage', kids: node.kids.filter(k => k.tag === 'name' || k.tag === 'subcomponents' || k.tag.startsWith('override')) }] }] };
    const got = readRocket({ ...doc, kids: [one] }, files, known, { setup, mark: `s${(build.sides?.length ?? 0).toString(36)}x` }), many = num(node, 'instancecount', 2), count = Math.min(8, Math.max(2, Math.round(many)));
    for (const s of got.said) if (s !== noNose && s !== noMotor) said.add(s);
    if (count !== many) said.add(`${name}: there must be 2 to 8 of them, so ${count} are used.`);
    if (low < -1e-6) said.add(`${name} reaches below the rocket in the file. Here it ends level with it.`);
    if (pod && got.build.stages[0]?.stack.some(p => got.own.find(o => o.id === p)?.kind === 'engine')) said.add(`${name}: pods with motors drop off here when they are empty.`);
    if (!pod && !['', 'burnout'].includes(say(chosen(node, 'separationconfiguration'), 'separationevent'))) said.add(`${name}: boosters always drop off here when they are empty.`);
    const how = kid(node, 'radiusoffset')?.at.method ?? 'surface', given = num(node, 'radiusoffset'), wideOf = (l: Sketch[]) => Math.max(0, ...l.filter(o => o.kind !== 'fins').flatMap(o => o.outline_m.map(p => p[1])));
    const beside = Math.max(0, ...g.segs.filter(s => s.x1 > x && s.x0 < x + long).flatMap(s => s.pts.map(p => p[1]))), gap = how === 'free' ? given - beside - wideOf(got.own) : how === 'surface' || how === 'relative' ? given : 0;
    if (gap < -1e-6) said.add(`${name} reaches into the rocket in the file. Here it stands against it.`);
    (build.sides ??= []).push({ ...got.build.stages[0]!, count, up_m: Math.max(0, low), turn_deg: num(node, 'angleoffset'), gap_m: Math.max(0, gap) }); sketches.push(...got.own); if (got.build.loose) build.loose = true;
  }));
  if (loose) { build.loose = true; said.add('Two stages do not have the same width, so precision fitting is off.'); }
  if (!groups[0]?.segs[0]?.nose) said.add(noNose);
  if (!mountsInAll) said.add(noMotor);
  const cond = kid(sim ?? sims[0], 'conditions'), branch = kid(sim ?? undefined, 'flightdata')?.kids.find(k => k.tag === 'databranch'), top = Number(kid(sim ?? undefined, 'flightdata')?.at.maxaltitude);
  if (cond) said.add('The launch site, wind and weather are not taken from the file.');
  return { name: say(rocket, 'name').slice(0, 60) || 'Opened design', build, own: sketches, said: [...said], elevation: cond ? Math.min(90, Math.max(45, 90 - Math.abs(num(cond, 'launchrodangle')))) : null, azimuth: cond ? ((num(cond, 'launchroddirection', 90) % 360) + 360) % 360 : null, height: top > 0 ? top : null,
    csv: branch ? [branch.at.types, ...branch.kids.filter(k => k.tag === 'datapoint').map(k => k.text)].join('\n') : null };
}

// ---- writing ----
const names: Record<string, string> = { aluminum_2219: 'Aluminum 2219', aluminum_6061_t6: 'Aluminum 6061', carbon_sandwich: 'Carbon panel', fiberglass_panel: 'Fiberglass', cardboard: 'Cardboard', balsa: 'Balsa', birch: 'Birch', basswood: 'Basswood', carbon_fibre: 'Carbon fiber' };
/** The named nose shape that comes closest to an outline, and by how much it misses, m. */
export function likeliest(p: Pt[]): { shape: string; k: number; off: number } {
  const long = p.at(-1)![0], foot = p.at(-1)![1], at = Array.from({ length: 40 }, (_, i) => long * (i + 0.5) / 40), want = at.map(x => radius(p, x)); let best = { shape: 'conical', k: 0, off: Infinity };
  const ks = (a: number, b: number) => Array.from({ length: 41 }, (_, i) => a + (b - a) * i / 40);
  for (const [shape, list] of [['conical', [0]], ['ogive', ks(0.025, 1)], ['ellipsoid', [0]], ['power', ks(0.2, 1)], ['parabolic', ks(0, 1)], ['haack', ks(0, 1 / 3)]] as [string, number[]][]) for (const k of list) { const off = Math.max(...at.map((x, i) => Math.abs(noseAt(shape, k, long, foot, x) - want[i]!))); if (off < best.off - 1e-7) best = { shape, k, off }; }
  return best;
}
const f = (x: number) => String(Number(x.toPrecision(10)));
export async function writeOrk(d: Design, layout: Layout, weights: Weights, name = d.name): Promise<{ blob: Blob; said: string[] }> {
  const said = new Set<string>(), set = 'superior-1', curves = new Map<string, string>();
  const el = (tag: string, v: unknown, at = '') => `<${tag}${at}>${typeof v === 'number' ? f(v) : xmlText(v)}</${tag}>`, stuff = (id: string) => el('material', names[id] ?? id.replace(/_/g, ' '), ` type="bulk" density="${f(weights.densities[id] ?? 1000)}"`), top = (x: number) => el('axialoffset', x, ' method="top"') + el('position', x, ' type="top"');
  /** The parts of one stage. The first straight tube of the lowest one carries the boosters. */
  const stackOf = (layout: Layout, si: number, st: BuildStage, items: Item[], sides: ((tubeTop: number) => string) | null): string => {
    let on = layout.parts.filter(p => p.stage < si && !p.surface).length - 1; const mine = layout.parts.filter(p => p.stage === si && !p.surface), engine = layout.engines.find(e => e.stage === si);
    const liquid = engine?.engine.type === 'liquid', fuel = mine.reduce((a, p) => a + (p.part.tanks ?? []).reduce((b, t) => b + t.volume_m3 * (weights.densities[t.material] ?? 1000), 0), 0) * (st.fill ?? 1);
    return mine.map((p, i) => {
      on++; const item = items[on]!, part = p.part, sk = ownShapes.get(part.model)?.sketch, line = part.outline_m ?? [[0, part.diameter_m / 2], [part.length_m, part.diameter_m / 2]] as Pt[], mat = sk?.material ?? part.made_of.find(m => m.what === 'shell' || m.what === 'skin')?.material ?? 'aluminum_6061_t6', wall = sk?.wall_m ?? 0.002, look = el('finish', 'normal') + stuff(mat);
      // Straight pieces, each a tube or a cone. A whole nose is one piece if a named shape comes close.
      const pieces: { x0: number; x1: number; xml: string; kind: string }[] = [], fit = !si && !i && line[0]![1] < 0.02 * part.diameter_m && line.every((q, j) => !j || q[1] >= line[j - 1]![1] - 1e-9) ? likeliest(line as Pt[]) : null;
      if (fit && fit.off < 0.03 * part.diameter_m) { pieces.push({ x0: 0, x1: part.length_m, kind: 'nosecone', xml: look + el('length', part.length_m) + el('thickness', wall) + el('shape', fit.shape) + el('shapeclipped', 'false') + el('shapeparameter', fit.k) + el('aftradius', line.at(-1)![1]) }); if (fit.off > 0.001) said.add(`${part.display}: the closest shape the file can hold differs by ${(fit.off * 1000).toFixed(1)} mm.`); }
      else for (let j = 1; j < line.length; j++) { const [a, b] = [line[j - 1]!, line[j]!]; if (b[0] - a[0] < 1e-6) continue; const tube = Math.abs(a[1] - b[1]) < 1e-9, last = pieces.at(-1), same = tube && last?.kind === 'bodytube' && Math.abs(a[1] - line[j - 2]![1]) < 1e-9; const x0 = same ? last.x0 : a[0]; if (same) pieces.pop();
        pieces.push({ x0, x1: b[0], kind: tube ? 'bodytube' : 'transition', xml: look + el('length', b[0] - x0) + el('thickness', Math.min(wall, Math.max(a[1], b[1]) * 0.9)) + (tube ? el('radius', a[1]) : el('shape', 'conical') + el('shapeclipped', 'false') + el('foreradius', a[1]) + el('aftradius', b[1])) }); }
      const main = pieces.reduce((a, b) => (b.kind === 'bodytube' ? 1 : 0) - (a.kind === 'bodytube' ? 1 : 0) || (b.x1 - b.x0) - (a.x1 - a.x0) > 0 ? (a.kind === 'bodytube' && b.kind !== 'bodytube' ? a : b) : a), inside = new Map<object, string>(), put = (x: number, xml: (from: number) => string) => { const h = pieces.find(q => x < q.x1) ?? pieces.at(-1)!; inside.set(h, (inside.get(h) ?? '') + xml(h.x0)); };
      let dry = item.dry_kg ?? weights.parts[part.id]?.[0] ?? 0; const balance = part.length_m - (item.balance_m ?? weights.parts[part.id]?.[1] ?? part.length_m / 2);
      const e = part.engine ? engines.get(sk?.engine?.like ?? part.engine) : undefined;
      if (e && engine) {
        const count = part.count ?? part.nozzles_m?.length ?? 1, motor = sk?.engine?.motor, usual = liquid ? 2 * Math.sqrt((e.exit_area_m2 ?? 1) / Math.PI) : caseOf(e.id)[0], area = sk?.engine ? (sk.engine.exit_diameter_m / usual) ** 2 : 1, long = motor?.length_m ?? (liquid ? part.length_m * 0.9 : Math.min(caseOf(e.id)[1] * Math.sqrt(area), part.length_m)), dia = motor?.diameter_m ?? (liquid ? part.diameter_m * 0.9 : Math.min(usual * Math.sqrt(area), part.diameter_m * 0.98)); let m: Motor;
        if (motor) { m = motor; dry -= (m.loaded_kg - m.propellant_kg) * count; }
        else {
          const kg = liquid ? fuel / count : (e.propellant_mass_kg ?? 1) * area ** 1.5, steady = Math.max(1, (e.thrust_vacuum_N ?? 0) - (si === layout.stages.length - 1 ? 101325 * (e.exit_area_m2 ?? 0) : 0)) * area, curve: Pt[] = e.thrust_curve_s_N ? e.thrust_curve_s_N.map(([t, n]): Pt => [t * Math.sqrt(area), n * area]) : (t => [[0, 0], [0.01, steady], [t, steady], [t + 0.01, 0]] as Pt[])(kg / Math.max(1e-12, (e.mass_flow_kg_s ?? 1) * area));
          m = { name: e.display.replace(/[^\w.-]+/g, '-').slice(0, 40), maker: 'Superior', diameter_m: dia, length_m: long, propellant_kg: kg, loaded_kg: kg * 1.0001, curve }; if (!e.thrust_curve_s_N) said.add('Engines with tanks fly there as motors with an even thrust, because that program has no such engines. The propellant sits in the motor, not in the tanks.');
        }
        const ring = Object.entries({ single: 1, double: 2, '3-ring': 3, '4-ring': 4, '5-ring': 5, '6-ring': 6, '6-star': 7, '9-grid': 9 }).find(x => x[1] === count)?.[0]; let motorNow = m; if (!ring) { motorNow = { ...m, name: `${m.name}-x${count}`, propellant_kg: m.propellant_kg * count, loaded_kg: m.loaded_kg * count, curve: m.curve.map(([t, n]) => [t, n * count]) }; said.add(`${count} engines side by side are written as one with their thrust together.`); }
        const digest = `superior${curves.size + 1}`; curves.set(digest, writeRse(motorNow));
        inside.set(main, (inside.get(main) ?? '') + `<innertube>${el('name', 'Motor mount')}${el('axialoffset', part.length_m - main.x1, ' method="bottom"')}${el('position', part.length_m - main.x1, ' type="bottom"')}${el('overridemass', 0)}${stuff('cardboard')}${el('length', long)}${el('radialposition', 0)}${el('radialdirection', 0)}${el('outerradius', dia / 2 + 0.0005)}${el('thickness', 0.0005)}${el('clusterconfiguration', ring ?? 'single')}${el('clusterscale', 1)}${el('clusterrotation', 0)}<motormount>${el('ignitionevent', 'automatic')}${el('ignitiondelay', 0)}${el('overhang', 0)}<motor configid="${set}">${el('type', 'single')}${el('manufacturer', motorNow.maker || 'Unknown')}${el('digest', digest)}${el('designation', motorNow.name)}${el('diameter', dia)}${el('length', long)}${el('delay', 'none')}</motor></motormount></innertube>`);
      }
      // The whole weight in one item with the right balance point. The walls count nothing.
      const half = Math.max(0.001, Math.min(balance, part.length_m - balance)); put(balance, from => `<masscomponent>${el('name', 'Weight')}${top(balance - half - from)}${el('packedlength', 2 * half)}${el('packedradius', part.diameter_m / 4)}${el('radialposition', 0)}${el('radialdirection', 0)}${el('mass', Math.max(0, dry))}${el('masscomponenttype', 'masscomponent')}</masscomponent>`);
      for (const [j, c] of (part.recovery ?? []).entries()) { if (c.wing_m) said.add('A gliding wing becomes a round parachute that falls straight.'); const how = c.deploy, at = how?.event === 'descent_below_agl' ? how.altitude_m : null; put(part.length_m * (j + 0.5) / part.recovery!.length, from => `<${c.strip_m ? 'streamer' : 'parachute'}>${el('name', c.id)}${top(part.length_m * j / part.recovery!.length - from)}${el('overridemass', 0)}${el('packedlength', part.length_m / part.recovery!.length * 0.8)}${el('packedradius', part.diameter_m * 0.35)}${el('radialposition', 0)}${el('radialdirection', 0)}${el('cd', c.wing_m ? 1.5 : c.cd * (c.count ?? 1))}<material type="surface" density="0.067">Ripstop nylon</material>${el('deployevent', at === null ? 'apogee' : 'altitude')}${el('deployaltitude', at ?? 200)}${el('deploydelay', 0)}${c.strip_m ? `${el('striplength', c.strip_m[0])}${el('stripwidth', c.strip_m[1])}</streamer>` : `${el('diameter', c.diameter_m)}${el('linecount', 6)}${el('linelength', c.diameter_m)}<linematerial type="line" density="0.0018">Elastic cord</linematerial></parachute>`}`); }
      for (const s of item.surface) {
        const fp = layout.parts.find(q => q.surface && q.part.id === s.part)!.part, fin = fp.fins!, own = ownShapes.get(fp.model)?.sketch, x = part.length_m - s.offset_y_m - fp.length_m, free = own?.fin_outline_m?.length ? own.fin_outline_m : null, tag = fin.tube ? 'tubefinset' : free ? 'freeformfinset' : own?.fin_round ? 'ellipticalfinset' : 'trapezoidfinset';
        put(x + fp.length_m / 2, from => `<${tag}>${el('name', fp.display)}${el('overridemass', s.dry_kg ?? weights.parts[fp.id]?.[0] ?? 0)}${fin.tube ? el('instancecount', fin.count) : ''}${el('fincount', fin.count)}${el('rotation', 45)}${top(x - from)}${el('finish', 'normal')}${stuff(own?.material ?? fp.made_of[0]?.material ?? 'aluminum_6061_t6')}${el('thickness', fin.thickness_m ?? own?.wall_m ?? 0.003)}${fin.tube ? el('radius', fin.span_m / 2) + el('length', fp.length_m) : el('crosssection', fin.edge === 'airfoil' ? 'airfoil' : fin.edge === 'square' ? 'square' : 'rounded') + el('cant', fin.cant_deg ?? 0) + (free ? `<finpoints>${free.map(([a, b]) => `<point x="${f(a)}" y="${f(b)}"/>`).join('')}</finpoints>` : el('rootchord', fp.length_m) + (own?.fin_round ? '' : el('tipchord', fin.tip_chord_m) + el('sweeplength', fin.sweep_length_m ?? 0)) + el('height', own?.fin_round ? own.fins!.span_m : fin.span_m))}</${tag}>`);
      }
      const tube = pieces.find(q => q.kind === 'bodytube'); if (sides && tube) { inside.set(tube, (inside.get(tube) ?? '') + sides(layout.length_m - part.length_m - p.base_m + tube.x0)); sides = null; }
      return pieces.map((q, j) => `<${q.kind}>${el('name', pieces.length > 1 ? `${part.display}, ${j + 1}` : part.display)}${el('overridemass', 0)}${q.xml}${inside.has(q) ? `<subcomponents>${inside.get(q)}</subcomponents>` : ''}</${q.kind}>`).join('');
    }).join('') + (sides ? (said.add('The side boosters are left out, because the lowest stage has no straight tube to carry them.'), '') : '');
  };
  const beside = (tubeTop: number) => layout.sides.map(({ layout: l }, k) => {
    const s = d.build.sides![k]!, x = layout.length_m - (s.up_m ?? 0) - l.length_m - tubeTop, tag = l.engines.length ? 'parallelstage' : 'podset';
    return `<${tag}>${el('name', l.engines.length ? 'Side boosters' : 'Pods')}${el('instancecount', s.count)}${el('radiusoffset', s.gap_m ?? 0, ' method="surface"')}${el('angleoffset', s.turn_deg ?? 0, ' method="fixed"')}${top(x)}${l.engines.length ? el('separationevent', 'burnout') + el('separationdelay', 0) : ''}<subcomponents>${stackOf(l, 0, s, sideItems(s), null)}</subcomponents></${tag}>`;
  }).join('');
  const stages = layout.stages.map((_, si) => `<stage>${el('name', `Stage ${si + 1}`)}${si ? el('separationevent', 'burnout') + el('separationdelay', 0) : ''}<subcomponents>${stackOf(layout, si, d.build.stages[si]!, toItems(d.build), si === layout.stages.length - 1 && layout.sides.length ? beside : null)}</subcomponents></stage>`);
  const xml = `<?xml version='1.0' encoding='utf-8'?>\n<openrocket version="1.11" creator="Superior"><rocket>${el('name', name)}<motorconfiguration configid="${set}" default="true">${layout.stages.map((_, i) => `<stage number="${i}" active="true"/>`).join('')}</motorconfiguration>${el('referencetype', 'maximum')}<subcomponents>${stages.join('')}</subcomponents></rocket><simulations></simulations></openrocket>\n`;
  return { blob: await zip([['rocket.ork', xml], ...[...curves].map(([k, v]): [string, string] => [`thrustcurves/${k}.rse`, v])]), said: [...said] };
}
