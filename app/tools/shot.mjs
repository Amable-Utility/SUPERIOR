// Opens the built app in a browser and photographs its screens. `node tools/shot.mjs <out folder> [width height] step...`
// Starts on the Build screen, unless the first step is `menu` or `go:drone`.
// Steps: drone:<s>,<throttle>,<yaw>,<pitch>,<roll> (keeps the sticks there and flies on), preset:<id>, go:<screen>, click:<text>, wait:<s>, fly:<s of flight>, cam:<chase|ground|onboard>, shot:<name>, open:<design or motor file>, eval:<js>
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = createServer(async (q, a) => {
  const p = new URL(q.url, 'http://x').pathname;
  try { const b = await readFile(join(dist, p === '/' ? 'index.html' : p)); a.writeHead(200, { 'content-type': types[extname(p) || '.html'] ?? 'application/octet-stream' }).end(b); } catch { a.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const [out, ...rest] = process.argv.slice(2), size = /^\d+$/.test(rest[0]) ? [Number(rest.shift()), Number(rest.shift())] : [1280, 800];
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
page.on('pageerror', e => { console.log('ERROR', e.stack ?? e.message); process.exit(1); });
page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver|swiftshader/i.test(m.text())) console.log(m.type(), m.text().slice(0, 1500)); });
await page.goto(`http://127.0.0.1:${server.address().port}/?test`);
await page.waitForFunction(() => document.getElementById('boot').hidden || document.getElementById('boot').classList.contains('bad'), null, { timeout: 40000 });
const t0 = Date.now();
if (!['menu', 'go:drone'].includes(rest[0])) await page.evaluate(() => app.go('build'));
await page.evaluate(() => { app.view.held = true; });
for (const s of rest) {
  console.log(((Date.now() - t0) / 1000).toFixed(1) + ' s', s.slice(0, 60));
  const [k, ...v] = s.split(':'), x = v.join(':');
  if (k === 'go') await page.evaluate(m => app.go(m), x);
  if (k === 'click') await page.evaluate(t => { const b = [...document.querySelectorAll('button, summary')].find(b => b.offsetParent && b.textContent.trim() === t); if (!b || b.disabled) throw new Error('no button ' + t); b.click(); }, x);
  if (k === 'preset') { await page.evaluate(() => document.querySelector('.rockets').click()); await page.locator('.presets button', { hasText: x }).first().click(); await page.waitForTimeout(2500); }
  if (k === 'wait') await page.waitForTimeout(Number(x) * 1000);
  if (k === 'drone') { const [sec, t = 0, y = 0, p = 0, r = 0] = x.split(',').map(Number); console.log(await page.evaluate(async ([sec, axes]) => {
    const pad = { id: 'Wireless Controller (054c)', mapping: 'standard', connected: true, axes, buttons: Array.from({ length: 17 }, () => ({ pressed: false })) }; navigator.getGamepads = () => [pad];
    for (let i = 0; i < sec * 30; i++) { app.view.advance(1 / 30); await new Promise(r => setTimeout(r, 2)); }
    const l = app.view.flyer; return `${l.phase} height ${l.height_m.toFixed(1)} speed ${l.speed_m_s.toFixed(1)} heading ${l.heading_deg.toFixed(0)}`;
  }, [sec, [y, -t, r, -p]])); }
  if (k === 'cam') await page.evaluate(m => app.view.setMode(m), x);
  // Runs the flight's clock without drawing, then lets one picture be drawn.
  if (k === 'fly') console.log('T+' + await page.evaluate(async until => {
    const state = () => document.getElementById('fly').dataset.state, now = () => app.view.moment?.time_s ?? -1;
    for (let i = 0; i < 60000 && state() !== 'done' && !(state() === 'fly' && now() >= until); i++) { app.view.advance(1 / 30); await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); }
    return now().toFixed(1) + ' ' + state();
  }, Number(x)));
  // Press the mouse and pull it through points given as shares of an element: drag:<selector>|x,y|x,y…
  if (k === 'drag') {
    const [sel, ...pts] = x.split('|'), b = await page.locator(sel).boundingBox();
    for (const [i, p] of pts.entries()) {
      const [px, py] = p.split(',').map(Number);
      await page.mouse.move(b.x + (px <= 1 ? px * b.width : px), b.y + (py <= 1 ? py * b.height : py), { steps: i ? 6 : 1 });
      if (!i) await page.mouse.down();
    }
    await page.mouse.up();
  }
  if (k === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
  if (k === 'open') { await page.locator('#menu input[type=file], dialog input[accept*=ork]').first().setInputFiles(x.split('|')); await page.waitForTimeout(1500); }
  if (k === 'eval') console.log(await page.evaluate(x));
  if (k === 'shot') await page.evaluate(async () => { for (let i = 0; i < 9; i++) app.view.paint(); });
  if (k === 'shot') { await page.evaluate(() => { const v = app.view; v.dist = v.wantDist; v.look = v.wantLook; v.arrange(); v.renderer.toneMappingExposure = v.light.exposure; v.arrange(); app.view.paint(); }); await page.screenshot({ path: join(out, x + '.png') }); console.log('shot', x); }
}
await browser.close(); server.close();
