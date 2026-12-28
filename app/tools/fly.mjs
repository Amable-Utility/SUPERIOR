// Flies a design without the game's window. `node tools/fly.mjs <design.json | design.ork | name of a ready-made rocket> [motor.eng ...] [options]`
// Options: --csv <file>  every value of the flight as a table, or of every flight with --many
//          --many <n>    this many flights with small differences     --seed <n>  another number, other differences
//          --wind calm|light|jet_stream   --gusts none|light|moderate|severe   --rail <degrees>  90 is straight up
//          --ork <file>  save the design for OpenRocket               --json      results as JSON
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const args = process.argv.slice(2), files = [], opt = {};
for (let i = 0; i < args.length; i++) if (args[i] === '--json') opt.json = true; else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i]; else files.push(args[i]);
const root = fileURLToPath(new URL('..', import.meta.url));
if (!files.length || args.some((a, i) => a.startsWith('--') && a !== '--json' && args[i + 1] === undefined)) { console.log((await readFile(fileURLToPath(import.meta.url), 'utf8')).split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n')); process.exit(files.length ? 1 : 0); }
const vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
let bad = 0;
try {
  const load = p => vite.ssrLoadModule(p), [{ startEngine }, { Core }, shop, ork, motor, { request }, { Flight }, many, { presets }] = await Promise.all(['engine', 'core', 'store', 'ork', 'motor', 'flight', 'record', 'spread', 'kit'].map(m => load(`/src/${m}.ts`)));
  const ask = await startEngine('data:application/wasm;base64,' + (await readFile(`${root}../target/wasm32-unknown-unknown/release/superior_bridge.wasm`)).toString('base64')), core = new Core(async q => ask(q));
  const motors = []; for (const f of files.slice(1)) motors.push(...motor.readMotors(await readFile(f, 'utf8')));
  let design; const said = [], [name] = files;
  if (/\.json$/i.test(name)) { design = shop.readDesign(await readFile(name, 'utf8')); if (!design) throw new Error('This is not a design saved by Superior.'); }
  else if (/\.\w+$/.test(name)) { const o = await ork.readOrk(new Uint8Array(await readFile(name)), motors); said.push(...o.said); design = { ...shop.emptyDesign(), name: o.name, build: o.build, own: o.own, rail_elevation_deg: o.elevation ?? 86, azimuth_deg: o.azimuth ?? 90 }; }
  else if (presets.some(p => p.id === name)) design = shop.fromPreset(name);
  else throw new Error(`There is no file or ready-made rocket called ${name}. Ready-made: ${presets.map(p => p.id).join(', ')}`);
  if (opt.wind) design.wind = opt.wind; if (opt.gusts) design.gusts = opt.gusts; if (opt.rail) design.rail_elevation_deg = Number(opt.rail);
  const store = new shop.Store(core, design); await store.refresh();
  if (store.facts.problems.length) throw new Error(`This rocket is not ready:\n- ${store.facts.problems.join('\n- ')}`);
  if (store.facts.steers && !design.path) store.design.path = (await core.estimate({ build: store.design.build, site: request({ store }).site, azimuth_deg: store.design.azimuth_deg, goal: store.design.goal, limit_g: store.design.limit_g })).path;
  if (opt.ork) { const w = await ork.writeOrk(store.design, store.facts.layout, store.facts.weights); await writeFile(opt.ork, new Uint8Array(await w.blob.arrayBuffer())); said.push(...w.said); }
  const q = request({ store }), out = { name: store.design.name, weight_kg: store.facts.report.volume.total_kg, length_m: store.facts.layout.length_m, stability_widths: store.facts.report.firing_order[0].static_margin_cal, said };
  if (opt.many) {
    const n = Math.min(10_000, Math.max(1, Math.round(Number(opt.many)))), spreads = many.kinds.filter(k => k.on).map(k => ({ what: k.id, size: k.size / k.times, shape: 'normal' })), trials = [];
    for (let i = 0; i < n; i += 5) trials.push(...await core.spread({ ...q, spreads, seed: Number(opt.seed ?? 1), total: n, from: i, count: Math.min(5, n - i) }));
    if (opt.csv) await writeFile(opt.csv, many.manyCsv(trials));
    out.flights = n; out.results = Object.fromEntries(many.results.map(r => [r.id, { name: r.name, unit: r.unit, ...many.stats(trials.map(r.of).filter(x => x !== null)) }]));
  } else {
    const f = new Flight(store.design.name); let l = await core.launch('live', q); f.add(l); await core.command('live', { type: 'ignite' });
    for (let i = 0; i < 400_000 && !l.finished && !l.bodies[0].down && !l.events.some(e => e.type === 'no_liftoff') && l.time_s < 21600; i++) { l = await core.run('live', l.time_s < 60 ? 0.04 : 0.5); f.add(l); }
    if (opt.csv) await writeFile(opt.csv, f.csv());
    out.time_s = l.time_s; out.summary = l.summary; out.in_orbit = l.in_orbit; out.events = f.marks;
  }
  if (opt.json) console.log(JSON.stringify(out, null, 1));
  else {
    const n = (x, d = 1) => Number(x).toLocaleString('en', { maximumFractionDigits: d });
    console.log(`${out.name}: ${n(out.weight_kg, 2)} kg, ${n(out.length_m, 3)} m, stability ${n(out.stability_widths, 2)} widths`); for (const t of said) console.log(`  ${t}`);
    if (out.results) { console.log(`${out.flights} flights: average, and the range that holds 90 of 100`); for (const r of Object.values(out.results)) if (Number.isFinite(r.mean)) console.log(`  ${r.name}: ${n(r.mean, 2)} ${r.unit}, ${n(r.low, 2)} to ${n(r.high, 2)}`); }
    else { const s = out.summary; console.log(`Highest ${n(s.apogee_m)} m, fastest ${n(s.max_speed_m_s)} m/s (Mach ${n(s.max_mach, 2)}), most felt ${n(s.max_felt_acceleration_m_s2 / 9.80665)} g`); for (const e of out.events) console.log(`  ${n(e.time_s, 1)} s  ${e.name}`); if (s.touchdown_speed_m_s) console.log(`Lands at ${n(s.touchdown_speed_m_s)} m/s`); if (s.max_flutter) console.log(`Fins reach ${n(s.max_flutter * 100, 0)}% of the speed where they may shake`); }
  }
} catch (e) { console.error(e.message); bad = 1; }
await vite.close(); process.exit(bad);
