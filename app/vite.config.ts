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

export default defineConfig({
  base: './',
  plugins: [core()],
  resolve: { alias: [{ find: '@assets', replacement: `${repo}assets` }, { find: /^@core-wasm/, replacement: process.env.CORE_WASM ?? built }] },
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  // Models and the core live outside this folder.
  server: { fs: { strict: false } },
});
