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
  const ask = await startEngine('data:application/wasm;base64,' + (await readFile(file)).toString('base64'));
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

test('damaged designs are refused or repaired', () => {
  for (const bad of ['', 'x', '{}', '[]', 'null', '{"build":{"stages":[]}}', '{"build":{"stages":[{"stack":["nonsense"]}]}}']) assert.equal(shop.readDesign(bad), null, bad);
  const d = { ...shop.fromPreset('saturn_v'), site: 'moon', wind: 3, path: { points: 'x' }, densities: { steel: 'heavy' }, goal: null };
  const r = shop.readDesign(JSON.stringify(d))!;
  assert.equal(r.site, 'lc_39a'); assert.equal(r.wind, 'light'); assert.equal(r.path, null); assert.deepEqual(r.densities, {}); assert.equal(r.goal.aim, 'orbit');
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
