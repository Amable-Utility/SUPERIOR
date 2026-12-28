// What grows and lies between the grass and the trees: herbs, ferns, flowers, low shrubs and small rocks. Like the grass it
// follows the camera and comes back in the same places, so each kind costs one draw call.
import * as THREE from 'three';
import { dice } from '../field.ts';
import { patches, field } from './grass.ts';
import { Coat, dress } from './surface.ts';

/** Drawn side by side on one picture. Low ones first, then shrubs. Height and width of a sheet, m. */
const LOW = ['fern', 'dock', 'umbel', 'thistle', 'daisy', 'seedheads'] as const, SHRUBS = ['gorse', 'heather', 'box', 'bramble'] as const;
type Plant = (typeof LOW)[number] | (typeof SHRUBS)[number];
const SIZE = 256;

function draw(x: CanvasRenderingContext2D, kind: Plant, rnd: () => number) {
  const S = SIZE, mid = S / 2, hsl = (h: number, s: number, l: number) => `hsl(${h + (rnd() - 0.5) * 14} ${s + (rnd() - 0.5) * 10}% ${l + (rnd() - 0.5) * 9}%)`;
  const dot = (px: number, py: number, a: number, b: number, turn: number, c: string) => { x.fillStyle = c; x.beginPath(); x.ellipse(px, py, a, b, turn, 0, 7); x.fill(); };
  const stem = (x0: number, x1: number, y1: number, w: number, c: string) => { x.strokeStyle = c; x.lineWidth = w; x.beginPath(); x.moveTo(x0, S); x.quadraticCurveTo(x0, S - (S - y1) * 0.6, x1, y1); x.stroke(); };
  /** A point on a curve from the foot, t from 0 to 1. */
  const on = (x0: number, x1: number, y1: number, t: number): [number, number] => { const u = 1 - t, cy = S - (S - y1) * 0.6; return [u * u * x0 + 2 * u * t * x0 + t * t * x1, u * u * S + 2 * u * t * cy + t * t * y1]; };
  const mound = (n: number, wide: number, tall: number, paint: (px: number, py: number, high: number, i: number) => void) => {
    x.strokeStyle = 'hsl(28 22% 18%)'; for (let i = 0; i < 12; i++) { x.lineWidth = 2 + rnd() * 3; x.beginPath(); x.moveTo(mid + (rnd() - 0.5) * 30, S); x.lineTo(mid + (rnd() - 0.5) * wide * 1.5, S - tall * (0.4 + rnd() * 0.4)); x.stroke(); }
    // From the back and dark to the front and light.
    for (let i = 0; i < n; i++) { const a = Math.PI * rnd(), q = Math.sqrt(rnd()) * (0.86 + 0.14 * Math.sin(a * 9)); paint(mid + Math.cos(a) * q * wide, S - 6 - Math.sin(a) * q * tall * 0.94, Math.sin(a) * q, i / n); }
  };
  if (kind === 'fern') for (let i = 0; i < 11; i++) {
    const x1 = mid + (i / 10 - 0.5) * 224, y1 = 26 + Math.abs(i / 10 - 0.5) * 210 + rnd() * 26; stem(mid, x1, y1, 2.5, hsl(82, 38, 24));
    for (let k = 3; k < 34; k++) { const t = k / 34, [px, py] = on(mid, x1, y1, t), l = 19 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.92)); for (const s of [-1, 1]) dot(px + s * l * 0.5, py + 3, l * 0.55, 2.3, s * 0.45, hsl(90, 44, 25 + t * 12)); }
  } else if (kind === 'dock') for (let i = 0; i < 20; i++) {
    const a = (i / 19 - 0.5) * 2.5 * (1 - i / 60), l = 80 + rnd() * 70, px = mid + Math.sin(a) * l * 0.55, py = S - Math.cos(a) * l * 0.55; dot(px, py, 15 + rnd() * 9, l * 0.56, a, hsl(98, 40, 22 + i * 0.6)); x.strokeStyle = hsl(84, 34, 46); x.lineWidth = 1.6; x.beginPath(); x.moveTo(mid, S); x.lineTo(mid + Math.sin(a) * l, S - Math.cos(a) * l); x.stroke();
  } else if (kind === 'umbel') for (let i = 0; i < 7; i++) {
    const x1 = 34 + i * 31 + rnd() * 12, y1 = 24 + rnd() * 84; stem(mid + (rnd() - 0.5) * 40, x1, y1, 5, hsl(88, 34, 30));
    for (let k = 0; k < 8; k++) dot(mid + (rnd() - 0.5) * 120, S - 12 - rnd() * 72, 13, 4, (rnd() - 0.5) * 2, hsl(96, 42, 26));
    for (let k = 0; k < 46; k++) { const a = rnd() * 7, q = Math.sqrt(rnd()) * 23; dot(x1 + Math.cos(a) * q, y1 + Math.sin(a) * q * 0.42, 2.2, 1.9, 0, hsl(66, 16, 74)); }
  } else if (kind === 'thistle') for (let i = 0; i < 6; i++) {
    const x1 = 40 + i * 35 + rnd() * 12, y1 = 40 + rnd() * 84, x0 = mid + (rnd() - 0.5) * 60; stem(x0, x1, y1, 3.4, hsl(100, 20, 34));
    for (let k = 1; k < 11; k++) { const [px, py] = on(x0, x1, y1, k / 11), s = k % 2 ? 1 : -1; dot(px + s * 11, py, 15 * (1.2 - k / 14), 3.4, s * -0.5, hsl(108, 22, 32)); }
    dot(x1, y1 + 6, 8, 9, 0, hsl(100, 22, 30)); for (let k = 0; k < 24; k++) dot(x1 + (rnd() - 0.5) * 17, y1 - 4 - rnd() * 9, 1.6, 5, (rnd() - 0.5), hsl(306, 26, 46));
  } else if (kind === 'daisy') { for (let i = 0; i < 70; i++) dot(20 + rnd() * 216, S - rnd() * 74, 13, 3.4, (rnd() - 0.5) * 2.6, hsl(92, 42, 24 + rnd() * 9)); for (let i = 0; i < 17; i++) {
    const x1 = 22 + rnd() * 212, y1 = 74 + rnd() * 96, yellow = i % 4 === 0; stem(x1 + (rnd() - 0.5) * 24, x1, y1, 1.8, hsl(90, 36, 32));
    for (let k = 0; k < 12; k++) { const a = k / 12 * 6.283; dot(x1 + Math.cos(a) * 7, y1 + Math.sin(a) * 4, 5, 2, Math.atan2(Math.sin(a) * 4, Math.cos(a) * 7), yellow ? hsl(48, 80, 54) : hsl(50, 12, 80)); } dot(x1, y1, 3.4, 2.4, 0, hsl(44, 80, 46)); }
  } else if (kind === 'seedheads') for (let i = 0; i < 44; i++) {
    const x0 = mid + (rnd() - 0.5) * 100, x1 = x0 + (rnd() - 0.5) * 130, y1 = 14 + rnd() * 110; stem(x0, x1, y1, 1.9, hsl(54, 34, 46)); for (let k = 0; k < 13; k++) { const [px, py] = on(x0, x1, y1, 1 - k * 0.018); dot(px + (rnd() - 0.5) * 5, py, 1.6, 4, (rnd() - 0.5), hsl(44, 36, 54)); }
  } else if (kind === 'gorse') mound(1500, 118, 200, (px, py, high, i) => i > 0.74 && high > 0.42 ? dot(px, py, 4, 3.4, rnd() * 3, hsl(50, 66, 45)) : dot(px, py, 1.7, 8, (rnd() - 0.5) * 2.4, hsl(94, 34, 14 + high * 13 + i * 6)));
  else if (kind === 'heather') mound(1300, 120, 150, (px, py, high, i) => dot(px, py, 1.9, 7, (rnd() - 0.5) * 1.1, high > 0.5 && i > 0.35 ? hsl(318, 18, 32 + i * 12) : hsl(86, 24, 17 + i * 11)));
  else if (kind === 'box') mound(1700, 116, 218, (px, py, high, i) => dot(px, py, 5, 3, rnd() * 3, hsl(104, 34, 12 + high * 12 + i * 10)));
  else { for (let i = 0; i < 9; i++) { x.strokeStyle = hsl(12, 30, 32); x.lineWidth = 2.4; const x1 = i % 2 ? 12 + rnd() * 60 : S - 12 - rnd() * 60; x.beginPath(); x.moveTo(mid, S); x.quadraticCurveTo((mid + x1) / 2, 20 + rnd() * 60, x1, S - 30 - rnd() * 50); x.stroke(); }
    mound(640, 118, 150, (px, py, high, i) => { for (const a of [-0.7, 0, 0.7]) dot(px + Math.sin(a) * 6, py - Math.cos(a) * 6, 4, 7, a, hsl(96, 38, 16 + high * 9 + i * 12)); if (i > 0.93) dot(px, py, 3, 3, 0, hsl(330, 30, 78)); }); }
}

