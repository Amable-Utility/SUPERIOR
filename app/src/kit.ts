// The parts, the ready-made rockets and the launch sites, and how parts stack.
import cat from '@assets/parts/catalogue.json';
import eng from '@assets/propulsion/engines.json';
import sit from '@assets/environment/sites.json';
import type { Build, Engine, EngineMount, Goal, Layout, Made, Part, PlacedPart, SetValues, Site, Sketch } from './contract.ts';

export const partList = (cat as { parts: Part[] }).parts;
export const parts = new Map(partList.map(p => [p.id, p]));
export const engines = new Map((eng as { engines: Engine[] }).engines.map(e => [e.id, e]));

/** Width and length of motors that the file of engines does not give. The same as in the flight core. */
const cases: Record<string, [number, number]> = { srb: [3.71, 40.23], hybrid_5kn: [0.14, 1.3], electric_hall_1350w: [0.1, 0.1], nstar: [0.3, 0.1] };
/** Width and length of a motor's case. */
export const caseOf = (id: string): [number, number] => { const e = engines.get(id); return [e?.diameter_m ?? cases[id]?.[0] ?? 1, e?.length_m ?? cases[id]?.[1] ?? 0]; };

/** The player's own parts by the path of their model, which changes with their shape. */
export const ownShapes = new Map<string, { sketch: Sketch; part: Part }>();
export const isOwn = (p: Part) => p.id.startsWith('own_');
/** Put the player's own parts next to those of the game, in place of the ones from before. */
export function keepOwn(all: { sketch: Sketch; made: Made }[]) {
  for (const p of partList.filter(isOwn)) { partList.splice(partList.indexOf(p), 1); parts.delete(p.id); engines.delete(p.id); }
  for (const { sketch, made } of [...all].reverse()) {
    const part = finished(sketch, made); parts.set(part.id, part); partList.unshift(part);
    const like = engines.get(sketch.engine?.like ?? ''), m = sketch.engine?.motor;
    if (part.engine && like) engines.set(part.id, { ...like, id: part.id, display: part.display, exit_area_m2: part.mouth_m ? Math.PI / 4 * part.mouth_m ** 2 : (like.exit_area_m2 ?? 0) * made.scale, thrust_vacuum_N: (like.thrust_vacuum_N ?? 0) * made.scale, ...(m && { diameter_m: m.diameter_m, length_m: m.length_m, propellant_mass_kg: m.propellant_kg, thrust_curve_s_N: m.curve, burn_time_s: m.curve.at(-1)![0] }) });
  }
}
function finished(sketch: Sketch, made: Made): Part {
  let mark = 0; for (const c of JSON.stringify(sketch)) mark = (mark * 31 + c.charCodeAt(0)) >>> 0;
  const path = `own/${sketch.id}/${mark.toString(36)}`, part: Part = { ...made.part, model: path };
  if (['tank', 'recovery', 'capsule', 'avionics', 'payload', 'rcs'].includes(sketch.kind)) { part.interior = `${path}/inside`; ownShapes.set(part.interior, { sketch, part }); }
  ownShapes.set(path, { sketch, part });
  return part;
}

export const sites = (sit as { sites: Site[] }).sites;

export interface Preset {
  id: string; name: string; description: string; stages: Build['stages'];
  flight?: { site: string; aim: Goal['aim']; height_m: number; stop_speed_m_s?: number; azimuth_deg: number; limit_g: number | null };
}
const order = ['saturn_v', 'mercury_redstone', 'gemini_booster', 'space_shot', 'two_step', 'hybrid_hauler', 'first_flight'];
export const presets = Object.values(import.meta.glob<Preset>('@assets/builds/*.json', { eager: true, import: 'default' }))
  .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

