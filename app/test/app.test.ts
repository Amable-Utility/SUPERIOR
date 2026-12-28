// Checks the parts of the app that need no screen, against the real flight core.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
let vite: ViteDevServer, kit: typeof import('../src/kit.ts'), shop: typeof import('../src/store.ts'), path: typeof import('../src/screens/path.ts'), flight: typeof import('../src/flight.ts'), core: import('../src/core.ts').Core;

before(async () => {
  vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  kit = await vite.ssrLoadModule('/src/kit.ts') as typeof kit;
  shop = await vite.ssrLoadModule('/src/store.ts') as typeof shop;
  path = await vite.ssrLoadModule('/src/screens/path.ts') as typeof path;
  flight = await vite.ssrLoadModule('/src/flight.ts') as typeof flight;
  const { startEngine } = await vite.ssrLoadModule('/src/engine.ts') as typeof import('../src/engine.ts');
  const { Core } = await vite.ssrLoadModule('/src/core.ts') as typeof import('../src/core.ts');
  const file = process.env.CORE_WASM ?? fileURLToPath(new URL('../../target/wasm32-unknown-unknown/release/superior_bridge.wasm', import.meta.url));
  const ask = await startEngine(new Uint8Array(await readFile(file)).buffer);
  core = new Core(async (q: string) => ask(q));
});
after(() => vite.close());

test('every ready-made rocket is accepted, weighed and can lift off', async () => {
  for (const p of kit.presets) {
    const s = new shop.Store(core, shop.fromPreset(p.id));
    await s.refresh();
    assert.deepEqual(s.facts.problems, [], p.id);
    assert.ok(s.facts.report!.firing_order[0]!.twr > 1, p.id);
  }
});

test('a rocket taken apart into a list and put together again is the same rocket', () => {
  for (const p of kit.presets) {
    const b = shop.fromPreset(p.id).build, again = kit.toBuild(kit.toItems(b));
    assert.deepEqual(again.stages.map(s => s.stack), b.stages.map(s => s.stack), p.id);
  }
});

test('every ready-made rocket flies its own path', async () => {
  for (const p of kit.presets) {
    const s = new shop.Store(core, shop.fromPreset(p.id)); await s.refresh();
    const app = { core, store: s } as unknown as import('../src/main.ts').App;
    if (s.facts.steers) {
      const q = flight.request(app), d = s.design;
      await s.setPath('test', (await core.estimate({ build: q.build, site: q.site, limit_g: d.limit_g, azimuth_deg: d.azimuth_deg, goal: d.goal })).path);
    }
    const f = await flight.flyTest(app, () => true);
    assert.ok(f?.lifted, p.id);
    if (s.design.goal.aim === 'orbit') { assert.ok(f.orbit, p.id); assert.ok(Math.abs(f.orbit.low_m - s.design.goal.height_m) < 15_000, `${p.id} ${JSON.stringify(f.orbit)}`); }
    else assert.ok(f.landed, p.id);
  }
});

test('a changed density changes the weight, and undo brings it back', async () => {
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const kg = () => s.facts.report!.volume!.total_kg, was = kg(), [id] = Object.keys(s.facts.report!.volume!.materials);
  await s.edit('test', d => { d.densities[id!] = 20_000; });
  assert.ok(kg() > was + 1);
  await s.undo(); assert.ok(Math.abs(kg() - was) < 1e-6);
  await s.redo(); assert.ok(kg() > was + 1);
  await s.undo();
});

test('an undo right after a change does not leave the core behind', async () => {
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const was = s.facts.report!.volume!.total_kg, ids = Object.keys(s.facts.report!.volume!.materials);
  const edit = s.edit('test', d => { for (const id of ids) d.densities[id] = 20_000; });
  await Promise.all([edit, s.undo()]);
  await s.refresh();
  assert.ok(Math.abs(s.facts.report!.volume!.total_kg - was) < 1e-6);
});

test('a weight typed in for one part stays with it', async () => {
  const s = new shop.Store(core, shop.fromPreset('meridian')); await s.refresh();
  const kg = () => s.facts.report!.volume!.dry_kg, was = kg(), at = s.items.findIndex(i => i.surface.length), it = s.items[at]!;
  const own = (id: string) => s.facts.weights.parts[id]![0];
  await s.restack('test', x => { x[at]!.dry_kg = own(it.part) + 1000; x[at]!.surface[0]!.dry_kg = own(it.surface[0]!.part) + 10; });
  assert.ok(Math.abs(kg() - was - 1010) < 1e-6);
  // Kept when saved and opened again, and when a part above it goes.
  assert.deepEqual(shop.readDesign(JSON.stringify(s.design))!.build, s.design.build);
  await s.restack('test', x => { x.splice(0, 1); });
  assert.equal(s.items[at - 1]!.dry_kg, own(it.part) + 1000);
  await s.undo(); await s.undo(); assert.ok(Math.abs(kg() - was) < 1e-6);
  const bad = structuredClone(s.design); bad.build.stages[0]!.set_weights = [{ on: 0, dry_kg: -5 }, { on: 99, dry_kg: 5 }];
  assert.deepEqual(shop.readDesign(bad)!.build.stages[0]!.set_weights, []);
});

test('damaged designs are refused or repaired', () => {
  for (const bad of ['', 'x', '{}', '[]', 'null', '{"build":{"stages":[]}}', '{"build":{"stages":[{"stack":["nonsense"]}]}}']) assert.equal(shop.readDesign(bad), null, bad);
  const d = { ...shop.fromPreset('meridian'), site: 'moon', wind: 3, path: { points: 'x' }, densities: { steel: 'heavy' }, goal: null };
  const r = shop.readDesign(JSON.stringify(d))!;
  assert.equal(r.site, 'kauai'); assert.equal(r.wind, 'light'); assert.equal(r.path, null); assert.deepEqual(r.densities, {}); assert.equal(r.goal.aim, 'orbit');
});

test('designs saved before the parts were renamed still open, and names given by a player stay', async () => {
  // Marks of old ids are all the app keeps, so the test makes up its own: an id nobody renamed stays as it is.
  const { renamed } = await vite.ssrLoadModule('/src/renamed.ts') as typeof import('../src/renamed.ts');
  const old = ['s', 'aturn_v'].join(''), text = JSON.stringify({ name: old, id: old, part: 'nose_von_karman' });
  assert.deepEqual(JSON.parse(renamed(text)), { name: old, id: 'meridian', part: 'nose_von_karman' });
});

test('stages in messages are counted from the ground', () => {
  assert.equal(kit.inWords('stage 1 needs a fuel tank', 4), 'Stage 4 needs a fuel tank');
});

test('a hand-drawn line keeps its shape with few points, and the lasso knows inside from outside', () => {
  const line = Array.from({ length: 200 }, (_, i) => [i, 100 * Math.sin(i / 40)] as [number, number]), few = path.thin(line, 2);
  assert.ok(few.length < 20 && few.length > 4);
  for (const p of line) assert.ok(flight.offLine(p, few) <= 2.01);
  const loop: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.ok(path.insideLoop([5, 5], loop)); assert.ok(!path.insideLoop([15, 5], loop));
});

test('every joint of every ready-made rocket has a breaking force', async () => {
  for (const p of kit.presets) {
    const s = new shop.Store(core, shop.fromPreset(p.id)); await s.refresh();
    const joints = s.facts.report!.joints, stages = s.design.build.stages;
    // Everything hangs together: one joint less than there are parts, a set of fins counted once.
    assert.equal(joints.length, stages.reduce((n, x) => n + x.stack.length + (x.surface?.length ?? 0), 0) - 1, p.id);
    for (const { holds: x } of joints) for (const n of [x.pull_n, x.push_n, x.side_n, ...x.bend_nm, x.twist_nm]) assert.ok(n === null || n > 0, p.id);
  }
});

test('a rocket with packed parachutes breaks, and every piece belongs to a part that can be drawn', async () => {
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const app = { core, store: s } as unknown as import('../src/main.ts').App;
  const fall = async (parachutes: boolean) => {
    let l = await core.launch('live', { ...flight.request(app), parachutes }); await core.command('live', { type: 'ignite' });
    for (let t = 0; t < 400 && !l.bodies[0]!.down; t++) l = await core.run('live', 1);
    return l.bodies[0]!.landing!;
  };
  const soft = await fall(true), hard = await fall(false), parts = s.facts.layout!.parts;
  assert.equal(soft.joints.filter(j => j.broke).length, 0);
  const broken = hard.joints.filter(j => j.broke);
  assert.ok(broken.length > 0); for (const j of broken) assert.ok(j.load > j.limit * 0.5, JSON.stringify(j));
  for (const p of hard.pieces) assert.ok(parts.some(x => x.stage === p.stage && x.index === p.index && x.surface === p.surface));
});

test('the sun stands where the time of day says, and is weaker and redder when low', async () => {
  const { sunAt, lightAt } = await import('../src/view/light.ts');
  const noon = sunAt(28.6, 'midday'), late = sunAt(28.6, 'evening'), early = sunAt(28.6, 'early');
  assert.ok(Math.abs(Math.asin(noon.y) * 180 / Math.PI - (90 - 28.6)) < 0.01 && noon.z > 0, 'highest at noon, in the south');
  assert.ok(early.x > 0.9 && late.x < -0.9, 'rises in the east, sets in the west');
  const a = lightAt(0, noon.y), b = lightAt(0, late.y), space = lightAt(2e5, 0.6);
  assert.ok(b.sun[0] < a.sun[0] && b.sun[2] / b.sun[0] < a.sun[2] / a.sun[0]);
  assert.ok(space.sun[2] > 20.9 && space.sky[2] < 0.01, 'no air, no blue');
});

