// Pictures for the cliff coast, painted in code once: the pad's slabs and sides, the road, and crowns of trees.
import * as THREE from 'three';
import { dice } from '../field.ts';

function sheet(w: number, h: number, draw: (x: CanvasRenderingContext2D, rnd: () => number) => void, seed: number, repeat = false): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!, dice(seed));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
/** A soft round blot, ragged at its edge. */
function blot(x: CanvasRenderingContext2D, rnd: () => number, px: number, py: number, r: number, color: string) {
  x.fillStyle = color; for (let i = 0; i < 14; i++) { x.beginPath(); x.ellipse(px + (rnd() - 0.5) * r, py + (rnd() - 0.5) * r, r * (0.25 + rnd() * 0.55), r * (0.2 + rnd() * 0.45), rnd() * 3, 0, 7); x.fill(); }
}
/** A crack that wanders. */
function crack(x: CanvasRenderingContext2D, rnd: () => number, px: number, py: number, long: number, color: string, width: number) {
  x.strokeStyle = color; x.lineWidth = width; x.beginPath(); x.moveTo(px, py); let a = rnd() * 7;
  for (let i = 0; i < long / 8; i++) { a += (rnd() - 0.5) * 1.3; px += Math.cos(a) * 8; py += Math.sin(a) * 8; x.lineTo(px, py); }
  x.stroke();
}
function grain(x: CanvasRenderingContext2D, rnd: () => number, w: number, h: number, n: number) {
  for (let i = 0; i < n; i++) { x.fillStyle = rnd() < 0.5 ? `rgba(20,18,14,${rnd() * 0.22})` : `rgba(255,250,235,${rnd() * 0.16})`; x.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.5, 1 + rnd() * 2.5); }
}

/** The pad's top seen from above, `wide` by `deep` metres across the whole picture. */
export const padTop = (wide: number, deep: number) => sheet(1024, 1024, (x, rnd) => {
  const sx = 1024 / wide, sz = 1024 / deep, slab = Math.max(3, wide / 20);
  x.fillStyle = '#8d877b'; x.fillRect(0, 0, 1024, 1024);
  // Each slab was poured on its own day.
  for (let a = 0; a * slab < wide; a++) for (let b = 0; b * slab < deep; b++) { const l = rnd(); x.fillStyle = l < 0.5 ? `rgba(40,36,28,${(0.5 - l) * 0.34})` : `rgba(235,228,205,${(l - 0.5) * 0.3})`; x.fillRect(a * slab * sx, b * slab * sz, slab * sx, slab * sz); }
  grain(x, rnd, 1024, 1024, 26_000);
  for (let i = 0; i < 90; i++) blot(x, rnd, rnd() * 1024, rnd() * 1024, 6 + rnd() * 46, `rgba(48,40,28,${0.025 + rnd() * 0.05})`);
  for (let i = 0; i < 46; i++) crack(x, rnd, rnd() * 1024, rnd() * 1024, 30 + rnd() * 130, 'rgba(36,32,26,0.55)', 1.2);
  // Burnt black and brown around the middle, more along the way the flames leave.
  for (let i = 0; i < 260; i++) { const r = rnd() ** 1.6 * 0.3, a = rnd() * 7; blot(x, rnd, 512 + Math.cos(a) * r * 1024 * 0.55, 512 + Math.sin(a) * r * 1024 * 1.5, 14 + rnd() * 34, `rgba(${rnd() < 0.3 ? '74,44,24' : '16,14,12'},${0.035 + (0.3 - r) * 0.2})`); }
  // Tracks of the wheels that bring things up.
  for (const at of [0.19, 0.24]) for (let i = 0; i < 520; i++) { x.fillStyle = `rgba(28,26,22,${0.05 + rnd() * 0.09})`; x.fillRect(at * 1024 + (rnd() - 0.5) * 9, rnd() * 1024, 2 + rnd() * 5, 6 + rnd() * 22); }
  // The joints, with a lighter lip.
  for (let a = 0; a * slab <= wide; a++) { x.fillStyle = 'rgba(30,27,22,0.75)'; x.fillRect(a * slab * sx - 1.2, 0, 2.4, 1024); x.fillStyle = 'rgba(255,248,230,0.2)'; x.fillRect(a * slab * sx + 1.2, 0, 1.4, 1024); }
  for (let b = 0; b * slab <= deep; b++) { x.fillStyle = 'rgba(30,27,22,0.75)'; x.fillRect(0, b * slab * sz - 1.2, 1024, 2.4); x.fillStyle = 'rgba(255,248,230,0.2)'; x.fillRect(0, b * slab * sz + 1.2, 1024, 1.4); }
  // Worn and chipped edges, and a painted line inside them.
  for (let i = 0; i < 900; i++) { const t = rnd() * 1024, d = rnd() ** 2 * 26, side = i % 4; blot(x, rnd, side < 2 ? t : side === 2 ? d : 1024 - d, side < 2 ? (side ? 1024 - d : d) : t, 3 + rnd() * 7, `rgba(${rnd() < 0.5 ? '42,37,28' : '186,178,158'},0.12)`); }
  x.strokeStyle = 'rgba(214,160,40,0.6)'; x.lineWidth = 0.35 * sx; x.setLineDash([22, 9]); x.strokeRect(1.8 * sx, 1.8 * sz, 1024 - 3.6 * sx, 1024 - 3.6 * sz);
}, 5);

