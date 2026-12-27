// Proves the browser (WASM) and native builds give bit-identical results.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cargo = (...args) => execFileSync('cargo', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

cargo('build', '--release', '-p', 'superior-core', '--example', 'fingerprint', '--target', 'wasm32-unknown-unknown');
const wasm = readFileSync(`${root}/target/wasm32-unknown-unknown/release/examples/fingerprint.wasm`);
const { instance } = await WebAssembly.instantiate(wasm);
const browser = BigInt.asUintN(64, instance.exports.fingerprint()).toString(16);

const out = cargo('test', '--release', '-p', 'superior-core', '--test', 'environment', 'fingerprint', '--', '--nocapture');
const native = out.match(/fingerprint=([0-9a-f]+)/)?.[1];

console.log(`browser ${browser}\nnative  ${native}`);
if (browser !== native) { console.error('Results differ'); process.exit(1); }