test('the place sounds as it should', async () => {
  const { levels } = await import('../src/sound.ts'), here = { surface: 'coast', time: 'morning', wind: 0.45, height_m: 2, speed_m_s: 0, beach_m: 1250, noisy: false } as const;
  const l = levels(here);
  assert.ok(l.birds > 0 && l.crickets === 0 && l.sea > 0 && l.wind > 0);
  assert.equal(levels({ ...here, noisy: true }).birds, 0);
  const night = levels({ ...here, time: 'evening' }); assert.ok(night.birds === 0 && night.crickets > 0);
  assert.ok(levels({ ...here, beach_m: 20 }).sea > 5 * l.sea);
  assert.ok(levels({ ...here, speed_m_s: 20 }).wind > l.wind);
  // Nothing carries sound in space.
  const up = levels({ ...here, height_m: 120_000, speed_m_s: 7000 }); assert.ok(up.wind < 1e-6 && up.birds < 1e-6 && up.sea < 1e-3);
  const dry = levels({ ...here, surface: 'dry_lakebed' }); assert.ok(dry.birds === 0 && dry.sea === 0);
});

const own = (id: string, name: string, kind: string, more: object) => ({ id, name, kind, smooth: false, material: 'aluminum_6061_t6', finish: 'white', wall_m: 0.003, outline_m: [], ...more }) as unknown as import('../src/contract.ts').Sketch;
const body = (long: number): [number, number][] => [[0, 0.25], [long, 0.25]];
const mine = () => [
  own('own_nose', 'Nose', 'nose', { smooth: true, outline_m: [[0, 0], [1.5, 0.25]] }), own('own_bay', 'Bay', 'recovery', { chute_m: 6, outline_m: body(1) }),
  own('own_ox', 'Oxygen', 'tank', { holds: 'liquid_oxygen', outline_m: body(2) }), own('own_fuel', 'Fuel', 'tank', { holds: 'alcohol', outline_m: body(2) }),
  own('own_engine', 'Engine', 'engine', { outline_m: body(1), engine: { like: 'liquid_lfe_14kn', exit_diameter_m: 0.27, count: 1 } }),
  own('own_fins', 'Fins', 'fins', { wall_m: 0.005, fits_m: 0.5, fins: { count: 4, root_chord_m: 0.9, tip_chord_m: 0.4, span_m: 0.5, sweep_length_m: 0.4 } })];

test('a rocket of own parts is built on an empty base, saved, opened again and flown', async () => {
  const s = new shop.Store(core, shop.emptyDesign()); await s.refresh();
  assert.equal(s.facts.report, null); assert.equal(s.facts.layout.length_m, 0);
  for (const p of mine()) await s.keep(p);
  // From the engine up: each new part finds its place.
  for (const id of ['own_engine', 'own_fuel', 'own_ox', 'own_bay', 'own_nose', 'own_fins']) {
    const p = kit.parts.get(id)!, at = kit.placeFor(p, s.items, 0); if (s.items.length) assert.ok(at >= 0, id);
    await s.restack('test', it => { if (kit.isSurface(p)) it[4]!.surface.push({ part: id, offset_y_m: 0.02 }); else it.splice(Math.max(at, 0), 0, { part: id, surface: [] }); });
  }
  assert.deepEqual(s.items.map(i => i.part), ['own_nose', 'own_bay', 'own_ox', 'own_fuel', 'own_engine']); assert.deepEqual(s.facts.problems, []);
  const again = new shop.Store(core, shop.readDesign(JSON.stringify(shop.forSharing(s.design)))!); await again.refresh();
  assert.deepEqual(again.facts.report, s.facts.report);
  const f = await flight.flyTest({ core, store: again } as unknown as import('../src/main.ts').App, () => true); assert.ok(f?.lifted && f.landed);
  // A thicker wall makes the rocket heavier, one undo takes it back.
  const kg = () => s.facts.report!.volume!.total_kg, was = kg(); await s.keep({ ...mine()[2]!, wall_m: 0.006 }); assert.ok(kg() > was + 20); await s.undo(); assert.equal(kg(), was);
  // Opening another rocket keeps the player's parts, sending one takes only those in it.
  assert.equal(shop.withOwn(shop.fromPreset('meridian'), s.design.own).own.length, 6); assert.equal(shop.forSharing(shop.withOwn(shop.fromPreset('meridian'), s.design.own)).own.length, 0);
});

test('a design with a part that cannot be is opened without it', async () => {
  const d = { ...shop.emptyDesign(), own: [mine()[0]!, own('own_bad', 'Bad', 'tank', { wall_m: 9, holds: 'glass', outline_m: body(2) })], build: { stages: [{ stack: ['own_nose', 'own_bad'] }] } };
  const s = new shop.Store(core, shop.readDesign(d)!); await s.refresh(); assert.deepEqual(s.items.map(i => i.part), ['own_nose']); assert.equal(s.design.own.length, 1);
  assert.equal(shop.readDesign({ ...d, own: [] }), null);
});

test('every first shape of a part is one the core accepts, small and large', async () => {
  const { fresh } = await vite.ssrLoadModule('/src/screens/make.ts') as typeof import('../src/screens/make.ts');
  for (const wide of [0.1, 0.3048, 1, 3.7, 10.06]) for (const k of ['nose', 'tube', 'tank', 'engine', 'recovery', 'fins', 'wings', 'legs', 'brakes', 'capsule', 'escape', 'avionics', 'payload', 'rcs'] as const) await core.sketch(fresh(k, wide, 'own_x')).catch(e => assert.fail(`${k} ${wide}: ${e.message}`));
});

test('values the player sets survive the list of parts, and change the rocket', async () => {
  const d = shop.fromPreset('space_shot'), first = d.build.stages[0]!;
  first.set_weights = [{ on: 0, dry_kg: 40, balance_m: 0.2, cd: 0.3 }]; first.set_stage = { cd: 0.5 }; first.fill = 0.9;
  const again = kit.toBuild(kit.toItems(d.build)).stages[0]!;
  assert.deepEqual([again.set_weights, again.set_stage, again.fill], [first.set_weights, first.set_stage, 0.9]);
  const s = new shop.Store(core, d); await s.refresh(); assert.deepEqual(s.facts.problems, []);
  const all = await core.effects(d.build, 0.5), n = d.build.stages.reduce((a, x) => a + x.stack.length + (x.surface?.length ?? 0), 0);
  assert.equal(all.length, n);
  const kg = all.reduce((a, e) => a + e.mass_kg, 0); assert.ok(Math.abs(kg - s.facts.report!.firing_order[0]!.ignition_mass_kg) < 1e-6 * kg);
  // Damaged values are dropped, good ones kept.
  const read = shop.readDesign({ ...d, gusts: 'wild', build: { stages: [{ ...first, set_weights: [{ on: 0, dry_kg: -4, cd: 0.2 }], set_stage: { cd: NaN } }, ...d.build.stages.slice(1)] } })!;
  assert.deepEqual([read.gusts, read.build.stages[0]!.set_weights, read.build.stages[0]!.set_stage], ['none', [{ on: 0, cd: 0.2 }], {}]);
});

test('on the pad the height is zero and the crew feels one g', async () => {
  const { FlightLog, sense } = await vite.ssrLoadModule('/src/screens/timeline.ts') as typeof import('../src/screens/timeline.ts');
  const s = new shop.Store(core, shop.fromPreset('space_shot')); await s.refresh();
  const log = new FlightLog(s.facts.layout.stages.length, 1, false), first = await core.launch('test', flight.request({ core, store: s } as never)); log.add(first);
  assert.ok(first.bodies[0]!.telemetry!.height_m > 0.5 && Math.abs(first.bodies[0]!.telemetry!.felt_g - 1) < 0.01);
  assert.equal(log.samples[0]!.h, 0); assert.equal(log.above(sense(first)!, first), 0);
  await core.command('test', { type: 'ignite' }); let l = first; for (let i = 0; i < 10; i++) log.add(l = await core.run('test', 0.2));
  // The line and the readings show the same height.
  assert.ok(log.samples.at(-1)!.h > 1); assert.equal(log.samples.at(-1)!.h, log.above(sense(l)!, l));
});

