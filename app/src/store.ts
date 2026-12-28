// The player's design, its undo history, and what follows from it.
import { renamed } from './renamed.ts';
import type { Core } from './core.ts';
import type { BuildStage, Design, Facts, Made, Path, Sketch } from './contract.ts';
import { cleanProgram } from './rules.ts';
import { cleanAir, cleanWeather } from './tables.ts';
import { allItems, cleanSet, engines, inWords, keepOwn, layOut, parts, presets, sideItems, sites, toBuild, toItems, toSide, type Item } from './kit.ts';

const KEY = 'superior.design.v1';
const copy = <T>(v: T): T => structuredClone(v);

export function fromPreset(id: string): Design {
  const p = presets.find(x => x.id === id) ?? presets.find(x => x.id === 'meridian')!;
  const f = p.flight;
  return {
    name: p.name, from: p.id, build: copy({ stages: p.stages }), site: f?.site ?? 'wadi_rum', wind: 'light', gusts: 'none', gust_seed: 1, weather: null,
    goal: f ? (f.aim === 'orbit' ? { aim: 'orbit', height_m: f.height_m } : { aim: 'height', height_m: f.height_m, stop_speed_m_s: f.stop_speed_m_s ?? null })
      : { aim: 'height', height_m: 100_000 },
    azimuth_deg: f?.azimuth_deg ?? 90, limit_g: f?.limit_g ?? null, path: null, rail_elevation_deg: 86, densities: {}, own: [],
  };
}
/** Nothing on the pad yet. */
export const emptyDesign = (): Design => ({ ...fromPreset('first_flight'), name: 'New rocket', from: 'empty', build: { stages: [] }, goal: { aim: 'height', height_m: 100_000 }, limit_g: null });
/** Bring in a design without losing the parts the player has made. */
export const withOwn = (d: Design, own: Sketch[]): Design => ({ ...d, own: [...d.own, ...own.filter(o => !d.own.some(x => x.id === o.id))] });
/** To send to someone: only the own parts that are in it. */
export function forSharing({ shelf: _, ...d }: Design): Design {
  const used = new Set(allItems(d.build).flatMap(i => [i.part, ...i.surface.map(s => s.part)]));
  return { ...d, own: d.own.filter(o => used.has(o.id)) };
}
const isLine = (l: unknown) => Array.isArray(l) && l.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
/** Only the outer form is looked at here. The flight core judges the rest. */
const isSketch = (o: Sketch) => !!o && /^own_[a-z0-9]{1,30}$/.test(o.id) && typeof o.name === 'string' && ['nose', 'tube', 'tank', 'engine', 'recovery', 'fins', 'wings', 'legs', 'brakes', 'capsule', 'escape', 'avionics', 'payload', 'rcs'].includes(o.kind)
  && isLine(o.outline_m)
  && (o.kind !== 'brakes' || !!o.brakes && [o.brakes.count, o.brakes.wide_m, o.brakes.tall_m, o.fits_m].every(Number.isFinite))
  && (o.kind !== 'legs' || !!o.legs && [o.legs.count, o.legs.reach_m, o.legs.drop_m, o.legs.brace_m, o.legs.tube_m, o.legs.pad_m, o.legs.stroke_m, o.fits_m].every(Number.isFinite))
  && (!o.chutes || Array.isArray(o.chutes) && o.chutes.length > 0 && o.chutes.length <= 6 && o.chutes.every(c => c && Number.isFinite(c.diameter_m) && Number.isFinite(c.cd) && (!c.strip_m || c.strip_m.length === 2 && c.strip_m.every(Number.isFinite)) && (!c.wing_m || c.wing_m.length === 2 && c.wing_m.every(Number.isFinite)) && (!c.rotor_m || c.rotor_m.length === 3 && c.rotor_m.every(Number.isFinite))))
  && (!o.engine?.motor || typeof o.engine.motor.name === 'string' && Array.isArray(o.engine.motor.curve) && o.engine.motor.curve.length > 1 && isLine(o.engine.motor.curve));

