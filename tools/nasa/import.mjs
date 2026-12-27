// Turns NASA's free 3D models into game-ready parts: real size in metres, +Y up, origin at the centre of
// the base, few triangles, small textures.
//   git clone --depth 1 https://github.com/nasa/nasa-3d-resources
//   npm install && node import.mjs /path/to/nasa-3d-resources [name ...]
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join as joinMeshes, normals, prune, quantize, simplify, textureCompress, weld } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { tidyMercury } from './tidy.mjs';

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, '../../assets/nasa');
const [clone, ...only] = process.argv.slice(2);
if (!clone) throw new Error('usage: node import.mjs /path/to/nasa-3d-resources [name ...]');

// up: source axis that points to the nose. size: real extent in metres along a (rotated) axis.
// crewed: turned so the crew's heads point to -x and their right side to +z, which is the side a cutaway opens.
// clip: keep only this range above the base, in source units.
const MODELS = {
  capsule_mercury: { crewed: true, src: 'Redstone 3 (Freedom 7)', up: '+y', width: 1.89, triangles: 40000, error: 0.01, colour: [0.07, 0.07, 0.075, 1] },
  capsule_gemini: { crewed: true, src: 'Gemini', up: '+y', width: 3.05, triangles: 16000, error: 0.02 },
  // Cut from the Apollo-Soyuz model below the joint. Its command module has the wrong cone angle, so we make our own.
  apollo_service_module: { src: 'Apollo Soyuz', up: '+x', clip: [0, 8.62], scale: 0.787, triangles: 9000 },
  lunar_module: { src: 'Apollo Lunar Module', up: '+y', height: 7.04, triangles: 24000, error: 0.02 },
  // For flight inside its adapter: without the spread legs, antennas and nozzle-high gap. Folded legs come from interiors.py.
  lunar_module_folded: { src: 'Apollo Lunar Module', up: '+y', height: 7.04, triangles: 20000, error: 0.02, within: { radius: 2.3, from: 0.45, to: 6.35 } },
  agena: { src: 'Agena Target Vehicle', up: '-z', height: 7.93, triangles: 12000, error: 0.02 },
  // Without its nose cone, so other stages can sit on it.
  solid_booster: { src: 'Space Shuttle Parts/Solid Rocket Booster', up: '+x', clip: [0, 1576], height: 40.23, triangles: 4200 },
  external_tank: { src: 'Space Shuttle Parts/External tank', up: '+x', height: 46.9, triangles: 6400 },
  mobile_launcher: { src: 'Mobile Launcher/Mobile Launcher (assembled)', up: '+y', height: 135.9, triangles: 20000 },
  crawler: { src: 'Crawler', up: '+y', triangles: 30000, length: 39.9, error: 0.05, plain: true },
  vab: { src: 'Vehicle Assembly Building (VAB)', up: '+y', height: 160.3, triangles: 6500, texture: 1024 },
  dsn_dish: { src: 'Deep Space Network 34-meter', up: '+y', width: 34, triangles: 14000, error: 0.02 },
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
await MeshoptSimplifier.ready;

const TURN = { '+y': (x, y, z) => [x, y, z], '+x': (x, y, z) => [-y, x, z], '-x': (x, y, z) => [y, -x, z],
  '+z': (x, y, z) => [x, z, -y], '-z': (x, y, z) => [x, -z, y], '-y': (x, y, z) => [x, -y, -z] };

/** Bake node transforms, turn the nose to +Y and apply fn to every position (and turn to normals). */
function bake(doc, turn) {
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const p of mesh.listPrimitives()) {
      for (const name of ['POSITION', 'NORMAL']) {
        const a = p.getAttribute(name);
        if (!a) continue;
        const v = [0, 0, 0];
        for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); a.setElement(i, turn(...v)); }
      }
    }
  }
}

function extent(doc) {
  const lo = [Infinity, Infinity, Infinity], hi = lo.map(() => -Infinity), v = [0, 0, 0];
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const a = p.getAttribute('POSITION'), ix = p.getIndices();
    for (let i = 0; i < (ix ? ix.getCount() : a.getCount()); i++) {
      a.getElement(ix ? ix.getScalar(i) : i, v);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
    }
  }
  return { lo, hi, size: hi.map((h, k) => h - lo[k]) };
}