test('hitting the ground hard is not called landing, and a stopped core says so', async () => {
  const { FlightLog } = await vite.ssrLoadModule('/src/screens/timeline.ts') as typeof import('../src/screens/timeline.ts');
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  for (const [parachutes, end] of [[true, 'Landed'], [false, 'Crashed']] as const) {
    const log = new FlightLog(s.facts.layout.stages.length, 1, false); let l = await core.launch('test', { ...flight.request({ core, store: s } as never), parachutes }); log.add(l);
    await core.command('test', { type: 'ignite' }); for (let i = 0; i < 1500 && !l.bodies[0]!.down; i++) log.add(l = await core.run('test', 0.5));
    assert.equal(log.phases.at(-1)!.name, end);
  }
  const { startEngine } = await vite.ssrLoadModule('/src/engine.ts') as typeof import('../src/engine.ts');
  // The smallest program that has all the right names and does nothing but stop.
  const s_ = (t: string) => [t.length, ...new TextEncoder().encode(t)], part = (id: number, x: number[]) => [id, x.length, ...x];
  const broken = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...part(1, [2, 96, 1, 127, 1, 127, 96, 0, 1, 127]), ...part(3, [3, 0, 1, 1]), ...part(5, [1, 0, 1]),
    ...part(7, [4, ...s_('memory'), 2, 0, ...s_('room'), 0, 0, ...s_('answer'), 0, 1, ...s_('answer_at'), 0, 2]), ...part(10, [3, 4, 0, 65, 0, 11, 3, 0, 0, 11, 4, 0, 65, 0, 11])]);
  const quiet = console.error; console.error = () => {}; try { assert.match((JSON.parse((await startEngine(broken.buffer))('{}')) as { error: string }).error, /Reload the page/); } finally { console.error = quiet; }
});

test('a rocket the player built is kept when another is opened, ready ones are not', async () => {
  const had = (globalThis as { localStorage?: unknown }).localStorage, box = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) } });
  try {
    const { keep, kept, drop, isOwn } = await vite.ssrLoadModule('/src/shelf.ts') as typeof import('../src/shelf.ts');
    const s = new shop.Store(core, shop.fromPreset('two_step')); await s.refresh(); assert.ok(!isOwn(s.design) && !keep(s.design) && !isOwn(shop.emptyDesign()));
    const first = structuredClone(s.design); first.build.stages = first.build.stages.slice(1); first.name = 'New rocket';
    assert.ok(keep(first)); assert.ok(keep(first)); assert.equal(kept().length, 1);
    // Opened from there and changed: the same place. Another one of the same name: a place of its own.
    const again = kept()[0]!.design; again.name = 'Mine'; assert.ok(keep(again)); assert.deepEqual(kept().map(k => k.name), ['Mine']);
    const other = shop.fromPreset('tandem'); other.build.stages = other.build.stages.slice(1); other.name = 'Mine'; assert.ok(keep(other)); assert.deepEqual(kept().map(k => k.name), ['Mine 2', 'Mine']);
    assert.ok(!('shelf' in shop.forSharing(kept()[0]!.design))); assert.ok(shop.readDesign(JSON.stringify({ schema: 'superior/build@1', ...shop.forSharing(other) })));
    drop(kept()[0]!.id); assert.deepEqual(kept().map(k => k.name), ['Mine']);
  } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: had }); }
});

test('the picture follows how fast the computer is, and never swings back and forth', async () => {
  const { Pace, strongCard, softwareCard } = await vite.ssrLoadModule('/src/view/picture.ts') as typeof import('../src/view/picture.ts');
  assert.ok(strongCard('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11)') && !strongCard('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)') && !strongCard('ANGLE (AMD, AMD Radeon(TM) Graphics)') && softwareCard('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'));
  const run = (p: InstanceType<typeof Pace>, ms: number, n: number, calm = false) => { let turns = 0; for (let i = 0; i < n; i++) if (p.frame(ms, calm)) turns++; return turns; };
  const weak = new Pace('Intel UHD', false); assert.equal(weak.step, 1); run(weak, 60, 100); assert.equal(weak.step, 0); assert.equal(run(weak, 10, 2000, true), 0);
  const good = new Pace('Intel UHD', false); assert.equal(run(good, 16.7, 1000), 0); run(good, 16.7, 200, true); assert.equal(good.step, 2); run(good, 60, 20); run(good, 60, 20); assert.equal(good.step, 1); assert.equal(run(good, 10, 2000, true), 0);
  const slowScreen = new Pace('GeForce', false); assert.equal(run(slowScreen, 33.4, 1000), 0); assert.equal(slowScreen.step, 2);
  weak.choose('full'); assert.equal(run(weak, 200, 500), 0); assert.equal(weak.step, 2);
});

test('a flight is written down as a table, and gusts change it', async () => {
  const rec = await vite.ssrLoadModule('/src/record.ts') as typeof import('../src/record.ts');
  const fly = async (gusts: 'none' | 'moderate', seed: number) => {
    const s = new shop.Store(core, { ...shop.fromPreset('space_shot'), gusts, gust_seed: seed }); await s.refresh();
    const f = new rec.Flight('Test'); f.add(await core.launch('test', flight.request({ core, store: s } as never))); await core.command('test', { type: 'ignite' });
    for (let i = 0; i < 200; i++) f.add(await core.run('test', 0.1));
    return f;
  };
  const a = await fly('none', 1), b = await fly('moderate', 1), c = await fly('moderate', 2), lines = a.csv().trim().split('\r\n'), angle = rec.columnAt.get('angle')!;
  assert.equal(lines.length, a.rows.length + 1); assert.ok(a.rows.length > 190);
  assert.ok(lines.every(l => l.split(',').length === rec.columns.length) && !a.csv().includes('NaN'));
  const wobble = (f: typeof a) => Math.max(...f.rows.slice(60, 100).map(r => r[angle]!));
  assert.ok(wobble(b) > wobble(a)); assert.notDeepEqual(b.rows.at(-1), c.rows.at(-1));
  assert.deepEqual(rec.ticks(0, 97, 4), [0, 50]); const peak = Array.from({ length: 5000 }, (_, i): [number, number] => [i, i === 3333 ? 9 : 0]);
  assert.ok(rec.thin(peak, 500).length < 900 && rec.thin(peak, 500).some(p => p[1] === 9));
});

test('fins of every shape can be made, drawn and put on a rocket', async () => {
  const make = await vite.ssrLoadModule('/src/screens/make.ts') as typeof import('../src/screens/make.ts'), own = await vite.ssrLoadModule('/src/view/own.ts') as typeof import('../src/view/own.ts'), save = await vite.ssrLoadModule('/src/save.ts') as typeof import('../src/save.ts');
  const base = make.fresh('fins', 0.5, 'own_f');
  for (const more of [{}, { fin_round: true }, { fin_outline_m: [[0, 0], [0.2, 0.3], [0.5, 0.35], [0.4, 0.1], [0.6, 0]] as [number, number][] }, { fins: { ...base.fins!, tube: true, count: 6, span_m: 0.4 } }]) {
    const s = { ...base, ...more }, m = await core.sketch({ ...s, fins: { ...s.fins!, cant_deg: 2 } }), g = own.shapeOf(s, m.part);
    assert.ok(m.facts.weight_kg > 0 && m.facts.lift_n! > 0);
    const text = save.objText([g], 1, g), points = text.split('\n').filter(l => l.startsWith('v ')).map(l => l.split(' ').slice(1).map(Number));
    // Millimetres, standing on its lower end, as wide as the body and the fins.
    const wide = Math.max(...points.map(p => Math.hypot(p[0]!, p[1]!))), high = Math.max(...points.map(p => p[2]!)), out = Math.max(...own.finPoints(s).map(p => p[1]));
    assert.ok(Math.abs(wide - 1000 * (0.25 + out)) < 12, `${wide}`); assert.ok(Math.abs(high - 1000 * m.part.length_m) < 1);
    const faces = text.split('\n').filter(l => l.startsWith('f ')).flatMap(l => l.split(' ').slice(1).map(Number)); assert.ok(faces.length && Math.max(...faces) === points.length && Math.min(...faces) === 1);
  }
});

test('the search for a better rocket finds the top of a hill, and keeps a rocket stable', async () => {
  const better = await vite.ssrLoadModule('/src/improve.ts') as typeof import('../src/improve.ts'), make = await vite.ssrLoadModule('/src/screens/make.ts') as typeof import('../src/screens/make.ts');
  // A narrow, slanted hill with its top at (0.7, 0.2).
  const hill = await better.search([0.3, 0.9], async ([a, b]) => { const u = a! - 0.7, v = b! - 0.2; return -(u * u + v * v + 1.2 * u * v); }, 400, () => true);
  assert.ok(Math.abs(hill!.x[0]! - 0.7) < 0.02 && Math.abs(hill!.x[1]! - 0.2) < 0.02, JSON.stringify(hill));
  // The ready-made rocket on fins of our own: too small at first.
  const d = shop.fromPreset('space_shot'), stage = d.build.stages.at(-1)!, fin = stage.surface![0]!, width = kit.parts.get(stage.stack[fin.on]!)!.diameter_m;
  const small = { ...make.fresh('fins', width, 'own_f') }; small.fins = { count: 4, root_chord_m: width * 0.6, tip_chord_m: width * 0.3, span_m: width * 0.35, sweep_length_m: width * 0.3 };
  d.own = [small]; stage.surface = [{ part: 'own_f', on: fin.on, offset_y_m: 0 }];
  const s = new shop.Store(core, d); await s.refresh(); assert.deepEqual(s.facts.problems, []); const was = JSON.stringify(s.design);
  const chosen = better.knobs(s.design, false).filter(k => /span|root/.test(k.id)).map(k => ({ ...k, high: k.high * 2 })); assert.equal(chosen.length, 2);
  const r = (await better.improve({ core, store: s } as never, chosen, { aim: 'high', height_m: 0, widths: 1, most_g: null }, 40, () => true, () => {}))!;
  assert.ok(!r.before.good && r.best.good, JSON.stringify([r.before.climb, r.best.climb])); assert.ok(r.best.climb.least!.widths >= 1);
  assert.equal(JSON.stringify(s.design), was);
});