/** Saved or pasted designs may be old or damaged. Null if this is not one. */
export function readDesign(raw: unknown): Design | null {
  try {
    const d = JSON.parse(renamed(typeof raw === 'string' ? raw : JSON.stringify(raw))) as Partial<Design> & { stages?: Design['build']['stages'] };
    const stages = d.build?.stages ?? d.stages;
    if (!Array.isArray(stages) || (!stages.length && !Array.isArray(d.own))) return null;
    const own = (Array.isArray(d.own) ? d.own : []).filter(isSketch).slice(0, 200), known = (id: string) => parts.has(id) && !id.startsWith('own_') || own.some(o => o.id === id);
    const sides = (Array.isArray(d.build?.sides) ? d.build.sides : []).filter(s => s?.stack?.length).slice(0, 4);
    const ok = [...stages, ...sides].every((s: BuildStage) => Array.isArray(s.stack) && s.stack.length > 0 && s.stack.every(known) && (s.surface ?? []).every(f => known(f.part) && Number.isFinite(f.offset_y_m) && f.on >= 0 && f.on < s.stack.length));
    if (!ok) return null;
    for (const s of sides) { s.count = Number.isInteger(s.count) ? s.count : 2; for (const k of ['up_m', 'turn_deg', 'gap_m'] as const) if (!Number.isFinite(s[k])) delete s[k]; }
    for (const s of [...stages, ...sides] as BuildStage[]) {
      if (s.set_weights) s.set_weights = Array.isArray(s.set_weights) ? s.set_weights.filter(w => Number.isInteger(w?.on) && w.on >= 0 && w.on < s.stack.length).map(w => ({ on: w.on, ...cleanSet(w) })).filter(w => Object.keys(w).length > 1) : [];
      if (s.set_stage) s.set_stage = cleanSet(s.set_stage);
      s.surface = (s.surface ?? []).map(f => ({ part: f.part, on: f.on, offset_y_m: f.offset_y_m, ...cleanSet(f) }));
    }
    const air = cleanAir(d.build?.air), base = fromPreset(typeof d.from === 'string' ? d.from : 'meridian');
    const out = { ...base, ...d, name: String(d.name ?? base.name).slice(0, 60), build: { stages, ...(sides.length && { sides }), ...(d.build?.loose === true && { loose: true }), ...(air && { air }) }, own } as Design & { stages?: unknown };
    delete out.stages; if (typeof out.shelf !== 'string') delete out.shelf;
    if (!sites.some(s => s.id === out.site)) out.site = base.site;
    if (!['calm', 'light', 'jet_stream'].includes(out.wind)) out.wind = base.wind;
    if (!['none', 'light', 'moderate', 'severe'].includes(out.gusts)) out.gusts = 'none';
    out.weather = cleanWeather(out.weather);
    const program = cleanProgram(out.program); if (program) out.program = program; else delete out.program;
    if (!Number.isInteger(out.gust_seed) || out.gust_seed < 0 || out.gust_seed > 1e9) out.gust_seed = 1;
    if (!['orbit', 'height'].includes(out.goal?.aim) || !Number.isFinite(out.goal.height_m)) out.goal = base.goal;
    for (const k of ['azimuth_deg', 'rail_elevation_deg'] as const) if (!Number.isFinite(out[k])) out[k] = base[k];
    if (out.limit_g !== null && !Number.isFinite(out.limit_g)) out.limit_g = base.limit_g;
    const pts = out.path?.points;
    if (!Array.isArray(pts) || pts.length < 2 || pts.length > 200 || !pts.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) out.path = null;
    out.densities = Object.fromEntries(Object.entries(out.densities ?? {}).filter(([, x]) => Number.isFinite(x) && x > 0));
    return out;
  } catch { return null; }
}

export class Store {
  design: Design;
  facts!: Facts;
  private past: { label: string; before: Design; merge?: string }[] = [];
  private future: { label: string; after: Design }[] = [];
  private hearers = new Set<() => void>();
  private turn = 0;
  private sent: Record<string, number> = {}; private sentOwn = '[]';
  private readonly core: Core;

  constructor(core: Core, design: Design) { this.core = core; this.design = design; }

  get items(): Item[] { return toItems(this.design.build); }
  get site() { return sites.find(s => s.id === this.design.site)!; }
  get undoLabel() { return this.past.at(-1)?.label ?? null; }
  get redoLabel() { return this.future.at(-1)?.label ?? null; }

  /** Runs now and after every change. */
  on(fn: () => void) { this.hearers.add(fn); fn(); }
  private tell() { for (const f of this.hearers) f(); }

