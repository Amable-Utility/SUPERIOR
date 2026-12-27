// Files to keep: tables of a flight, 3D shapes, designs for other programs.
import * as THREE from 'three';
import { toClipboard } from './ui.ts';

interface Saver { save(f: { filename: string; data: string }): Promise<unknown> }
// Asked for at the start, because the answer can take a while.
const saver = (globalThis as { claude?: { use?(name: string): Promise<Saver | null> } }).claude?.use?.('downloads').catch(() => null) ?? null;

/** Hand the player a text file. Says in plain words what became of it. */
export async function saveFile(name: string, text: string): Promise<string> {
  if (saver) {
    const d = await Promise.race([saver, new Promise<null>(r => setTimeout(r, 1500, null))]);
    if (d) { try { await d.save({ filename: name, data: text }); return `${name} saved.`; } catch { return 'The file was not saved.'; } }
  }
  // A page inside another may not hand out files.
  if (self !== top) return await toClipboard(text) ? `Files cannot be saved here. The text of ${name} is copied instead.` : 'Files cannot be saved here.';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click();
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