test('a test flight on the Path screen and one on the Build screen do not end each other', async () => {
  const better = await vite.ssrLoadModule('/src/improve.ts') as typeof import('../src/improve.ts'), s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const app = { core, store: s } as never, [a, b] = await Promise.all([flight.flyTest(app, () => true), better.climb(core, flight.request(app), false)]);
  assert.ok(a!.landed && a!.lifted); assert.ok(b!.lifted && Math.abs(b!.height_m - a!.end.apogee_m) < 1);
});

test('with precision fitting off, any widths join, and the choice is saved with the rocket', async () => {
  const s = new shop.Store(core, shop.emptyDesign()); await s.refresh();
  const p = (id: string) => kit.parts.get(id)!;
  assert.equal(kit.joins(p('nose_von_karman'), p('lantern_tank_fuel')), false); assert.equal(kit.joins(p('nose_von_karman'), p('lantern_tank_fuel'), true), true);
  // No tank hangs straight under an engine, whatever the widths.
  assert.equal(kit.joins(p('engine_flint'), p('lantern_tank_fuel')), false); assert.equal(kit.joins(p('engine_flint'), p('lantern_tank_fuel'), true), false);
  await s.edit('test', d => { d.build.loose = true; });
  for (const id of ['nose_von_karman', 'recovery_bay', 'lantern_tank_fuel', 'lantern_tank_oxidizer', 'engine_flint', 'fins_large']) {
    const at = kit.placeFor(p(id), s.items, s.items.length, true); assert.ok(at >= 0 || !s.items.length, id);
    await s.restack('test', it => { if (kit.isSurface(p(id))) it[at]!.surface.push({ part: id, offset_y_m: 0.03 }); else it.splice(Math.max(at, 0), 0, { part: id, surface: [] }); });
  }
  assert.deepEqual(s.facts.problems, []); assert.equal(shop.readDesign(JSON.stringify(s.design))!.build.loose, true);
  assert.ok(Math.abs(s.facts.layout.parts.find(x => x.surface)!.out_m! - (2 - 0.3048) / 2) < 1e-9);
  await s.edit('test', d => { delete d.build.loose; }); assert.match(s.facts.problems.join(), /304\.8 mm and 2(\.0+)? m/);
});

test('many flights: shared out in any way they come out the same, and the numbers add up', async () => {
  const m = await vite.ssrLoadModule('/src/spread.ts') as typeof import('../src/spread.ts');
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const app = { core, store: s } as unknown as import('../src/main.ts').App, q = flight.request(app), spreads = [{ what: 'wind_speed' as const, shape: 'normal' as const, size: 0.3 }, { what: 'impulse' as const, shape: 'normal' as const, size: 0.05 }];
  const all = await core.spread({ ...q, spreads, seed: 3, total: 12, from: 0, count: 12 }), part = await core.spread({ ...q, spreads, seed: 3, total: 12, from: 7, count: 2 });
  assert.deepEqual(part, all.slice(7, 9));
  assert.ok(all.every(o => o.lifted && o.places.length === 1));
  const { list } = m.deciders(all, spreads, o => o.apogee_m); assert.equal(list[0]!.what, 'impulse'); assert.ok(list[0]!.much > 0.9);
  const lines = m.manyCsv(all).trim().split('\r\n'); assert.equal(lines.length, 13); assert.ok(lines.every(l => l.split(',').length === lines[0]!.split(',').length));
  // A line of points at 45 degrees: all of the scatter lies along it.
  const a = m.area([[0, 0], [1, 1], [2, 2], [3, 3]]); assert.ok(Math.abs(a.turn - Math.PI / 4) < 1e-9 && a.wide < 1e-6 && Math.abs(a.long - Math.sqrt(10 / 3)) < 1e-9);
  assert.ok(Math.abs(m.reach(0.5) - 1.17741) < 1e-5);
  // Printed in textbooks: 0 of 10 means at most 27.8 %.
  assert.ok(Math.abs(m.sure(0, 10)[1] - 0.2775) < 1e-3);
  await assert.rejects(core.spread({ ...q, spreads, seed: 3, total: 0, from: 0, count: 0 }));
});

test('tables: measured weather, air tables, finish and fin edges', async () => {
  const t = await vite.ssrLoadModule('/src/tables.ts') as typeof import('../src/tables.ts');
  assert.deepEqual(t.readWeather('height, speed (knots), direction, temp (F)\n1000, 10, 90, 32\n0, 5, 80, 50').winds, [[0, 2.57222, 80], [1000, 5.14444, 90]]);
  assert.deepEqual(t.readWeather('0;1,5;200;12,5\n100;2;210;11', 50), { winds: [[50, 1.5, 200], [150, 2, 210]], temperatures: [[50, 12.5], [150, 11]] });
  const row = (...x: (string | number)[]) => x.map(v => String(v).padStart(7)).join('');
  const balloon = ['72364 Some place', '-----', row('PRES', 'HGHT', 'TEMP', 'DWPT', 'RELH', 'MIXR', 'DRCT', 'SKNT'), row('hPa', 'm', 'C', 'C', '%', 'g/kg', 'deg', 'knot'), '-----', row('880.0', 1252, '15.0', '1.0', 38, '4.7', 350, 10), row('850.0', 1540, '13.2', '', '', '', '', ''), 'Station information', 'height: 5'].join('\n');
  assert.deepEqual(t.readWeather(balloon), { winds: [[1252, 5.14444, 350]], temperatures: [[1252, 15], [1540, 13.2]] });
  assert.throws(() => t.readWeather('nothing here')); assert.throws(() => t.readWeather('a,b\n1,2'));
  const air = t.readAir('# Mach, CD, CNalpha (per radian), CP (in)\n0.5,0.4,12,100\n2,0.5,9,110');
  assert.deepEqual(air.drag, [[0.5, 0.4], [2, 0.5]]); assert.ok(Math.abs(air.lift![0]![2] - 2.54) < 1e-12);

  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const cd = async () => (await core.effects(s.design.build, 0.3)).reduce((a, e) => a + e.cd, 0), plain = await cd();
  // Our own values, handed back as a table, leave the stability as it was.
  const before = s.facts.report!.firing_order[0]!.static_margin_cal, mine = t.readAir(t.airText(t.ours(await Promise.all(t.MACHS.map(async m => [m, await core.effects(s.design.build, m)] as [number, Awaited<ReturnType<typeof core.effects>>])))));
  await s.edit('test', d => { d.build.air = mine; }); assert.deepEqual(s.facts.problems, []);
  assert.ok(Math.abs(s.facts.report!.firing_order[0]!.static_margin_cal - before) < 0.05);
  assert.deepEqual(shop.readDesign(JSON.stringify(s.design))!.build.air, mine);
  await s.edit('test', d => { d.build.air = { drag: [[1, 1], [0.5, 1]] }; }); assert.match(s.facts.problems.join(), /air table/);
  await s.edit('test', d => { delete d.build.air; d.build.stages[0]!.set_stage = { rough_m: 0.5e-6 }; }); assert.ok(await cd() < plain);
  assert.equal(shop.readDesign(JSON.stringify(s.design))!.build.stages[0]!.set_stage!.rough_m, 0.5e-6);
  const weather = { winds: [[1400, 5, 90]] as [number, number, number][], temperatures: [], ground_c: 30, ground_hpa: null };
  assert.deepEqual(shop.readDesign(JSON.stringify({ ...s.design, weather }))!.weather, weather);
  const place = { latitude_deg: 33, longitude_deg: -107, altitude_m: 1400, wind: 'calm' as const };
  await core.land({ ...place, weather }, []); await assert.rejects(core.land({ ...place, weather: { ...weather, ground_c: 200 } }, []), /temperatures/);
});