const pictures = new Map<string, THREE.Texture>();
function picture(kinds: readonly Plant[]): THREE.Texture {
  const key = kinds.join(); let t = pictures.get(key); if (t) return t;
  const c = document.createElement('canvas'); c.width = SIZE * kinds.length; c.height = SIZE; const x = c.getContext('2d')!;
  kinds.forEach((k, i) => { x.save(); x.beginPath(); x.rect(i * SIZE + 3, 0, SIZE - 6, SIZE); x.clip(); x.translate(i * SIZE, 0); draw(x, k, dice(301 + i * 37)); x.restore(); });
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; pictures.set(key, t); return t;
}

/** Crossed sheets one unit high, bent outwards at the top a little so that they never look like one board. */
function sheets(n: number, wide: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], ix: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = k * Math.PI / n + 0.2, lean = 0.12 * (k % 2 ? 1 : -1);
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) { pos.push(Math.cos(a) * s * wide / 2 - Math.sin(a) * lean * t, t, Math.sin(a) * s * wide / 2 + Math.cos(a) * lean * t); uv.push((s + 1) / 2, t); }
    ix.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, () => [0, 1, 0]).flat(), 3)); g.setIndex(ix); return g;
}

/** Hooks into the shader that lets things follow the camera. `keep` says in GLSL how large a plant is at `spot`, 0 for none. */
function rooted(m: THREE.MeshStandardMaterial, key: string, map: THREE.Texture, keep: string, more: (s: { vertexShader: string; fragmentShader: string }) => void = () => {}) {
  const first = m.onBeforeCompile.bind(m), old = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => {
    first(s, r); s.uniforms.uFloor = { value: map }; s.uniforms.uBlast = { value: new THREE.Vector4(0, 0, 0, 1) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCell; varying float vTint;\n' + patches.replace('attribute vec2 aSide; attribute float aUp; ', ''))
      .replace('p *= smoothstep(.49', `vec2 land_ = texture(uFloor, spot / 640.0 + .5).rg; move.y += land_.r; float own_ = cell_(spot * 1.7 + 3.0), pick_ = patch_(spot * .055 + 31.0) * .75 + own_ * .25; vCell = 0.0; vTint = .8 + .4 * own_;
  ${keep}
  p *= smoothstep(.55, .95, land_.g) * smoothstep(90.0, 60.0, cameraPosition.y - at.y - land_.r);
  p *= smoothstep(.49`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCell; varying float vTint;'); more(s);
  };
  m.customProgramCacheKey = () => old + key;
}

function plants(kinds: readonly Plant[], around: number, sway: number, share: string, map: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: picture(kinds), alphaTest: 0.35, roughness: 0.95, side: THREE.DoubleSide }); dress(m, { sway, around_m: around, clean: true });
  // Each kind has its own places, with a few strays between them.
  rooted(m, ' herbs ' + kinds.join(), map, `vCell = floor(fract(pick_ * 3.7 + own_ * .22) * ${kinds.length}.0); p *= step(${share}, patch_(spot * .11 + 5.0) * .7 + own_ * .3) * (.65 + .6 * own_);`, s => {
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n\tnormal = normalize(vNormal);')
      .replace('#include <map_fragment>', `vec2 uv_ = vec2((vMapUv.x + floor(vCell + .5)) / ${kinds.length}.0, vMapUv.y); diffuseColor *= textureGrad(map, uv_, dFdx(vMapUv) / vec2(${kinds.length}.0, 1.0), dFdy(vMapUv) / vec2(${kinds.length}.0, 1.0)); diffuseColor.rgb *= vec3(.7, .68, .8) * vTint * mix(.62, 1.05, vMapUv.y);`);
  });
  return m;
}