  /** Steps with the same `merge` key join into one undo. */
  edit(label: string, change: (d: Design) => void, merge?: string): Promise<void> {
    const last = this.past.at(-1);
    if (!(merge && last?.merge === merge)) this.past.push({ label, before: copy(this.design), merge });
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    const d = copy(this.design);
    change(d);
    this.design = d;
    return this.refresh();
  }
  /** Change the stack of parts. The old path no longer fits the rocket, so it goes. */
  restack(label: string, change: (items: Item[]) => void, merge?: string) {
    return this.edit(label, d => { const it = toItems(d.build); change(it); d.build = { ...d.build, ...toBuild(it) }; d.path = null; }, merge);
  }
  /** Keep a part the player made. Where it is already in the rocket, the rocket changes with it. */
  async keep(sketch: Sketch) {
    const merge = `own-${sketch.id}-${Date.now()}`;
    await this.edit(`making ${sketch.name}`, d => { const i = d.own.findIndex(o => o.id === sketch.id); if (i < 0) d.own.unshift(sketch); else d.own[i] = sketch; }, merge);
    if (this.uses(sketch.id)) await this.restack(`making ${sketch.name}`, () => {}, merge);
  }
  uses(id: string) { return allItems(this.design.build).some(i => i.part === id || i.surface.some(s => s.part === id)); }
  setPath(label: string, path: Path, merge?: string) { return this.edit(label, d => { d.path = path; }, merge); }
  async undo() {
    const s = this.past.pop(); if (!s) return;
    this.future.push({ label: s.label, after: this.design }); this.design = s.before; await this.refresh();
  }
  async redo() {
    const s = this.future.pop(); if (!s) return;
    this.past.push({ label: s.label, before: this.design }); this.design = s.after; await this.refresh();
  }

  /** Volumes and weights are added up here, once per change to the rocket. */
  async refresh(): Promise<void> {
    const turn = ++this.turn, d = this.design;
    for (const m of new Set([...Object.keys(this.sent), ...Object.keys(d.densities)])) {
      const want = d.densities[m];
      if (want === this.sent[m]) continue;
      // Noted before waiting: a quick undo must see what is already on its way to the core.
      if (want === undefined) delete this.sent[m]; else this.sent[m] = want;
      await this.core.setDensity(m, want ?? null).catch(() => {});
      if (turn !== this.turn) return;
    }
    const own = JSON.stringify(d.own);
    if (own !== this.sentOwn) {
      this.sentOwn = own;
      const made = await this.core.ownParts(d.own), good = d.own.flatMap((sketch, i) => 'part' in made[i]! ? [{ sketch, made: made[i] as Made }] : []);
      keepOwn(good);
      if (turn !== this.turn) return;
      // A damaged design may hold parts that cannot be. They are left out.
      if (good.length < d.own.length) {
        d.own = good.map(g => g.sketch); this.sentOwn = JSON.stringify(d.own);
        const left = (l: Item[]) => l.filter(i => parts.has(i.part)).map(i => ({ ...i, surface: i.surface.filter(s => parts.has(s.part)) }));
        d.build = { ...d.build, ...toBuild(left(toItems(d.build))), ...(d.build.sides && { sides: d.build.sides.map(s => toSide(s, left(sideItems(s)))) }) };
      }
    }
    const [weights, result] = await Promise.all([this.core.weights(),
      this.core.report(d.build).then(r => ({ r, problems: [] as string[] }), (e: Error) => ({ r: null, problems: e.message.split('; ').map(x => inWords(x, d.build.stages.length)) }))]);
    if (turn !== this.turn) return;
    const layout = layOut(d.build);
    const first = layout.engines.at(-1)?.engine;
    const problems = result.problems;
    const from = d.program?.start?.at;
    if (result.r && from !== 'earth_orbit' && from !== 'moon_orbit' && (result.r.firing_order[0]?.twr ?? 0) <= 1) problems.push('Too heavy to lift off. It needs a stronger engine or less weight.');
    this.facts = { layout, weights, report: result.r, problems, steers: !!first && (engines.get(first.id)?.gimbal_deg ?? 0) > 0 };
    try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private windows may refuse */ }
    this.tell();
  }

  static saved(): Design | null {
    try { return readDesign(localStorage.getItem(KEY)); } catch { return null; }
  }
}
