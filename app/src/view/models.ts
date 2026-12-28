// Loads models once and joins their pieces by material, so that a whole rocket takes few draw calls.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl, ownShapes } from '../kit.ts';
import { insideOf, shapeOf } from './own.ts';
import { dress } from './surface.ts';

const loader = new GLTFLoader();
/** In a built app the models are JSON files, because some hosts serve only common web formats. See vite.config.ts. */
async function load(url: string) {
  if (!import.meta.env.PROD || import.meta.env.MODE === 'one') return loader.loadAsync(url);
  const r = await fetch(url + '.json');
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  const { data } = await r.json() as { data: string }, text = atob(data), b = new Uint8Array(text.length);
  for (let i = 0; i < b.length; i++) b[i] = text.charCodeAt(i);
  return loader.parseAsync(b.buffer, '');
}
const kept = new Map<string, Promise<THREE.Group>>();

/** Whole numbers and packed values cannot be moved into place, so unpack them. */
function plain(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const n = a.itemSize, out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, n);
}

/** Real see-through glass makes the whole scene draw twice. Dark, shiny panes look the same from outside. */
function glass(m: THREE.MeshPhysicalMaterial) {
  if (!m.transmission) return;
  m.transmission = 0; m.thickness = 0; m.transparent = true; m.opacity = 0.55; m.depthWrite = false;
}

export function join(root: THREE.Object3D): THREE.Group {
  root.updateMatrixWorld(true);
  root.traverse(o => { if (o instanceof THREE.Mesh) glass(o.material as THREE.MeshPhysicalMaterial); });
  const sets = new Map<string, { m: THREE.Material; g: THREE.BufferGeometry[] }>();
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const from = o.geometry as THREE.BufferGeometry, g = new THREE.BufferGeometry(), m = o.material as THREE.MeshStandardMaterial;
    const used = ['position', 'normal', ...(m.vertexColors ? ['color'] : []), ...(m.map || m.normalMap || m.roughnessMap || m.aoMap ? ['uv'] : [])];
    for (const k of used) if (from.attributes[k]) g.setAttribute(k, plain(from.attributes[k]!));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.setIndex(from.index ? new THREE.BufferAttribute(Uint32Array.from(from.index.array), 1) : [...Array(g.attributes.position!.count).keys()]);
    g.applyMatrix4(o.matrixWorld);
    if (o.matrixWorld.determinant() < 0) { const x = g.index!.array; for (let i = 0; i < x.length; i += 3) { const s = x[i]!; x[i] = x[i + 1]!; x[i + 1] = s; } }
    const key = m.uuid + Object.keys(g.attributes).join();
    const set = sets.get(key) ?? { m, g: [] };
    set.g.push(g); sets.set(key, set);
  });
  const out = new THREE.Group();
  for (const { m, g } of sets.values()) {
    const mesh = new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], m);
    mesh.castShadow = mesh.receiveShadow = !m.transparent; dress(m);
    out.add(mesh);
  }
  return out;
}

/** Things that move by themselves are not joined. */
export function standing(root: THREE.Group): THREE.Group {
  root.traverse(o => { if (o instanceof THREE.Mesh) { glass(o.material as THREE.MeshPhysicalMaterial); dress(o.material as THREE.Material); o.castShadow = o.receiveShadow = true; } }); return root;
}
/** As `join`, but a piece named `arm` stays apart and can still turn about its own middle. */
function joinRound(root: THREE.Object3D): THREE.Group {
  const arm = root.getObjectByName('arm'); if (!arm) return join(root);
  root.updateMatrixWorld(true); const at = new THREE.Vector3().setFromMatrixPosition(arm.matrixWorld);
  arm.removeFromParent(); arm.position.set(0, 0, 0); const loose = join(arm), out = join(root); loose.name = 'arm'; loose.position.copy(at); out.add(loose); return out;
}

/** A fresh copy that shares its shapes and materials. `whole` keeps the named pieces apart. */
export async function model(path: string, whole = false): Promise<THREE.Group> {
  let p = kept.get(path);
  const own = ownShapes.get(path);
  if (!p && own) kept.set(path, p = Promise.resolve(whole ? insideOf(own.sketch, own.part) : own.sketch.legs || own.sketch.brakes ? standing(shapeOf(own.sketch, own.part)) : join(shapeOf(own.sketch, own.part))));
  if (!p) {
    p = load(assetUrl(path)).then(g => { if (whole) g.scene.traverse(o => { if (o instanceof THREE.Mesh) glass(o.material as THREE.MeshPhysicalMaterial); }); return whole ? g.scene : joinRound(g.scene); });
    p.catch(() => kept.delete(path));
    kept.set(path, p);
  }
  return (await p).clone(true);
}