const files = {
  ...import.meta.glob<string>(['@assets/models/parts/*.glb', '@assets/models/interior/*.glb', '@assets/models/recovery/*.glb',
    '@assets/models/scenery/{hangar,launch_pad,ground_station,windsock,tree,shrub,rock}.glb'], { eager: true, query: '?url', import: 'default' }),
  ...import.meta.glob<string>(['@assets/nasa/*.glb', '!**/{crawler,dsn_dish,external_tank,lunar_module}.glb'], { eager: true, query: '?url', import: 'default' }),
  ...import.meta.glob<string>('@assets/sky/*.{jpg,json}', { eager: true, query: '?url', import: 'default' }),
};
const urls = new Map(Object.entries(files).map(([k, v]) => [k.slice(k.lastIndexOf('assets/') + 7), v]));
/** Address of a file under `assets/`. */
export function assetUrl(path: string): string {
  const u = urls.get(path);
  if (!u) throw new Error(`missing file: ${path}`);
  return u;
}

// ---- a build as one list, nose to tail ----

/** The set values are what the player typed in. `stage` is kept on the first part of a stage. */
export interface Item extends SetValues { part: string; surface: ({ part: string; offset_y_m: number } & SetValues)[]; stage?: { fill?: number; set?: SetValues } }
export const setKeys = ['dry_kg', 'balance_m', 'cd', 'rough_m'] as const;
/** Only the values that are set. */
export const setOf = (x: SetValues | undefined): SetValues => Object.fromEntries(setKeys.filter(k => x?.[k] !== undefined).map(k => [k, x![k]]));

export const toItems = (b: Build): Item[] => b.stages.flatMap(s => s.stack.map((part, i) => {
  const set = setOf(s.set_stage), own = !i && (s.fill !== undefined || Object.keys(set).length);
  return { part, ...setOf(s.set_weights?.find(w => w.on === i)), ...(own && { stage: { ...(s.fill !== undefined && { fill: s.fill }), set } }), surface: (s.surface ?? []).filter(x => x.on === i).map(({ on: _, ...x }) => x) };
}));

/** A new stage begins at every part that separates. */
export function toBuild(items: Item[]): Build {
  const stages: Build['stages'] = [];
  for (const it of items) {
    if (!stages.length || parts.get(it.part)?.separates) stages.push({ stack: [], surface: [], ...(it.stage?.fill !== undefined && { fill: it.stage.fill }), ...(it.stage?.set && Object.keys(it.stage.set).length && { set_stage: it.stage.set }) });
    const s = stages[stages.length - 1]!;
    for (const x of it.surface) s.surface!.push({ ...x, on: s.stack.length });
    const set = setOf(it); if (Object.keys(set).length) (s.set_weights ??= []).push({ on: s.stack.length, ...set });
    s.stack.push(it.part);
  }
  return { stages };
}

const face = (p: Part | undefined, id: 'top' | 'bottom') => p?.attach_nodes.find(n => n.id === id)?.size_m;

/** Whether `lower` may hang under `upper`. Mirrors the core, which has the last word. */
export function joins(upper: Part, lower: Part, loose = false): boolean {
  // Only a part that separates can hang under an engine.
  const a = face(upper, 'bottom') ?? (upper.category === 'engine' && lower.separates ? face(upper, 'top') : undefined), b = face(lower, 'top');
  return a !== undefined && b !== undefined && (loose || a === b);
}

/** Lightest and heaviest a player may make a part, kg. The core checks it too. */
export const weightLimits = [0.001, 10_000_000] as const;
export const goodWeight = (kg: unknown): kg is number => typeof kg === 'number' && kg >= weightLimits[0] && kg <= weightLimits[1];
/** The set values that can be used, from a saved design. */
export function cleanSet(x: SetValues | undefined): SetValues {
  const out = setOf(x);
  if (!goodWeight(out.dry_kg)) delete out.dry_kg;
  for (const k of ['balance_m', 'cd', 'rough_m'] as const) if (!(Number.isFinite(out[k]) && out[k]! >= 0)) delete out[k];
  return out;
}