/** A broken stone about one unit across, sitting a little in the ground. */
function stone(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.55, 0), p = g.attributes.position!, v = new THREE.Vector3(), rnd = dice(515), cuts = Array.from({ length: 11 }, () => ({ n: new THREE.Vector3(rnd() - 0.5, rnd() * 0.9 - 0.25, rnd() - 0.5).normalize(), d: 0.32 + rnd() * 0.17 }));
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); for (const c of cuts) { const over = v.dot(c.n) - c.d; if (over > 0) v.addScaledVector(c.n, -over * 0.9); } p.setXYZ(i, v.x * 1.15, v.y * 0.72 + 0.13, v.z * 0.9); }
  g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}

/** Undergrowth for open land at this height, over the same map as the grass. */
export function undergrowth(low: number, map: THREE.Texture): THREE.Object3D[] {
  const herbs = field(sheets(2, 0.95), plants(LOW, 90, 0.4, '.50', map), 1350, 90, 0.62, low, 61), shrubs = field(sheets(3, 1.35), plants(SHRUBS, 190, 0.05, '.55', map), 820, 190, 1.05, low, 67);
  const rock = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.27, 0.25, 0.22), roughness: 0.95 }); dress(rock, { look: [Coat.soil, 1.1, 1.1], sway: 1e-6, around_m: 150, clean: true });
  rooted(rock, ' stones', map, 'p *= step(.63, patch_(spot * .07 + 90.0) * .55 + own_ * .45) * (.3 + 1.5 * pow(fract(own_ * 17.0), 3.0));');
  const stones = field(stone(), rock, 170, 150, 0.8, low, 71);
  for (const o of [herbs, shrubs, stones]) o.receiveShadow = true;
  return [herbs, shrubs, stones];
}
