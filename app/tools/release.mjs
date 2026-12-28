// Makes the game that can be handed to anyone: one page that opens with a double click, a short guide and the licences,
// in release/out/SUPERIOR.zip. Run it with `npm run release`.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, gunzipSync } from 'node:zlib';

const app = fileURLToPath(new URL('..', import.meta.url)), out = `${app}release/out/`;
execFileSync(process.execPath, [`${app}node_modules/vite/bin/vite.js`, 'build', '--mode', 'one'], { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });

// Notepad on older Windows shows a text without \r as one long line.
const text = name => Buffer.from('\ufeff' + readFileSync(`${app}release/${name}`, 'utf8').replace(/\r?\n/g, '\r\n'));
const files = [['SUPERIOR/SUPERIOR.html', readFileSync(`${out}SUPERIOR.html`)], ...['HOW TO PLAY.txt', 'LICENCES.txt'].map(n => [`SUPERIOR/${n}`, text(n)])];

// Words that players must not find: things the game no longer has. The page is searched packed and unpacked.
const gone = /drone|kestrel|quadcopter/i, page = files[0][1].toString('latin1'), pack = /id="pack">([^<]+)</.exec(page);
if (!pack) throw new Error('the packed files were not found in the page');
for (const [name, words] of [['the page', page.replace(pack[1], '')], ['its packed files', gunzipSync(Buffer.from(pack[1], 'base64')).toString('latin1')], ...files.slice(1).map(([n, d]) => [n, d.toString('utf8')])]) {
  const hit = gone.exec(words); if (hit) throw new Error(`"${hit[0]}" is still in ${name}: …${words.slice(Math.max(0, hit.index - 80), hit.index + 80)}…`);
}

// The zip format, as PKWARE describes it: each file with a short head, then a list of them all.
const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, day = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
const heads = [], list = []; let at = 0;
for (const [name, data] of files) {
  const packed = deflateRawSync(data, { level: 9 }), title = Buffer.from(name), common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(time, 6); common.writeUInt16LE(day, 8);
  common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(title.length, 22);
  const head = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, title, packed]), more = Buffer.alloc(14);
  more.writeUInt32LE(at, 10); list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, more, title])); heads.push(head); at += head.length;
}
const all = Buffer.concat(list), end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1');
end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(all.length, 12); end.writeUInt32LE(at, 16);
writeFileSync(`${out}SUPERIOR.zip`, Buffer.concat([...heads, all, end]));
console.log(`${out}SUPERIOR.zip, ${((at + all.length) / 1e6).toFixed(1)} MB`);
