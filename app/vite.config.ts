import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const repo = fileURLToPath(new URL('..', import.meta.url));
const built = `${repo}target/wasm32-unknown-unknown/release/superior_bridge.wasm`;

/** Compile the flight core first. CORE_WASM points at a ready-made file instead. */
const core = (): Plugin => ({
  name: 'flight-core',
  buildStart() {
    if (process.env.CORE_WASM) return;
    const args = ['build', '--release', '-p', 'superior-bridge', '--target', 'wasm32-unknown-unknown'];
    execFileSync('cargo', args, { cwd: repo, stdio: 'inherit' });
  },
});

/** Write each model as JSON text, for hosts that serve only common web formats. src/view/models.ts reads it back. */
const models = (): Plugin => ({
  name: 'models-as-json',
  apply: 'build',
  generateBundle(_, bundle) {
    for (const [name, f] of Object.entries(bundle)) {
      if (f.type !== 'asset' || !name.endsWith('.glb')) continue;
      this.emitFile({ type: 'asset', fileName: name + '.json', source: JSON.stringify({ format: 'glb in base64', data: Buffer.from(f.source as Uint8Array).toString('base64') }) });
      delete bundle[name];
    }
  },
});

export default defineConfig({
  base: './',
  plugins: [core(), models()],
  resolve: { alias: [{ find: '@assets', replacement: `${repo}assets` }, { find: /^@core-wasm/, replacement: process.env.CORE_WASM ?? built }] },
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  // Models and the core live outside this folder.
  server: { fs: { strict: false } },
});
