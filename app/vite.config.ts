import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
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

/** Everything in one page that opens with a double click: no server, no network. `vite build --mode one` writes it to release/out.
 * All files stand one after the other in a packed block at the end of the page, and are unpacked into addresses of their own. */
const oneFile = (): Plugin => ({
  name: 'one-file',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = Object.entries(bundle).filter(([n]) => !n.endsWith('.html') && !n.endsWith('.css')), page = bundle['index.html'];
    if (page?.type !== 'asset') throw new Error('no page');
    const kinds: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm', json: 'application/json', webp: 'image/webp', jpg: 'image/jpeg', glb: 'model/gltf-binary' };
    // Nothing to load ahead, and browsers take only plain threads from a page on disk.
    let threads = 0; const plain = (code: string, entry: boolean) => entry ? code.replace(/__VITE_PRELOAD__\w*/g, 'void 0').replace(/(new Worker\([^;]{0,160}?),\{type:`module`\}/g, (_, x: string) => (threads++, x)) : code;
    let at = 0; const parts: Buffer[] = [], list: [string, string, number, number][] = [];
    for (const [name, f] of files) {
      const data = Buffer.from(f.type === 'chunk' ? plain(f.code, f.isEntry) : f.source as Uint8Array); parts.push(data);
      list.push([name, kinds[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream', at, data.length]); at += data.length;
    }
    if (!threads) throw new Error('the thread of the flight core was not found');
    const start = files.find(([, f]) => f.type === 'chunk' && f.isEntry)![0], css = Object.values(bundle).map(f => f.type === 'asset' && f.fileName.endsWith('.css') ? String(f.source instanceof Uint8Array ? Buffer.from(f.source) : f.source) : '').join('');
    const font = (part: string, weight: number, range: string) => `@font-face{font-family:Barlow;font-weight:${weight};font-display:swap;unicode-range:${range};src:url(data:font/woff2;base64,${readFileSync(`${repo}app/release/font/barlow-${part}-${weight}-normal.woff2`).toString('base64')}) format('woff2')}`;
    const fonts = [400, 500].flatMap(w => [font('latin-ext', w, 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'), font('latin', w, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD')]).join('');
    const unpack = `(async()=>{const say=t=>{document.getElementById('boot-text').textContent=t};try{const box=document.getElementById('pack'),text=atob(box.textContent.trim());box.remove();const packed=new Uint8Array(text.length);for(let i=0;i<text.length;i++)packed[i]=text.charCodeAt(i);const all=await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),at=new Map(${JSON.stringify(list)}.map(([n,type,from,size])=>[n,URL.createObjectURL(new Blob([new Uint8Array(all,from,size)],{type}))]));window.fileAt=n=>{const u=at.get(n);if(!u)throw new Error('missing file: '+n);return u};const s=document.createElement('script');s.type='module';s.src=fileAt(${JSON.stringify(start)});s.onerror=()=>say('This browser could not start the game. Try a current Chrome, Edge or Firefox.');document.head.append(s)}catch(e){console.error(e);say('This browser is too old for the game. Try a current Chrome, Edge or Firefox.')}})()`;
    // Functions as replacements: a plain text would have its $ signs read as commands.
    page.source = String(page.source)
      .replace(/<link[^>]*(?:fonts\.g|stylesheet)[^>]*>\s*/g, '').replace(/<script type="module"[^>]*><\/script>\s*/g, '').replace(/<meta name="claude:search"[^>]*>\s*/, '')
      .replace('</head>', () => `<style>${fonts}${css}</style>\n</head>`)
      .replace('</body>', () => `<script type="text/plain" id="pack">${gzipSync(Buffer.concat(parts), { level: 9 }).toString('base64')}</script>\n<script>${unpack}</script>\n</body>`);
    page.fileName = 'SUPERIOR.html'; for (const n of Object.keys(bundle)) if (n !== 'index.html') delete bundle[n];
  },
});

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [core(), mode === 'one' ? oneFile() : models()],
  resolve: { alias: [{ find: '@assets', replacement: `${repo}assets` }, { find: /^@core-wasm/, replacement: process.env.CORE_WASM ?? built }] },
  worker: { format: mode === 'one' ? 'iife' as const : 'es' as const },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: mode === 'one' ? 1e5 : 1500, ...(mode === 'one' && { outDir: 'release/out', emptyOutDir: true, rollupOptions: { output: { codeSplitting: false } } }) },
  ...(mode === 'one' && { experimental: { renderBuiltUrl: (name: string, { hostType }: { hostType: string }) => hostType === 'js' ? { runtime: `window.fileAt(${JSON.stringify(name)})` } : { relative: true } } }),
  // Models and the core live outside this folder.
  server: { fs: { strict: false } },
}));
