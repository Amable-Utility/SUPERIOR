// NASA's Mercury capsule has every rivet twice, and five rows of rivets that float beside the neck instead of sitting on it.
//   node tidy.mjs ../../assets/nasa/capsule_mercury.glb
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

/** Heights and widths in metres above the capsule's base. */
export function tidyMercury(doc) {
  const seen = new Set(); let twice = 0, loose = 0;
  for (const n of doc.getRoot().listNodes()) {
    const mesh = n.getMesh(); if (!mesh) continue;
    const w = n.getWorldMatrix(), lo = [9, 9, 9], hi = [-9, -9, -9], v = [0, 0, 0]; let near = 9, count = 0;
    for (const p of mesh.listPrimitives()) {
      const a = p.getAttribute('POSITION'); count += a.getCount();
      for (let i = 0; i < a.getCount(); i++) {
        a.getElement(i, v); const q = [0, 1, 2].map(k => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]);
        q.forEach((x, k) => { lo[k] = Math.min(lo[k], x); hi[k] = Math.max(hi[k], x); }); near = Math.min(near, Math.hypot(q[0], q[2]));
      }
    }
    const small = Math.max(...hi.map((x, k) => x - lo[k])) < 0.05, key = [...lo, ...hi].map(x => x.toFixed(3)).join() + count;
    if (seen.has(key)) { twice++; n.dispose(); } else if (small && lo[1] > 1.95 && hi[1] < 2.5 && near > 0.4) { loose++; n.dispose(); } else seen.add(key);
  }
  return { twice, loose };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(process.argv[2]);
  console.log(tidyMercury(doc)); await doc.transform(prune()); await io.write(process.argv[2], doc);
}