/** Keep triangles whose middle lies in the range. */
function clip(doc, base, [from, to], radius = Infinity) {
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const a = p.getAttribute('POSITION'), ix = p.getIndices(), kept = [], v = [0, 0, 0];
    for (let i = 0; i < ix.getCount(); i += 3) {
      const t = [0, 1, 2].map(k => ix.getScalar(i + k));
      const [x, y, z] = [0, 1, 2].map(axis => t.reduce((sum, k) => sum + a.getElement(k, v)[axis], 0) / 3);
      if (y - base >= from && y - base < to && Math.hypot(x, z) < radius) kept.push(...t);
    }
    if (kept.length) ix.setArray(new Uint32Array(kept)); else p.dispose();
  }
}

const triangles = doc => doc.getRoot().listMeshes().flatMap(m => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

mkdirSync(out, { recursive: true });
for (const [name, m] of Object.entries(MODELS)) {
  if (only.length && !only.includes(name)) continue;
  const path = m.src.includes('/') ? m.src : `${m.src}/${m.src.split('/').pop()}`;
  const doc = await io.read(join(clone, '3D Models', path + '.glb'));
  doc.setLogger({ debug() {}, info() {}, warn() {}, error: console.error });
  const root = doc.getRoot();
  // Written plain: a game should not need a Draco decoder to show a part.
  for (const x of root.listExtensionsUsed()) if (x.extensionName === 'KHR_draco_mesh_compression') x.dispose();
  await doc.transform(prune(), flatten(), dedup(), weld());
  // flatten() keeps a transform on each node; joining bakes it into the vertices.
  await doc.transform(joinMeshes({ keepNamed: false }), prune());
  for (const n of root.listNodes()) if (n.getMesh()) {
    const w = n.getWorldMatrix();
    for (const p of n.getMesh().listPrimitives()) p.setAttribute('POSITION', p.getAttribute('POSITION').clone());
    for (const p of n.getMesh().listPrimitives()) {
      const a = p.getAttribute('POSITION'), b = p.getAttribute('NORMAL'), v = [0, 0, 0];
      for (let i = 0; i < a.getCount(); i++) {
        a.getElement(i, v);
        a.setElement(i, [0, 1, 2].map(k => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]));
        if (b) { b.getElement(i, v); const q = [0, 1, 2].map(k => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2]); const l = Math.hypot(...q) || 1; b.setElement(i, q.map(x => x / l)); }
      }
    }
    n.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  bake(doc, TURN[m.up]);
  if (m.crewed) bake(doc, (x, y, z) => [-z, y, x]);
  if (m.clip) clip(doc, extent(doc).lo[1], m.clip);
  const raw = extent(doc);
  const s = m.scale ?? (m.height ? m.height / raw.size[1] : m.width ? m.width / Math.max(raw.size[0], raw.size[2]) : m.length ? m.length / Math.max(raw.size[0], raw.size[2]) : 1);
  const mid = [(raw.lo[0] + raw.hi[0]) / 2, raw.lo[1], (raw.lo[2] + raw.hi[2]) / 2];
  bakePositions(doc, v => v.map((x, k) => (x - mid[k]) * s));
  if (m.within) clip(doc, m.within.from, [0, m.within.to - m.within.from], m.within.radius);
  if (name === 'capsule_mercury') tidyMercury(doc);
  const before = triangles(doc);
  if (m.plain) for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
    // Without normals and texture seams the triangles join up, so far more of them can go.
    for (const name of ['NORMAL', 'TEXCOORD_0', 'TEXCOORD_1', 'TANGENT']) p.setAttribute(name, null);
  }
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, m.triangles / before), error: m.error ?? 0.002 }));
  if (m.plain) await doc.transform(normals({ overwrite: true }));
  if (m.colour) for (const c of root.listMaterials()) c.setBaseColorFactor(m.colour).setMetallicFactor(0.4).setRoughnessFactor(0.55);
  await doc.transform(prune(), dedup(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [m.texture ?? 1024, m.texture ?? 1024], quality: 82 }),
    quantize({ quantizePosition: 14, quantizeNormal: 10 }));
  root.getAsset().copyright = 'NASA, free of copyright (nasa/NASA-3D-Resources). Not an endorsement.';
  await io.write(join(out, name + '.glb'), doc);
  console.log(name.padEnd(17), `${before | 0} -> ${triangles(doc) | 0} triangles`, 'source size', raw.size.map(x => x.toFixed(2)).join(' x '), 'materials', root.listMaterials().length);
}

function bakePositions(doc, fn) {
  const seen = new Set();
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const a = p.getAttribute('POSITION'), v = [0, 0, 0];
    if (seen.has(a)) continue;
    seen.add(a);
    for (let i = 0; i < a.getCount(); i++) { a.getElement(i, v); a.setElement(i, fn(v)); }
  }
}
