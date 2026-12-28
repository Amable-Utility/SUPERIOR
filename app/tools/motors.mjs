// Asks the real motor collection for a few motors, to see that the search still fits its answers. `npm run motors [name...]`
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { searchMotors, fetchMotor } = await vite.ssrLoadModule('/src/motor.ts');
const names = process.argv.slice(2); let bad = 0;
await Promise.all((names.length ? names : ['A8', 'D12', 'H128W', 'K550', 'M1939', 'O8000']).map(async name => {
  try {
    const found = await searchMotors(name), f = found[0]; if (!f) { console.log(name, 'not found'); return; }
    const m = await fetchMotor(f), sum = m.curve.slice(1).reduce((a, [t, x], i) => a + (t - m.curve[i][0]) * (x + m.curve[i][1]) / 2, 0);
    console.log(`${name}: ${found.length} found, ${m.maker} ${m.name}, ${m.curve.length} points, ${sum.toFixed(1)} N s by its curve, ${f.push_ns.toFixed(1)} by its certificate, mouth ${m.exit_m ?? 'unknown'}`);
  } catch (e) { bad++; console.log(name, String(e.message)); }
}));
await vite.close(); process.exit(bad ? 1 : 0);
