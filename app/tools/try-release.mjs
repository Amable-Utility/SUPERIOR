// Opens release/out/SUPERIOR.html from disk with the network off, picks a ready-made rocket, launches it and checks that it climbs.
// Needs Playwright with Chromium: `NODE_PATH=$(npm root -g) node tools/try-release.mjs [folder for pictures]`.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], bad = [], asked = [];
const page = fileURLToPath(new URL('../release/out/SUPERIOR.html', import.meta.url)), start = Date.now(), say = t => console.log(((Date.now() - start) / 1000).toFixed(1) + ' s', t);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const p = await (await browser.newContext({ viewport: { width: 1000, height: 640 }, offline: true })).newPage(), shot = n => folder && p.screenshot({ path: `${folder}/${n}.png` });
  p.on('pageerror', e => bad.push(String(e))); p.on('console', m => { if (m.type() === 'error') bad.push(m.text().slice(0, 300)); });
  p.on('request', r => { if (!/^(blob|data|file):/.test(r.url())) asked.push(r.url()); });
  const press = async name => { await p.getByRole('button', { name }).locator('visible=true').first().click({ timeout: 40_000 }); say(`pressed ${name}`); };
  await p.goto(pathToFileURL(page).href + '?test'); await p.locator('#menu-screen button').first().waitFor({ timeout: 40_000 }); say('menu'); await shot('menu');
  if (!p.workers().length) bad.push('the flight core has no thread of its own');
  await press(/^Rocket test/); await press(/^Rockets$/); await p.waitForTimeout(500); await shot('rockets');
  await press(/First Flight/i); await p.keyboard.press('Escape'); await press(/^Fly$/); await p.locator('#fly button.primary:enabled', { hasText: 'Launch' }).waitFor({ timeout: 60_000 }); await shot('pad');
  await press(/^Launch$/); await p.waitForFunction(() => window.app.view.moment?.height_m > 50, null, { timeout: 120_000, polling: 500 }); await shot('flight'); say(`in the air at ${await p.evaluate(() => Math.round(window.app.view.moment.height_m))} m`);
} catch (e) { bad.push(String(e).slice(0, 400)); }
await browser.close(); if (asked.length) bad.push(`asked the network for ${asked[0]}`);
console.log(bad.length ? `FAILED\n${bad.join('\n')}` : 'It works offline from one file.'); process.exit(bad.length ? 1 : 0);