test('formulas over a flight, flights read from a file, and shapes as STL', async () => {
  const { formula } = await vite.ssrLoadModule('/src/formula.ts') as typeof import('../src/formula.ts'), rec = await vite.ssrLoadModule('/src/record.ts') as typeof import('../src/record.ts'), save = await vite.ssrLoadModule('/src/save.ts') as typeof import('../src/save.ts');
  const time = Array.from({ length: 101 }, (_, i) => i / 10), known = ['time', 'speed'], run = (t: string) => formula(t, known)(n => n === 'time' ? time : time.map(x => 3 * x), time), end = (t: string) => run(t).at(-1)!;
  const near = (t: string, x: number) => assert.ok(Math.abs(end(t) - x) < 1e-9, `${t}: ${end(t)}`);
  near('1 + 2 * 3 ^ 2 - 4 / 2', 17); near('-2 ^ 2', -4); near('2 ^ 3 ^ 2', 512); near('8 - 3 - 2', 3); near('(1 + 2) * -3', -9); near('1.5e1 + .5', 15.5); near('sin(30) + max(1, 2)', 2.5);
  near('rate(speed)', 3); near('total(speed)', 150); near('highest(speed) - lowest(speed)', 30); near('mean(speed)', 15); near('at(speed, 5)', 15); near('ago(speed, 4)', 18); near('smooth(speed, 0)', 30); assert.ok(Number.isNaN(run('ago(speed, 4)')[0]));
  assert.ok(Math.abs(run('smooth(speed, 2)')[50]! - 15) < 1e-9);
  for (const bad of ['', '1 +', 'nonsense', 'sqrt(1, 2)', '(1', '1 2', 'constructor(1)', 'alert(1)', '1 $ 2']) assert.throws(() => run(bad), Error, bad);

  const { flight: f, found } = rec.readFlight('x', '# Simulation 1\n# Time (s),Altitude (ft),Vertical velocity (m/s),Total acceleration (m/s²),Thrust (N),Mass (g)\n# Event IGNITION occurred at t=0 seconds\n0,100,0,5,20,500\n0.1,110,1,NaN,30,499\n# Event BURNOUT\n0.2,130,2,5,0,498\n');
  assert.deepEqual(found, ['time', 'height', 'climb speed', 'engine push', 'weight']); const at = (id: string, i: number) => f.rows[i]![rec.columnAt.get(id)!]!;
  assert.ok(f.rows.length === 3 && Math.abs(at('height', 2) - 9.144) < 1e-9 && at('climb', 1) === 1 && Math.abs(at('thrust', 1) - 0.03) < 1e-12 && Math.abs(at('mass', 0) - 0.5) < 1e-12 && Number.isNaN(at('felt', 0)));
  assert.throws(() => rec.readFlight('x', 'a,b\n1,2\n2,3\n3,4'));
  // What we write we can read again.
  const again = rec.readFlight('y', f.csv()).flight; assert.equal(again.rows.length, 3); assert.ok(Math.abs(again.rows[2]![rec.columnAt.get('height')!]! - 9.144) < 1e-6);

  const THREE = await import('three'), g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3))); const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)); m.scale.x = -1; m.position.x = 5; g.add(m);
  const d = new DataView(await save.stlFile([g], 1, g).arrayBuffer()), n = d.getUint32(80, true); assert.equal(n, 24); assert.equal(d.byteLength, 84 + 50 * n);
  // The space inside, added up from the triangles, is right only if all of them face outwards.
  let v = 0; for (let i = 0; i < n; i++) { const p = Array.from({ length: 9 }, (_, j) => d.getFloat32(84 + 50 * i + 12 + 4 * j, true)) as number[]; const [a, b, c, e, h, k, x, y, z] = p as [number, number, number, number, number, number, number, number, number]; v += (a * (h * z - k * y) - b * (e * z - k * x) + c * (e * y - h * x)) / 6; }
  assert.ok(Math.abs(v / 1e9 - 7) < 1e-4, String(v));
});

test('designs in .ork files and motor files, read and written', async () => {
  const ork = await vite.ssrLoadModule('/src/ork.ts') as typeof import('../src/ork.ts'), motor = await vite.ssrLoadModule('/src/motor.ts') as typeof import('../src/motor.ts'), files = await vite.ssrLoadModule('/src/files.ts') as typeof import('../src/files.ts');
  const [m] = motor.readMotors('; a remark\nK100 54 300 0 0.8 1.5 Us\n 0.1 150\n 4 100\n 5 0\n;\n'); assert.ok(m && m.name === 'K100' && m.maker === 'Us' && m.diameter_m === 0.054 && m.curve.length === 4);
  for (const text of [motor.writeEng([m!]), motor.writeRse(m!)]) { const [n] = motor.readMotors(text); assert.deepEqual(n, m); }
  for (const bad of ['', 'x', 'K100 54 300 0 0.8 1.5 Us\n1 5', 'K100 54 300 0 2 1.5 Us\n1 5\n2 0', '<engine-database/>', '<a><b></a>']) assert.throws(() => motor.readMotors(bad), Error, bad);
  // The nose shapes meet their two ends, and the tangent ogive has its known radius halfway.
  for (const s of ['conical', 'ogive', 'ellipsoid', 'power', 'parabolic', 'haack']) for (const k of [0.3, 1]) { if (s === 'haack' && k > 0.4) continue; assert.ok(Math.abs(ork.noseAt(s, k, 2, 0.5, 2) - 0.5) < 1e-9 && ork.noseAt(s, k, 2, 0.5, 0) < 1e-9, s); }
  const rho = (4 + 0.25) / 1; assert.ok(Math.abs(ork.noseAt('ogive', 1, 2, 0.5, 1) - (Math.sqrt(rho * rho - 1) + 0.5 - rho)) < 1e-9);

  const xml = `<?xml version='1.0' encoding='utf-8'?><openrocket version="1.8" creator="test"><rocket><name>A &amp; B</name><motorconfiguration configid="c" default="true"/><subcomponents>
    <stage><name>Top</name><subcomponents>
      <nosecone><name>Nose</name><material type="bulk" density="1000">Plastic</material><length>0.3</length><thickness>0.002</thickness><shape>ogive</shape><shapeparameter>1</shapeparameter><aftradius>0.04</aftradius></nosecone>
      <bodytube><name>Tube</name><material type="bulk" density="700">Cardboard</material><length>1</length><thickness>0.002</thickness><radius>auto</radius><subcomponents>
        <masscomponent><name>Ballast</name><axialoffset method="top">0.1</axialoffset><packedlength>0.1</packedlength><mass>0.5</mass></masscomponent>
        <parachute><name>Chute</name><axialoffset method="top">0.2</axialoffset><packedlength>0.1</packedlength><cd>auto</cd><material type="surface" density="0.067">Nylon</material><deployevent>altitude</deployevent><deployaltitude>150</deployaltitude><diameter>1</diameter><linecount>0</linecount></parachute>
        <trapezoidfinset><name>Fins</name><axialoffset method="bottom">-0.05</axialoffset><material type="bulk" density="600">Birch</material><fincount>3</fincount><thickness>0.004</thickness><crosssection>airfoil</crosssection><rootchord>0.2</rootchord><tipchord>0.1</tipchord><sweeplength>0.08</sweeplength><height>0.1</height></trapezoidfinset>
        <innertube><name>Mount</name><axialoffset method="bottom">0</axialoffset><material type="bulk" density="700">Cardboard</material><length>0.3</length><outerradius>0.028</outerradius><thickness>0.0005</thickness><motormount><motor configid="c"><manufacturer>Us</manufacturer><designation>K100</designation><diameter>0.054</diameter><length>0.3</length></motor></motormount></innertube>
      </subcomponents></bodytube></subcomponents></stage></subcomponents></rocket></openrocket>`;
  const bytes = new TextEncoder().encode(xml), o = await ork.readOrk(bytes, [m!]), d = { ...shop.emptyDesign(), build: o.build, own: o.own }, s = new shop.Store(core, d); await s.refresh();
  assert.equal(o.name, 'A & B'); assert.deepEqual(s.facts.problems, []); assert.deepEqual(o.own.map(k => k.kind), ['nose', 'recovery', 'engine', 'fins']); assert.ok(Math.abs(s.facts.layout.length_m - 1.3) < 1e-9);
  // Weighed by hand: tube, ballast, cloth, fins, mount and motor. The nose is the rest.
  const ring = (r: number, t: number) => Math.PI * (r * r - (r - t) ** 2), hand = 700 * ring(0.04, 0.002) + 0.5 + 0.067 * Math.PI / 4 + 600 * 3 * 0.004 * 0.015 + 700 * 0.3 * ring(0.028, 0.0005) + 1.5, nose = o.build.stages[0]!.set_weights![0]!.dry_kg!;
  assert.ok(Math.abs(s.facts.report!.volume!.total_kg - hand - nose) < 1e-6); assert.ok(nose > 0.08 && nose < 0.12, String(nose));
  assert.equal(o.own[1]!.chutes![0]!.at_m, 150); const fin = o.build.stages[0]!.surface![0]!; assert.ok(fin.on === 2 && Math.abs(fin.offset_y_m - 0.05) < 1e-9);
  // Written as an .ork file and read again, this rocket and a ready-made one with two stages are the same.
  for (const [now, know] of [[s, 1e-6], [new shop.Store(core, shop.fromPreset('two_step')), 0.01]] as const) {
    await now.refresh(); const w = await ork.writeOrk(now.design, now.facts.layout, now.facts.weights), b = new Uint8Array(await w.blob.arrayBuffer()); assert.ok((await files.unzip(b)).has('thrustcurves/superior1.rse'));
    const back = await ork.readOrk(b, []), t = new shop.Store(core, { ...shop.emptyDesign(), build: back.build, own: back.own }); await t.refresh();
    assert.deepEqual(t.facts.problems, []); assert.ok(Math.abs(t.facts.report!.volume!.total_kg / now.facts.report!.volume!.total_kg - 1) < know, `${t.facts.report!.volume!.total_kg}`); assert.ok(Math.abs(t.facts.layout.length_m - now.facts.layout.length_m) < 1e-6);
  }
  await assert.rejects(() => ork.readOrk(new TextEncoder().encode('<a/>'), [])); await assert.rejects(() => ork.readOrk(new Uint8Array([0x50, 0x4b, 1, 2]), []));
});

