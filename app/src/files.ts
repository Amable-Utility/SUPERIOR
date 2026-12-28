// Just enough XML and ZIP to read and write the files of other rocket programs.

export interface Node { tag: string; at: Record<string, string>; kids: Node[]; text: string }
const marks: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (t: string) => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, x, name) => { const n = d ? Number(d) : x ? parseInt(x, 16) : NaN; return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : marks[name] ?? all; });
export const xmlText = (t: unknown) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '');

/** Elements, attributes and text. Nothing outside the file is ever looked up. */
export function readXml(text: string): Node {
  const top: Node = { tag: '', at: {}, kids: [], text: '' }, open = [top], re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of text.matchAll(re)) {
    const here = open.at(-1)!;
    if (m[1] !== undefined) here.text += m[1]; else if (m[6] !== undefined) here.text += plain(m[6]);
    else if (m[2]) { if (here.tag !== m[2] || open.length < 2) throw new Error('This file is damaged.'); here.text = here.text.trim(); open.pop(); }
    else if (m[3]) {
      const n: Node = { tag: m[3], at: {}, kids: [], text: '' }; for (const a of m[4]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.at[a[1]!] = plain(a[2] ?? a[3] ?? '');
      here.kids.push(n); if (!m[5]) open.push(n); if (open.length > 200) throw new Error('This file is damaged.');
    }
  }
  if (open.length !== 1 || !top.kids[0]) throw new Error('This file is damaged or not complete.');
  return top.kids[0];
}
export const kid = (n: Node | undefined, tag: string) => n?.kids.find(k => k.tag === tag);
export const all = (n: Node, tag: string): Node[] => n.kids.flatMap(k => [...(k.tag === tag ? [k] : []), ...all(k, tag)]);

const MOST = 60_000_000;
const through = async (b: Uint8Array, how: CompressionStream | DecompressionStream) => {
  const out: Uint8Array[] = []; let n = 0; const r = new Blob([b as BlobPart]).stream().pipeThrough(how as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > MOST) { void r.cancel(); throw new Error('This file is too large.'); } out.push(value); }
  const all = new Uint8Array(n); let at = 0; for (const x of out) { all.set(x, at); at += x.length; } return all;
};
/** The files inside a ZIP. A file that is not packed is returned as it is, and a .gz unpacked, both under no name. */
export async function unzip(b: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (b[0] === 0x1f && b[1] === 0x8b) return new Map([['', await through(b, new DecompressionStream('gzip'))]]);
  if (b[0] !== 0x50 || b[1] !== 0x4b) return new Map([['', b]]);
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength); let end = b.length - 22; while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This file is damaged.');
  const out = new Map<string, Uint8Array>(); let p = d.getUint32(end + 16, true);
  for (let i = d.getUint16(end + 10, true); i > 0; i--) {
    if (d.getUint32(p, true) !== 0x02014b50) throw new Error('This file is damaged.');
    const how = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), long = d.getUint16(p + 28, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + long)), at = d.getUint32(p + 42, true);
    p += 46 + long + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    if (name.endsWith('/') || !/\.(ork|rse|eng|xml)$/i.test(name) || out.size > 200) continue;
    const from = at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), raw = b.subarray(from, from + size);
    if (how !== 0 && how !== 8) throw new Error('This file is packed in a way that cannot be read here.');
    out.set(name, how ? await through(raw, new DecompressionStream('deflate-raw')) : raw);
  }
  return out;
}

const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export async function zip(files: [string, string][]): Promise<Blob> {
  const parts: Uint8Array[] = [], list: Uint8Array[] = []; let at = 0;
  for (const [name, text] of files) {
    const raw = new TextEncoder().encode(text), n = new TextEncoder().encode(name), body = await through(raw, new CompressionStream('deflate-raw')), sum = crc(raw);
    const head = (long: number, sign: number, shift: number) => { const h = new Uint8Array(long + n.length), d = new DataView(h.buffer); d.setUint32(0, sign, true); if (shift) d.setUint16(4, 20, true); d.setUint16(4 + shift, 20, true); d.setUint16(6 + shift, 0x800, true); d.setUint16(8 + shift, 8, true); d.setUint16(12 + shift, 0x21, true); d.setUint32(14 + shift, sum, true); d.setUint32(18 + shift, body.length, true); d.setUint32(22 + shift, raw.length, true); d.setUint16(26 + shift, n.length, true); h.set(n, long); return h; };
    const local = head(30, 0x04034b50, 0), entry = head(46, 0x02014b50, 2); new DataView(entry.buffer).setUint32(42, at, true);
    parts.push(local, body); list.push(entry); at += local.length + body.length;
  }
  const end = new DataView(new ArrayBuffer(22)), size = list.reduce((a, x) => a + x.length, 0); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...list, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/zip' });
}