/** How high the bumps on a surface are, m, from table 4-1 in Barrowman 1967, but for ordinary paint. The first one is what we count with unless told otherwise. */
export const finishes: [number, string][] = [[60e-6, 'Ordinary paint'], [0.5e-6, 'Polished'], [2e-6, 'Smooth sheet metal'], [5e-6, 'Best spray paint'], [20e-6, 'Factory paint'], [50e-6, 'Bare steel plate'], [150e-6, 'Dipped in zinc'], [200e-6, 'Bad paint job'], [500e-6, 'Raw wood']];

export const isSurface = (p: Part) => p.category === 'fins' || p.category === 'wings';

const isFront = (p: Part) => ['nose', 'escape', 'capsule'].includes(p.category);

/** Whether a part can go in at this place in the list, or, for fins, onto the item there. */
export function fitsAt(p: Part, items: Item[], at: number, loose = false): boolean {
  if (isSurface(p)) {
    const host = parts.get(items[at]?.part ?? '');
    return !!host && (loose || (p.fits ?? p.diameter_m) === host.diameter_m) && p.length_m <= host.length_m;
  }
  const up = parts.get(items[at - 1]?.part ?? ''), down = parts.get(items[at]?.part ?? '');
  // A rocket that already has its front keeps it. Until then it can grow upwards too.
  if (!up && !isFront(p) && (!down || isFront(down))) return false;
  return (!up || joins(up, p, loose)) && (!down || joins(p, down, loose));
}

/** Best place for a part: as near as possible to `near`, or -1. */
export function placeFor(p: Part, items: Item[], near: number, loose = false): number {
  const n = isSurface(p) ? items.length : items.length + 1;
  return [...Array(n).keys()].filter(i => fitsAt(p, items, i, loose)).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || b - a)[0] ?? -1;
}

/** Where everything sits, measured up from the tail. */
export function layOut(build: Build): Layout {
  const known = build.stages.map(s => ({ ...s, stack: s.stack.map(id => parts.get(id)!) }));
  const length_m = known.reduce((a, s) => a + s.stack.reduce((b, p) => b + p.length_m, 0), 0);
  const out: PlacedPart[] = [], mounts: EngineMount[] = [], stages: Layout['stages'] = [];
  let y = length_m, diameter_m = 0;
  known.forEach((s, stage) => {
    const top_m = y, bases: number[] = [];
    s.stack.forEach((part, index) => {
      y -= part.length_m;
      if (Math.abs(y) < 1e-9) y = 0;
      bases.push(y);
      diameter_m = Math.max(diameter_m, part.diameter_m);
      out.push({ part, stage, index, surface: false, base_m: y });
      const engine = part.engine ? engines.get(part.engine) : undefined;
      if (engine) {
        const mouth = y - (part.overhang_m ?? 0);
        mounts.push({
          stage, engine, part, mouths: (part.nozzles_m ?? [[0, 0]]).map(([x, z]) => ({ x, y: mouth, z })),
          mouth_radius_m: Math.min(part.diameter_m / 2, Math.sqrt((engine.exit_area_m2 ?? 0) / Math.PI) || part.diameter_m * 0.35),
        });
      }
    });
    (s.surface ?? []).forEach((f, index) => {
      const part = parts.get(f.part);
      if (part) out.push({ part, stage, index, surface: true, base_m: (bases[f.on] ?? y) + f.offset_y_m, out_m: ((s.stack[f.on]?.diameter_m ?? part.diameter_m) - (part.fits ?? part.diameter_m)) / 2 });
    });
    stages.push({ bottom_m: y, top_m });
  });
  return { parts: out, length_m, diameter_m, stages, engines: mounts };
}

/** The core names parts by id. People know them by name. */
/** The core counts stages from the nose, the player from the ground. */
export const inWords = (problem: string, stages: number) => {
  const s = problem.replace(/\bstage (\d+)/g, (_, n) => `stage ${stages + 1 - Number(n)}`).replace(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g, id => parts.get(id)?.display ?? id);
  return s[0]!.toUpperCase() + s.slice(1);
};