test('side boosters are kept, laid out, flown and written as an .ork file', async () => {
  const kit = await vite.ssrLoadModule('/src/kit.ts') as typeof import('../src/kit.ts'), ork = await vite.ssrLoadModule('/src/ork.ts') as typeof import('../src/ork.ts');
  const one = shop.fromPreset('first_flight'), alone = { stack: ['nose_von_karman', 'recovery_bay', 'engine_solid'], surface: [{ part: 'fins_small', on: 2, offset_y_m: 0.03 }] }, d = shop.readDesign(JSON.stringify({ ...one, build: { ...one.build, sides: [{ ...alone, count: 3, up_m: 0.1, turn_deg: 30, gap_m: 0.02 }] } }))!;
  assert.equal(d.build.sides!.length, 1); assert.equal(shop.readDesign(JSON.stringify({ ...one, build: { ...one.build, sides: [{ stack: ['nope'], count: 2 }] } })), null);
  // A list and back is the same set.
  assert.deepEqual(kit.sideItems(kit.toSide(d.build.sides![0]!, kit.sideItems(d.build.sides![0]!))), kit.sideItems(d.build.sides![0]!));
  const s = new shop.Store(core, d); await s.refresh(); assert.deepEqual(s.facts.problems, []);
  const l = s.facts.layout, r = s.facts.report!.sides[0]!, all = kit.withSides(l);
  for (const p of l.sides[0]!.places) assert.ok(Math.abs(Math.hypot(p.at.x, p.at.z) - r.off_m) < 1e-9, `${r.off_m}`); assert.ok(Math.abs(r.off_m - 0.3048 - 0.02) < 1e-9);
  assert.equal(all.parts.length, l.parts.length + 3 * l.sides[0]!.layout.parts.length); assert.equal(all.stages.length, 4);
  // Each dropped booster has a number of its own, the one its parts are drawn under.
  await core.launch('test', { build: d.build, site: { latitude_deg: 33, longitude_deg: -107, altitude_m: 1400, wind: 'calm', surface: 'desert', gusts: 'none', gust_seed: 1, weather: null }, path: null, limit_g: null, rail_length_m: 9, elevation_deg: 86, azimuth_deg: 90 }); await core.command('test', { type: 'ignite' });
  let look = await core.run('test', 1); assert.deepEqual(look.bodies.map(b => b.stages), [[0, 1]]); assert.equal(look.bodies[0]!.sides[0]!.on, true); const seen: string[] = [];
  const attached = kit.withBoosters(look.bodies.map(b => ({ ...b, position: b.position_scene_m, attitude: b.attitude_scene, velocity: { x: 0, y: 0, z: 0 } })), all); assert.deepEqual(attached.map(b => b.stages), [[0, 1], [1, 2], [2, 3], [3, 4]]);
  for (let i = 0; i < 12; i++) { look = await core.run('test', 1); seen.push(...look.events.map(e => e.type)); }
  assert.ok(seen.includes('side_burnout') && seen.includes('sides_away')); assert.deepEqual(look.bodies.map(b => b.stages), [[0, 1], [1, 2], [2, 3], [3, 4]]); assert.deepEqual(look.bodies[0]!.sides, []);
  // Written as an .ork file and read again.
  const w = await ork.writeOrk(d, l, s.facts.weights), back = await ork.readOrk(new Uint8Array(await w.blob.arrayBuffer()), []), side = back.build.sides![0]!; assert.equal(side.count, 3); assert.ok(Math.abs(side.up_m! - 0.1) < 1e-6 && Math.abs(side.gap_m! - 0.02) < 1e-9 && side.turn_deg === 30);
  const t = new shop.Store(core, { ...shop.emptyDesign(), build: back.build, own: back.own }); await t.refresh(); assert.deepEqual(t.facts.problems, []);
  const [a, b] = [s.facts.report!, t.facts.report!]; assert.ok(Math.abs(b.volume!.total_kg / a.volume!.total_kg - 1) < 0.01); assert.ok(Math.abs(b.sides[0]!.thrust_n / a.sides[0]!.thrust_n - 1) < 0.02, `${b.sides[0]!.thrust_n} ${a.sides[0]!.thrust_n}`);
});

test('the first rocket of the guide flies and lands gently', async () => {
  const { fresh } = await vite.ssrLoadModule('/src/screens/make.ts') as typeof import('../src/screens/make.ts');
  const nose = fresh('nose', 0.1, 'own_1'), bay = fresh('recovery', 0.1, 'own_2'), engine = fresh('engine', 0.1, 'own_3'), fins = fresh('fins', 0.1, 'own_4');
  nose.outline_m = nose.outline_m.map(([x, r]) => [x / 0.18 * 0.5, r]); nose.wall_m = bay.wall_m = engine.wall_m = 0.0015;
  bay.outline_m = [[0, 0.05], [0.8, 0.05]]; bay.chute_m = 1.6;
  engine.engine = { like: 'solid_n2501', exit_diameter_m: 0.095, count: 1 }; engine.outline_m = [[0, 0.05], [1, 0.05]];
  fins.fins = { ...fins.fins!, root_chord_m: 0.2, tip_chord_m: 0.1, span_m: 0.12, sweep_length_m: 0.1 };
  const own = [nose, bay, engine, fins], made = await core.ownParts(own); assert.ok(made.every(m => 'part' in m), JSON.stringify(made.filter(m => !('part' in m))));
  const s = new shop.Store(core, { ...shop.emptyDesign(), own, build: { stages: [{ stack: ['own_1', 'own_2', 'own_3'], surface: [{ part: 'own_4', on: 2, offset_y_m: 0 }] }] } }); await s.refresh();
  assert.deepEqual(s.facts.problems, []); const first = s.facts.report!.firing_order[0]!; assert.ok(first.static_margin_cal > 1 && first.static_margin_cal < 3, `${first.static_margin_cal}`);
  const f = await flight.flyTest({ core, store: s } as never, () => true); assert.ok(f!.lifted && f!.end.apogee_m > 1000 && f!.landed!.speed_m_s < 9, JSON.stringify([f!.end, f!.landed]));
});

test('control rules: kept in a design, cleaned from files, and obeyed in flight', async () => {
  const s = new shop.Store(core, shop.fromPreset('hybrid_hauler')); await s.refresh();
  const program = { rules: [{ when: [{ what: 'speed_m_s', above: true, value: 100 }], act: { type: 'shutdown' } }, { when: [{ what: 'nonsense', above: true, value: 1 }], act: { type: 'stage' } }, { when: [], act: { type: 'end' } }, { when: [{ what: 'since_top_s', value: 2 }], act: { type: 'end' } }], start: null };
  const d = shop.readDesign(JSON.stringify({ ...s.design, program }))!;
  assert.deepEqual(d.program!.rules.map(r => r.act.type), ['shutdown', 'end']);
  assert.equal(shop.readDesign(JSON.stringify({ ...s.design, program: { rules: 'x' } }))!.program, undefined);
  await s.edit('test', x => { x.program = d.program; });
  const t = (await flight.flyTest({ store: s, core } as never, () => true))!;
  assert.ok(Math.abs(t.end.max_speed_m_s - 100) < 1, `${t.end.max_speed_m_s}`);
  assert.equal(t.landed, null);
  await s.edit('test', x => { x.program = { ...d.program!, rules: [], start: { at: 'air', height_m: 5000, speed_m_s: 100 } }; });
  const up = (await flight.flyTest({ store: s, core } as never, () => true))!;
  assert.ok(up.lifted && up.track[0]![1] > 4900 && up.landed);
});

test('a streamer falls faster than a parachute, and survives .ork files', async () => {
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const bay = (chutes: object[], long = 0.5) => ({ ...own('own_ribbon', 'Ribbon', 'recovery', { outline_m: [[0, 0.1524], [long, 0.1524]], chute_m: 1, chutes }) });
  const land = async (chutes: object[], long?: number) => {
    await s.keep(bay(chutes, long) as never); await s.restack('test', x => { x.find(i => ['recovery_bay', 'own_ribbon'].includes(i.part))!.part = 'own_ribbon'; });
    assert.deepEqual(s.facts.problems, []); return (await flight.flyTest({ store: s, core } as never, () => true))!.landed!.speed_m_s;
  };
  const strip = await land([{ diameter_m: 1, cd: 0.3, strip_m: [6, 0.6] }]), kg = s.facts.report!.firing_order[0]!.burnout_mass_kg;
  const steady = Math.sqrt(2 * kg * 9.79 / (1.06 * 0.3 * 3.6));
  assert.ok(Math.abs(strip / steady - 1) < 0.12, `${strip} m/s, by hand ${steady}`);
  assert.ok(await land([{ diameter_m: 3, cd: 0.8 }]) < strip / 2);
  // A rotor: four blades 1 m long. By hand from momentum theory, on the circle it sweeps.
  const spins = await land([{ diameter_m: 1, cd: 1, rotor_m: [4, 1, 0.09] }], 1.05), heavy = s.facts.report!.firing_order[0]!.burnout_mass_kg, full = 4 * 0.09 / Math.PI, cd = 4 / (1.75 + 0.75 * 0.05 * Math.sqrt(12 / (full * 0.6))) ** 2;
  const by = Math.sqrt(2 * heavy * 9.79 / (1.06 * cd * Math.PI));
  assert.ok(Math.abs(spins / by - 1) < 0.12, `${spins} m/s, by hand ${by}`);
});