/** The pad's sides: 24 m along, from the foot to the top. Water has run down and joints run up. */
export const padSide = () => sheet(512, 512, (x, rnd) => {
  x.fillStyle = '#8a8477'; x.fillRect(0, 0, 512, 512); grain(x, rnd, 512, 512, 9000);
  for (let i = 0; i < 90; i++) { const px = rnd() * 512, long = 40 + rnd() ** 2 * 420, g = x.createLinearGradient(0, 0, 0, long), dark = rnd() < 0.7; g.addColorStop(0, `rgba(${dark ? '40,34,22' : '225,218,196'},${0.14 + rnd() * 0.2})`); g.addColorStop(1, 'rgba(40,34,22,0)'); x.fillStyle = g; for (const ox of [-512, 0]) x.fillRect(px + ox, 0, 3 + rnd() * 16, long); }
  // Green and damp at the foot.
  for (let i = 0; i < 260; i++) blot(x, rnd, rnd() * 512, 512 - rnd() ** 2 * 90, 5 + rnd() * 16, `rgba(52,64,30,${0.06 + rnd() * 0.1})`);
  for (let i = 0; i < 14; i++) crack(x, rnd, rnd() * 512, rnd() * 512, 40 + rnd() * 90, 'rgba(36,32,26,0.5)', 1.3);
  x.fillStyle = 'rgba(28,25,20,0.8)'; for (const px of [0, 170, 341]) x.fillRect(px, 0, 4, 512); x.fillRect(0, 254, 512, 3);
  for (let px = 45; px < 512; px += 85) for (const py of [130, 390]) { x.fillStyle = 'rgba(25,22,18,0.7)'; x.beginPath(); x.arc(px, py, 4, 0, 7); x.fill(); }
}, 9, true);

/** A road from side to side, 16 m of it from top to bottom. Its edges crumble into gravel. */
export const roadway = () => sheet(256, 512, (x, rnd) => {
  const gravel = (at: number, spread: number, n: number) => { for (let i = 0; i < n; i++) { const l = 80 + rnd() * 90; x.fillStyle = `rgba(${l},${l * 0.93},${l * 0.78},${0.5 + rnd() * 0.5})`; const d = (rnd() - 0.5) * (rnd() + 0.3) * spread; x.fillRect(at + d, rnd() * 512, 1.5 + rnd() * 3, 1.5 + rnd() * 3); } };
  gravel(22, 44, 2400); gravel(234, 44, 2400);
  x.fillStyle = '#4a4946'; x.fillRect(26, 0, 204, 512); for (let i = 0; i < 9000; i++) { const l = 40 + rnd() * 90; x.fillStyle = `rgba(${l},${l},${l * 0.95},0.5)`; x.fillRect(26 + rnd() * 202, rnd() * 512, 1.5, 1.5); }
  for (const at of [78, 178]) for (let i = 0; i < 130; i++) { x.fillStyle = 'rgba(20,20,20,0.13)'; x.fillRect(at + (rnd() - 0.5) * 22, rnd() * 512, 5 + rnd() * 9, 12 + rnd() * 30); }
  for (let i = 0; i < 6; i++) { x.fillStyle = `rgba(${rnd() < 0.5 ? '26,26,27' : '98,95,88'},0.75)`; x.fillRect(32 + rnd() * 130, rnd() * 470, 20 + rnd() * 60, 14 + rnd() * 40); }
  for (let i = 0; i < 22; i++) crack(x, rnd, 30 + rnd() * 196, rnd() * 512, 20 + rnd() * 70, 'rgba(14,14,14,0.75)', 1.1);
  for (const at of [34, 218]) for (let y = 0; y < 512; y += 4) { x.fillStyle = `rgba(216,212,196,${0.45 + rnd() * 0.5})`; x.fillRect(at, y, 5, 4); }
  for (let y = 0; y < 512; y += 128) for (let k = 0; k < 64; k += 4) { x.fillStyle = `rgba(214,190,120,${0.4 + rnd() * 0.5})`; x.fillRect(125, y + k, 6, 4); }
}, 13, true);

