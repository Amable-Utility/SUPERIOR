// Renders contact sheets of the assets into docs/previews.
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), repo = join(here, '../..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const three = join(dirname(require.resolve('three')), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary' };
const server = http.createServer((q, a) => {
  const p = normalize(decodeURIComponent(q.url.split('?')[0]));
  const file = p.startsWith('/three/') ? join(three, p.slice(7)) : p.startsWith('/assets/') ? join(repo, p) : join(here, 'scene.html');
  try { a.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file)); }
  catch { a.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));

const P = n => 'parts/' + n, V = n => 'vehicles/' + n, S = n => 'scenery/' + n;
const grid = [['nose_von_karman', 'payload_bay', 'avionics_bay', 'recovery_bay', 'rcs_module', 'body_short', 'body_long', 'interstage'],
  ['tank_fuel', 'tank_oxidizer', 'engine_liquid', 'engine_solid', 'engine_hybrid', 'engine_electric', 'fins_large', 'fins_small']];
// Snap the starter builds together from their files, exactly as the game will.
const starters = ['first_flight', 'hybrid_hauler', 'two_step', 'space_shot'].flatMap((id, i) =>
  JSON.parse(readFileSync(join(repo, 'assets/builds', id + '.json'))).expected.placements.map(p =>
    ({ model: P(p.part), at: [(i - 1.5) * 1.5, p.base_y_m, 0], rot: [0, .5, 0] })));
// A rocket cut open: outside models lose their near half, insides stay. `to` picks a range of heights.
const parts = Object.fromEntries(JSON.parse(readFileSync(join(repo, 'assets/parts/catalogue.json'))).parts.map(p => [p.id, p]));
const opened = (id, at = 0, only) => JSON.parse(readFileSync(join(repo, 'assets/builds', id + '.json'))).expected.placements
  .filter(p => !only || only.includes(p.part)).flatMap(({ part, base_y_m: y }) => {
    const p = parts[part], out = [p.model, ...(p.extra_models ?? [])].map((model, i) =>
      ({ model, at: [at, y + (i ? 0 : p.model_base_m ?? 0), 0], scale: i ? 1 : p.model_scale ?? 1, cut: model.includes('lunar') || p.category === 'escape' ? undefined : 'all' }));
    return p.interior ? [...out, { model: p.interior, at: [at, y, 0], cut: 'marked' }] : out;
  });
const base = (id, part) => JSON.parse(readFileSync(join(repo, 'assets/builds', id + '.json'))).expected.placements.find(p => p.part === part).base_y_m;
const views = {
  inside_saturn: { size: [760, 1500], camera: [40, 62, 240], target: [0, 55, 0], fov: 27, near: 20, far: 900, shadow: 70, items: opened('saturn_v') },
  inside_apollo: { size: [900, 1100], camera: [8, 91.5, 34], target: [0, 90, 0], fov: 30, near: 2, far: 200, shadow: 14, items: opened('saturn_v', 0, ['capsule_apollo', 'service_module', 'adapter_apollo_lander', 'saturn_instrument_unit', 'sivb_tank_fuel']) },
  inside_cabins: { size: [1500, 640], camera: [0, 1.9, 24], target: [0, 1.75, 0], fov: 18, near: 2, far: 80, shadow: 8, items: ['mercury_redstone:capsule_mercury', 'gemini_booster:capsule_gemini', 'saturn_v:capsule_apollo'].flatMap((k, i) => {
    const [id, part] = k.split(':'); return opened(id, 0, [part]).map(o => ({ ...o, at: [[-4.6, -0.6, 4.4][i], o.at[1] - base(id, part), 0] })); }) },
  inside_redstone: { size: [500, 1100], camera: [8, 14, 52], target: [0, 12.6, 0], fov: 29, near: 5, far: 200, shadow: 16, items: opened('mercury_redstone') },
  inside_gemini: { size: [500, 1100], camera: [16, 32, 120], target: [0, 29, 0], fov: 29, near: 10, far: 400, shadow: 34, items: opened('gemini_booster') },
  builds: { size: [1000, 1100], camera: [0, 4.4, 18], target: [0, 4.2, 0], items: starters },
  vehicles: { size: [900, 1100], camera: [0, 4.4, 18], target: [0, 4.2, 0], items: [
    { model: V('solid_matterhorn'), at: [-2.6, 0, 0], rot: [0, .5, 0] }, { model: V('solid_hyak1'), at: [-1.4, 0, 0], rot: [0, .5, 0] }, { model: V('sounding_lv31'), at: [-.1, 0, 0], rot: [0, .5, 0] },
    { model: V('liquid_lv4'), at: [1.5, 0, 0], rot: [0, .5, 0] }] },
  exploded: { size: [600, 1100], camera: [-1.5, 2.2, 11.5], target: [0, .75, 0], items: [
    { model: V('sounding_lv31'), at: [0, 0, 0], rot: [0, 0, 0], explode: .19 }] },
  parts: { camera: [0, 3.2, 9.6], target: [0, 1.65, 0], items: grid.flatMap((row, j) => row.map((n, i) =>
    ({ model: P(n), at: [(i - 3.5) * 1.02, j ? -.35 : 2.35, 0], rot: [n === 'engine_electric' ? -1.9 : 0, .6, 0] }))) },
  earth: { sky: 0x02040a, env: false, sun: 3.4, sunDir: [.75, .45, .8], shadow: 1.6, camera: [2.9, 1.7, 3.9], target: [0, 0, 0], items: [{ model: 'planet/earth', rot: [0, -.35, 0] }] },
  site: { sky: 0xa9c4da, fog: [500, 2600], sun: 3.2, envIntensity: .45, shadow: 45, fov: 38, camera: [24, 7, 34], target: [-3, 5, -6], items: [
    { model: S('terrain_basin') }, { model: S('launch_pad') }, { model: V('liquid_lv4'), at: [0, 1.0, 0], rot: [0, .785, 0] },
    { model: S('hangar'), at: [-26, 0, -18], rot: [0, .9, 0] }, { model: S('ground_station'), at: [12, 0, -14], rot: [0, .4, 0] },
    { model: S('windsock'), at: [9, 0, 6] }, { model: S('tree'), at: [-14, 0, 6] }, { model: S('tree'), at: [-17, 0, 3], scale: .8 },
    { model: S('shrub'), at: [10, 0, 14], scale: 1.6 }, { model: S('shrub'), at: [3, 0, 17], scale: 1.2 }, { model: S('rock'), at: [14, 0, 11], scale: 1.1 },
    { model: S('cloud'), at: [-260, 190, -700] }, { model: S('cloud'), at: [120, 240, -900], scale: 1.3 }] },
  recovery: { sky: 0xa9c4da, camera: [0, 2.6, 12], target: [0, 2.5, 0], items: [
    { model: 'recovery/parachute_drogue', at: [-1.8, 1.2, 0] }, { model: 'recovery/parachute_main', at: [1.2, 0, 0] }] },
};
const out = join(repo, 'docs/previews'); mkdirSync(out, { recursive: true });
const only = process.argv.slice(2), browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 2 });
page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction('window.ready');
for (const [name, v] of Object.entries(views)) {
  if (only.length && !only.includes(name)) continue;
  const [width, height] = v.size ?? [1200, 750];
  await page.setViewportSize({ width, height });
  await page.evaluate(v => window.draw(v), v);
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 82, type: 'jpeg' });
  console.log('rendered', name);
}
await browser.close(); server.close();