test('from an orbit round the Moon to its ground, by itself', async () => {
  const s = new shop.Store(core, shop.fromPreset('meridian')); await s.refresh();
  await s.edit('test', d => { d.build = { loose: true, stages: [{ stack: ['capsule_lantern', 'tank_storable', 'engine_topaz'], surface: [] }] } as never; d.program = { rules: [], start: { at: 'moon_orbit', height_m: 50_000 }, stages_by_rule: false, parachutes_by_rule: false }; });
  assert.equal(shop.readDesign(JSON.stringify(s.design))!.program!.start!.at, 'moon_orbit');
  const q = flight.request({ store: s, core } as never, true), first = await core.launch('live', q);
  assert.ok(Math.abs(first.bodies[0]!.telemetry!.moon!.height_m - 50_000) < 500);
  await core.command('live', { type: 'land' });
  const { about, turn, unit, dot, v } = await vite.ssrLoadModule('/src/view/math.ts') as typeof import('../src/view/math.ts');
  let lean = 0;
  for (let i = 0; i < 20000; i++) {
    const near = i > 100, l = await core.run('live', near ? 0.05 : 17), b = l.bodies[0]!, e = l.events.find(e => e.type === 'moon_landing');
    if (e?.type === 'moon_landing') { assert.ok(e.speed_m_s < 4, `${e.speed_m_s}`); assert.ok(lean < 5, `${lean} degrees`); return; }
    // Upright: the nose points away from the middle of the Moon, whose direction does not turn with the Earth.
    const at = s.site.latitude_deg * Math.PI / 180, north = v(0, Math.sin(at), -Math.cos(at)), to = about(unit(b.telemetry!.moon!.to_m), north, -7.292115e-5 * l.time_s);
    lean = Math.acos(Math.min(1, -dot(turn(b.attitude_scene, v(0, 1, 0)), to))) * 180 / Math.PI;
  }
  assert.fail('it never came down');
});

/** Up to an orbit with the heading to the Moon, then on by hand. */
async function moonship() {
  const { missions, outcome } = await vite.ssrLoadModule('/src/missions.ts') as typeof import('../src/missions.ts');
  const s = new shop.Store(core, missions.find(m => m.id === 'all_the_way')!.design()); await s.refresh(); assert.deepEqual(s.facts.problems, []); assert.ok(!s.design.build.loose);
  const app = { core, store: s } as unknown as import('../src/main.ts').App, azimuth = (await core.moonHeading(flight.request(app).site))!; await s.edit('heading', d => { d.azimuth_deg = azimuth; });
  const q = flight.request(app); await s.setPath('test', (await core.estimate({ build: q.build, site: q.site, limit_g: s.design.limit_g, azimuth_deg: azimuth, goal: s.design.goal })).path);
  let l = await core.launch('live', flight.request(app)); const looks = [l], events = [...l.events];
  const go = async (seconds: number, step = 60) => { for (let t = 0; t < seconds && !l.bodies[0]!.down; t += step) { l = await core.run('live', Math.min(step, seconds - t)); looks.push(l); events.push(...l.events); } return l; };
  await core.command('live', { type: 'ignite' }); for (let i = 0; i < 700 && !l.in_orbit; i++) await go(2, 2);
  assert.ok(l.in_orbit); await core.command('live', { type: 'fly_on' }); await go(5, 5);
  return { go, done: () => { const o = outcome(s.design, 1, looks, events, 0); return missions.filter(m => m.done(o)).map(m => m.id); } };
}

test('from the pad to the ground of the Moon', async () => {
  const { go, done } = await moonship(), trip = (await core.moonTrip('live'))!;
  await core.command('live', { type: 'point', to: 'forward' }); await go(trip.wait_s); await core.command('live', { type: 'boost', by_m_s: trip.by_m_s });
  let l = await go(900); for (let i = 0; i < 1500 && !l.bodies[0]!.telemetry!.moon!.orbit_m; i++) l = await go(300, 300);
  const stay = (await core.moonStay('live'))!; await core.command('live', { type: 'point', to: 'backward' }); await go(stay.wait_s); await core.command('live', { type: 'boost', by_m_s: stay.by_m_s }); await go(600);
  assert.ok(done().includes('round_moon'));
  await core.command('live', { type: 'stage' }); await go(20, 1); await core.command('live', { type: 'land' }); l = await go(20_000, 10);
  assert.ok(l.bodies[0]!.propellant_kg > 500); assert.ok(done().includes('all_the_way'), done().join());
});

test('away from the Earth, and the Sun and planets on the way', async () => {
  const { go, done } = await moonship(); await core.command('live', { type: 'point', to: 'forward' }); await go(60); await core.command('live', { type: 'boost', by_m_s: 3300 }); await go(900);
  const sky = (await core.sky('live'))!; assert.equal(sky.map(b => b.name).join(), 'Sun,Mercury,Venus,Mars,Jupiter,Saturn,Uranus,Neptune');
  const { len } = await vite.ssrLoadModule('/src/view/math.ts') as typeof import('../src/view/math.ts'); assert.ok(Math.abs(len(sky[0]!.to_m) / 1.49e11 - 1) < 0.01);
  await go(30 * 86400, 300); assert.ok(done().includes('leave'), done().join());
  const at = (await core.onMap('live'))!, earth = (await core.solarSystem(30))[2]!.at_au; assert.ok(Math.hypot(at.x - earth.x, at.y - earth.y) > 0.01 && Math.abs(Math.hypot(at.x, at.y) - 1) < 0.05);
});

test('achievements: the suggested rockets can do them, and not by standing still', async () => {
  const { missions, outcome } = await vite.ssrLoadModule('/src/missions.ts') as typeof import('../src/missions.ts');
  const fly = async (d: import('../src/contract.ts').Design) => {
    const s = new shop.Store(core, d); await s.refresh(); const app = { core, store: s } as unknown as import('../src/main.ts').App, q = flight.request(app);
    assert.deepEqual(s.facts.problems, [], d.name);
    if (s.facts.steers) await s.setPath('test', (await core.estimate({ build: q.build, site: q.site, limit_g: d.limit_g, azimuth_deg: d.azimuth_deg, goal: d.goal })).path);
    let l = await core.launch('live', flight.request(app)); const looks = [l], events = [...l.events]; await core.command('live', { type: 'ignite' });
    for (let i = 0; i < 3000 && !l.finished && !l.bodies[0]!.down; i++) { l = await core.run('live', 2); looks.push(l); events.push(...l.events); }
    return outcome(s.design, s.facts.layout.parts.reduce((n, p) => n + (p.part.crew ?? 0), 0), looks, events, Math.abs(flight.place(l)[0]));
  };
  const lean = (deg: number, azimuth: number) => (d: import('../src/contract.ts').Design) => ({ ...d, rail_elevation_deg: deg, azimuth_deg: azimuth });
  for (const [id, change] of [['up_down', null], ['air', null], ['space', null], ['crew', null], ['orbit', null], ['home', lean(85, 240)], ['hop', null], ['exact', null], ['both', null], ['trio', null], ['glide', null], ['splash', null]] as const) {
    const m = missions.find(x => x.id === id)!, o = await fly((change ?? (d => d))(m.design()));
    assert.ok(m.done(o), `${id} ${JSON.stringify(o)}`);
  }
  assert.equal(missions.filter(m => m.done({ start: 'pad', crew: 1, top_m: 0, felt_g: 1, orbit: null, landed: null, back: { count: 0, speed_m_s: 0 }, round_moon: false, far_m: 0, moon_m_s: null })).length, 0);
});

test('the cliff coast: the sea lies where the picture has it', async () => {
  const { coastAt, SEA } = await import('../src/view/coastline.ts'), at: [number, number][] = [];
  for (let z = -6000; z <= 6000; z += 97) at.push([coastAt(z) - 0.5, z], [coastAt(z) + 0.5, z]);
  const high = await core.land({ latitude_deg: 39.6, longitude_deg: 142, altitude_m: 35, wind: 'calm', surface: 'cliffs' }, at);
  high.forEach((h, i) => assert.ok(Math.abs(h - (i % 2 ? -SEA : 0)) < 0.01, `${at[i]}: ${h}`));
});

test('fast air heats the skin, and cork is weighed', async () => {
  const s = new shop.Store(core, shop.fromPreset('space_shot')); await s.refresh();
  const end = (await flight.flyTest({ store: s, core } as never, () => true))!.end;
  // Nearly six times the speed of sound at 30 km: glued fibres do not stand that bare.
  assert.ok(end.skin!.hottest_k > 500 && end.skin!.hottest_k < 900 && end.skin!.stands_k === 400, JSON.stringify(end.skin));
  const tube = own('own_corked', 'Corked', 'tube', { outline_m: [[0, 0.5], [2, 0.5]] }), [bare, corked] = await core.ownParts([tube, { ...tube, id: 'own_corked2', cork_m: 0.01 }]);
  const kg = (m: typeof bare) => 'part' in m! ? m.facts.weight_kg : NaN;
  assert.ok(Math.abs(kg(corked) - kg(bare) - 2 * Math.PI * 0.4985 * 2 * 0.01 * 480) < 0.3, `${kg(bare)} ${kg(corked)}`);
});