/** Two crowns side by side, a broad tree and a fir, made of leaves with sky between them. */
export const crowns = () => sheet(512, 256, (x, rnd) => {
  const leaf = (px: number, py: number, a: number, b: number, l: number) => { x.fillStyle = `hsl(${76 + rnd() * 30} ${34 + rnd() * 18}% ${l}%)`; x.beginPath(); x.ellipse(px, py, a, b, rnd() * 3, 0, 7); x.fill(); };
  // Clumps of leaves, lighter towards their tops.
  const clump = (px: number, py: number, r: number, light: number) => { for (let i = 0; i < r * 3.4; i++) { const a = rnd() * 7, d = Math.sqrt(rnd()) * r, y = Math.sin(a) * d * 0.8; leaf(px + Math.cos(a) * d, py + y, 2 + rnd() * 3.4, 1.4 + rnd() * 2, light - y / r * 9 + rnd() * 10); } };
  x.strokeStyle = '#3b3022'; x.lineWidth = 9; for (const px of [128, 384]) { x.beginPath(); x.moveTo(px, 256); x.lineTo(px, 120); x.stroke(); }
  for (let i = 0; i < 46; i++) { const a = rnd() * 7, d = Math.sqrt(rnd()) * 92; clump(128 + Math.cos(a) * d, 114 + Math.sin(a) * d * 0.95, 16 + rnd() * 16, 13 + (114 - Math.sin(a) * d) * 0.07); }
  for (let i = 0; i < 74; i++) { const t = i / 73, y = 232 - t * 214, w = (1 - t) * 92 + 6; clump(384 + (rnd() - 0.5) * 2 * w * 0.82, y + (rnd() - 0.5) * 12, 8 + (1 - t) * 14, 11 + t * 12); }
}, 21);

/** Concrete in front of hangars and round the tanks: slabs 4 m square, each a shade of its own, with oil and tyre marks. One picture covers 16 m. */
export function yard(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d')!;
  let n = 7; const rnd = () => (n = n * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const l = 118 + rnd() * 30; x.fillStyle = `rgb(${l},${l * 0.97},${l * 0.91})`; x.fillRect(i * 128, j * 128, 128, 128); }
  for (let i = 0; i < 9000; i++) { const l = 60 + rnd() * 140; x.fillStyle = `rgba(${l},${l},${l * 0.95},.3)`; x.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 3, 1 + rnd() * 3); }
  for (let i = 0; i < 26; i++) { const px = 60 + rnd() * 392, py = 60 + rnd() * 392, r = 6 + rnd() * 46, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(40,34,26,${0.12 + rnd() * 0.3})`); g.addColorStop(1, 'rgba(40,34,26,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2); }
  x.strokeStyle = 'rgba(30,28,24,.75)'; x.lineWidth = 2;
  for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(i * 128, 0); x.lineTo(i * 128, 512); x.moveTo(0, i * 128); x.lineTo(512, i * 128); x.stroke(); }
  x.lineWidth = 0.8; for (let i = 0; i < 14; i++) { let px = rnd() * 512, py = rnd() * 512; x.beginPath(); x.moveTo(px, py); for (let k = 0; k < 9; k++) x.lineTo(px += (rnd() - 0.5) * 30, py += (rnd() - 0.3) * 22); x.stroke(); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}
