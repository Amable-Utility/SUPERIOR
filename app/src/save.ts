// Files to keep: tables of a flight, 3D shapes, designs for other programs.
import * as THREE from 'three';
import { toClipboard } from './ui.ts';

interface Saver { save(f: { filename: string; data: string | Blob }): Promise<unknown> }
// Asked for at the start, because the answer can take a while.
const saver = (globalThis as { claude?: { use?(name: string): Promise<Saver | null> } }).claude?.use?.('downloads').catch(() => null) ?? null;
/** Kinds of files the page we are shown in lets through, of those we make. */
const allowed = /\.(csv|txt|json|svg|png|stl|zip)$/;

/** Hand the player a file. Says in plain words what became of it. */
export async function saveFile(name: string, data: string | Blob): Promise<string> {
  if (saver) {
    const d = await Promise.race([saver, new Promise<null>(r => setTimeout(r, 1500, null))]);
    if (d) {
      // Other endings are refused there, so the file gets one that is not, and the player takes it off again.
      const end = allowed.test(name) ? '' : typeof data === 'string' ? '.txt' : '.zip';
      try { await d.save({ filename: name + end, data }); return end ? `${name}${end} saved. Take ${end} off its name to use it.` : `${name} saved.`; }
      catch (e) { return (e as { code?: string }).code === 'declined' ? 'The file was not saved.' : 'Files cannot be saved here right now.'; }
    }
  }
  // A page inside another may not hand out files.
  if (self !== top) return typeof data === 'string' && await toClipboard(data) ? `Files cannot be saved here. The text of ${name} is copied instead.` : 'Files cannot be saved here.';
  const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return `${name} saved.`;
}
export const fileName = (name: string, end: string) => `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rocket'}.${end}`;

/** Shapes as an OBJ file, in millimetres and standing up along z, as 3D printing programs expect. */
export function objText(shapes: THREE.Object3D[], shrink: number, frame: THREE.Object3D): string {
  const out = ['# Superior rocket simulator', '# millimetres, z up'], v = new THREE.Vector3(), k = 1000 / shrink, m = new THREE.Matrix4(); let base = 1, n = 0;
  frame.updateWorldMatrix(true, true); const back = frame.matrixWorld.clone().invert();
  const mm = (x: number) => String(Number((x * k).toFixed(4)));
  for (const s of shapes) {
    s.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const pos = o.geometry.attributes.position as THREE.BufferAttribute | undefined, ix = o.geometry.index as THREE.BufferAttribute | null; if (!pos) return;
      // Relative to the frame, so that the place on the pad does not matter.
      m.multiplyMatrices(back, o.matrixWorld);
      out.push(`o ${(o.name || s.name || 'shape').replace(/\s+/g, '_')}_${++n}`);
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m); out.push(`v ${mm(v.x)} ${mm(-v.z)} ${mm(v.y)}`); }
      const count = ix ? ix.count : pos.count, at = (i: number) => base + (ix ? ix.getX(i) : i), turned = m.determinant() < 0;
      for (let i = 0; i + 2 < count; i += 3) out.push(turned ? `f ${at(i)} ${at(i + 2)} ${at(i + 1)}` : `f ${at(i)} ${at(i + 1)} ${at(i + 2)}`);
      base += pos.count;
    });
  }
  return out.join('\n') + '\n';
}

/** The same shapes as a binary STL file, which every 3D printing program reads. */
export function stlFile(shapes: THREE.Object3D[], shrink: number, frame: THREE.Object3D): Blob {
  frame.updateWorldMatrix(true, true); const back = frame.matrixWorld.clone().invert(), m = new THREE.Matrix4(), p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const, n = new THREE.Vector3(), e = new THREE.Vector3(), k = 1000 / shrink, out: number[] = [];
  for (const s of shapes) s.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const pos = o.geometry.attributes.position as THREE.BufferAttribute | undefined, ix = o.geometry.index as THREE.BufferAttribute | null; if (!pos) return;
    m.multiplyMatrices(back, o.matrixWorld); const turned = m.determinant() < 0, count = ix ? ix.count : pos.count;
    for (let i = 0; i + 2 < count; i += 3) {
      [0, turned ? 2 : 1, turned ? 1 : 2].forEach((j, c) => { const v = p[c]!.fromBufferAttribute(pos, ix ? ix.getX(i + j) : i + j).applyMatrix4(m); v.set(v.x * k, -v.z * k, v.y * k); });
      n.subVectors(p[1], p[0]).cross(e.subVectors(p[2], p[0])); if (!(n.lengthSq() > 0)) continue; n.normalize();
      out.push(n.x, n.y, n.z, ...p.flatMap(v => [v.x, v.y, v.z]));
    }
  });
  const count = out.length / 12, d = new DataView(new ArrayBuffer(84 + 50 * count)); [...'Superior rocket simulator, millimetres, z up'].forEach((c, i) => d.setUint8(i, c.charCodeAt(0))); d.setUint32(80, count, true);
  for (let i = 0; i < count; i++) for (let j = 0; j < 12; j++) d.setFloat32(84 + 50 * i + 4 * j, out[12 * i + j]!, true);
  return new Blob([d.buffer]);
}