test('the launch sites are real places: their peaks, shores and level pads', async () => {
  const { sites } = kit, by = (id: string) => sites.find(s => s.id === id)!, ask = (id: string, at: [number, number][]) => { const s = by(id); return core.land({ latitude_deg: s.latitude_deg, longitude_deg: s.longitude_deg, altitude_m: s.altitude_m, wind: 'calm', surface: s.surface, terrain: s.terrain }, at); };
  // Steps east and south from the pad to a place on the map, good to some ten metres over this distance.
  const to = (id: string, lat: number, lon: number): [number, number] => { const s = by(id); return [(lon - s.longitude_deg) * 111_320 * Math.cos(s.latitude_deg * Math.PI / 180), (s.latitude_deg - lat) * 110_900]; };
  // Highest ground near by: printed heights belong to a point the grid may miss, and Jabal Ram's place is only known to a minute of arc.
  const top = async (id: string, lat: number, lon: number, wide = 32) => { const [x, z] = to(id, lat, lon), at: [number, number][] = []; for (let i = -16; i <= 16; i++) for (let k = -16; k <= 16; k++) at.push([x + i * wide, z + k * wide]); return Math.max(...await ask(id, at)) + by(id).altitude_m; };
  // Published: Steens Mountain 2,967 m (USGS), Jabal Ram 1,734 m.
  const steens = await top('alvord', 42.6365, -118.5768), rum = await top('wadi_rum', 29 + 34.5 / 60, 35.4, 64);
  console.log(`# Steens Mountain ${steens.toFixed(0)} m, Jabal Ram ${rum.toFixed(0)} m`);
  assert.ok(Math.abs(steens - 2967) < 15, `Steens ${steens}`); assert.ok(Math.abs(rum - 1734) < 25, `Ram ${rum}`);
  for (const id of ['kauai', 'alvord', 'wadi_rum']) for (const h of await ask(id, [[0, 0], [100, 0], [0, -150], [-170, 0]])) assert.ok(Math.abs(h) < 1e-6, `${id} ${h}`);
  const [sea, ridge] = await ask('kauai', [[-6000, 0], [9000, -6000]]); assert.ok(Math.abs(sea! + 1.4) < 0.7, `sea ${sea}`); assert.ok(ridge! > 500, `ridge ${ridge}`);
});

test('the ground drawn at a real place is the ground that is flown over', async () => {
  const { terrain } = await vite.ssrLoadModule('/src/terrain.ts') as typeof import('../src/terrain.ts'), { Heights } = await vite.ssrLoadModule('/src/view/terra.ts') as typeof import('../src/view/terra.ts');
  for (const s of kit.sites.filter(s => s.terrain)) {
    const g = new Heights(await terrain(s.terrain!)), { MOUNDS } = await vite.ssrLoadModule('/src/ground.ts') as typeof import('../src/ground.ts'), m = g.mound = MOUNDS.big; let n = 7;
    const rnd = () => (n = (n * 48271) % 2147483647) / 2147483647;
    // Near the pad, where it is levelled, all over the map, and beyond its edge.
    const at = Array.from({ length: 300 }, (_, i): [number, number] => { const wide = [95, 400, 900, 20_400, 22_000][i % 5]!; return [(rnd() * 2 - 1) * wide, (rnd() * 2 - 1) * wide]; });
    const real = await core.land({ latitude_deg: s.latitude_deg, longitude_deg: s.longitude_deg, altitude_m: s.altitude_m + m.high, wind: 'calm', surface: s.surface, terrain: s.terrain, mound: [m.x, m.z, m.spread, m.high] }, at);
    at.forEach(([x, z], i) => assert.ok(Math.abs(g.rise(x, z) - real[i]!) < 0.1, `${s.id} at ${x}, ${z}: ${g.rise(x, z)} drawn, ${real[i]} flown`));
    }
  });

test('on the real sites the pad is raised, in the core as in the picture', async () => {
  const { MOUNDS } = await vite.ssrLoadModule('/src/ground.ts') as typeof import('../src/ground.ts');
  for (const [preset, m] of [['first_flight', MOUNDS.small], ['meridian', MOUNDS.big]] as const) {
    const s = new shop.Store(core, { ...shop.fromPreset(preset), site: 'kauai' }); await s.refresh();
    const site = flight.request({ store: s, core } as never).site, h = await core.land(site, [[0, 0], [m.x - 1, 0], [m.x + m.spread / 2, 0], [0, 150], [-6000, 0]]);
    [0, 0, -m.high / 2, -m.high, -m.high - 1.5].forEach((want, i) => assert.ok(Math.abs(h[i]! - want) < 0.15, `${preset} ${i}: ${h[i]}`));
  }
});

test('own code: kept with the rocket, mistakes named by line, and it flies', async () => {
  const rules = await vite.ssrLoadModule('/src/rules.ts') as typeof import('../src/rules.ts');
  for (const x of rules.codeExamples) await core.code(x.code);
  await assert.rejects(core.code('a = 1\nb = c'), /line 2.*nothing is called "c"/);
  const s = new shop.Store(core, shop.fromPreset('hybrid_hauler')); await s.refresh();
  const code = 'if speed > 100\n  shutdown\nend\nif since_top > 2\n  end_flight\nend';
  const d = shop.readDesign(JSON.stringify({ ...s.design, program: { code } }))!; assert.equal(d.program!.code, code);
  await s.edit('test', x => { x.program = d.program; });
  const t = (await flight.flyTest({ store: s, core } as never, () => true))!;
  assert.ok(Math.abs(t.end.max_speed_m_s - 100) < 2, `${t.end.max_speed_m_s}`); assert.equal(t.landed, null);
});

test('air tables with the engines on, and with a row for each angle', async () => {
  const t = await vite.ssrLoadModule('/src/tables.ts') as typeof import('../src/tables.ts');
  const a = t.readAir('Mach,Alpha,CD,CD Power-Off,CD Power-On,CN,CN Potential,CP\n0.5,0,0.4,0.4,0.35,0,0,100\n0.5,2,0.45,0.45,0.4,0.4,0.4,101\n1,0,0.6,0.6,0.5,0,0,102\n1,2,0.65,0.65,0.55,0.5,0.5,103');
  assert.deepEqual([a.drag, a.drag_on], [[[0.5, 0.4], [1, 0.6]], [[0.5, 0.35], [1, 0.5]]]);
  assert.ok(Math.abs(a.lift![0]![1] - 0.2 * 180 / Math.PI) < 1e-9 && Math.abs(a.lift![0]![2] - 2.5654) < 1e-9);
  assert.deepEqual(t.readAir(t.airText(a)).drag_on, a.drag_on);
  const s = new shop.Store(core, shop.fromPreset('first_flight')); await s.refresh();
  const top = async (air: object) => { await s.edit('test', d => { d.build.air = air; }); assert.deepEqual(s.facts.problems, []); return (await flight.flyTest({ store: s, core } as never, () => true))!.end.apogee_m; };
  const off = await top({ drag: [[0, 0.5], [2, 0.5]] }), on = await top({ drag: [[0, 0.5], [2, 0.5]], drag_on: [[0, 0.3], [2, 0.3]] }); assert.ok(on > off + 50, `${on} ${off}`);
  assert.deepEqual(shop.readDesign(JSON.stringify(s.design))!.build.air!.drag_on, [[0, 0.3], [2, 0.3]]);
});

test('motors: looked up by name, or made up from it', async () => {
  const m = await vite.ssrLoadModule('/src/motor.ts') as typeof import('../src/motor.ts');
  // Answers written after the public description of the collection's interface. The tests do not call the real one; `npm run motors` does.
  const asked: { url: string; q: Record<string, unknown> }[] = [];
  const ask = (async (url: string, init: RequestInit) => {
    const q = JSON.parse(String(init.body)); asked.push({ url, q });
    const results = url.endsWith('search.json') ? [{ motorId: 'abc', manufacturerAbbrev: 'Maker', designation: 'K550W', commonName: 'K550', impulseClass: 'K', diameter: 54, length: 410, avgThrustN: 550, totImpulseNs: 1539, propWeightG: 890, totalWeightG: 1487, nozzleExitDiameter: 31.75 }, { motorId: 'bad' }]
      : [{ motorId: 'abc', source: 'user', samples: [{ time: 0.1, thrust: 1 }, { time: 1, thrust: 0 }] }, { motorId: 'abc', source: 'cert', samples: [{ time: 0.05, thrust: 600 }, { time: 2, thrust: 550 }, { time: 2.8, thrust: 0 }] }];
    return new Response(JSON.stringify({ results }));
  }) as never;
  const found = await m.searchMotors('k550', ask); assert.equal(found.length, 1); assert.equal(asked[0]!.q.commonName, 'K550');
  const got = await m.fetchMotor(found[0]!, ask); assert.deepEqual(got.curve, [[0, 0], [0.05, 600], [2, 550], [2.8, 0]]); assert.deepEqual([got.diameter_m, got.propellant_kg, got.exit_m], [0.054, 0.89, 0.03175]);
  await assert.rejects(m.searchMotors('K550', (async () => { throw new Error('no net'); }) as never), /cannot be reached/);
  for (const name of ['A8', 'D12', 'G80', 'J350', 'K550W', 'M1939', 'O8000']) { const x = m.fromName(name)!; assert.ok(x.guessed && x.length_m >= 2 * x.diameter_m && x.length_m < 25 * x.diameter_m, `${name} ${x.diameter_m} ${x.length_m}`); }
  assert.equal(m.fromName('big one'), null);
});
