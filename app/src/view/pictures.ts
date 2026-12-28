// Small pictures of parts for the cards. Each is drawn once from its 3D model, when its card first comes into view.
import * as THREE from 'three';
import type { Part } from '../contract.ts';
import { model } from './models.ts';

const W = 264, H = 132;

export class Pictures {
  private made = new Map<string, Promise<string>>(); private last: Promise<unknown> = Promise.resolve();
  private room = new THREE.Scene(); private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  private target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }); private plain = new Map<string, THREE.Material>();
  private watch = new IntersectionObserver(all => { for (const e of all) if (e.isIntersecting) { this.watch.unobserve(e.target); void this.fill(e.target as HTMLImageElement); } }, { rootMargin: '200px' });
  private wanted = new WeakMap<Element, Part>();
  private renderer: THREE.WebGLRenderer; private world: THREE.Scene;
  constructor(renderer: THREE.WebGLRenderer, world: THREE.Scene) {
    this.renderer = renderer; this.world = world;
    const key = new THREE.DirectionalLight(0xffffff, 2.6), side = new THREE.DirectionalLight(0xcfe0f2, 0.9); key.position.set(-2, 4, 5); side.position.set(5, 1, 2);
    this.room.add(key, side, new THREE.HemisphereLight(0xe6eef6, 0x5a6470, 1.3)); this.camera.position.set(0, 3.2, 12); this.camera.lookAt(0, 0, 0);
  }
  /** Fills the image as soon as someone can see it. */
  show(img: HTMLImageElement, p: Part) { this.wanted.set(img, p); this.watch.observe(img); }
  private async fill(img: HTMLImageElement) {
    const p = this.wanted.get(img)!; let made = this.made.get(p.model);
    // One after another, with a pause for the main picture in between.
    if (!made) { made = this.last.then(() => new Promise(r => setTimeout(r, 12))).then(() => this.draw(p)); this.made.set(p.model, made); this.last = made.catch(() => {}); }
    try { img.src = await made; img.classList.add('on'); } catch { this.made.delete(p.model); }
  }
  private async draw(p: Part): Promise<string> {
    const m = await model(p.model), r = this.renderer, turn = new THREE.Group(); turn.add(m);
    m.traverse(o => { if (o instanceof THREE.Mesh) o.material = Array.isArray(o.material) ? o.material.map(x => this.simple(x)) : this.simple(o.material); });
    // Long things lie at a slant, to fill the card.
    turn.rotation.set(0.12, 0.6, 0); const lean = new THREE.Group(); lean.add(turn); if (p.length_m > p.diameter_m * 1.3 && !p.fins) lean.rotation.z = -1.05;
    this.room.add(lean); this.room.environment = this.world.environment; this.room.environmentIntensity = 0.05; this.room.updateMatrixWorld(true); this.camera.updateMatrixWorld();
    const box = new THREE.Box3(), q = new THREE.Vector3();
    turn.traverse(o => { if (!(o instanceof THREE.Mesh)) return; const a = (o.geometry as THREE.BufferGeometry).attributes.position!, step = Math.max(1, Math.floor(a.count / 400)); for (let i = 0; i < a.count; i += step) box.expandByPoint(q.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse)); });
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), half = Math.max(s.y / 2, s.x / 2 * H / W) * 1.1, cam = this.camera;
    cam.left = c.x - half * W / H; cam.right = c.x + half * W / H; cam.top = c.y + half; cam.bottom = c.y - half; cam.near = -box.max.z - s.z; cam.far = -box.min.z + s.z; cam.updateProjectionMatrix();
    const color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), before = r.getRenderTarget();
    r.setRenderTarget(this.target); r.setClearColor(0, 0); r.clear(); r.render(this.room, cam); r.setRenderTarget(before); r.setClearColor(color, alpha);
    this.room.remove(lean);
    const raw = new Uint16Array(W * H * 4); r.readRenderTargetPixels(this.target, 0, 0, W, H, raw);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const x = canvas.getContext('2d')!, out = x.createImageData(W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const a = (j * W + i) * 4, b = ((H - 1 - j) * W + i) * 4, cover = THREE.DataUtils.fromHalfFloat(raw[a + 3]!); if (cover <= 0) continue;
      for (let k = 0; k < 3; k++) { const v = THREE.DataUtils.fromHalfFloat(raw[a + k]!) / cover, t = v / (1 + v * 0.35); out.data[b + k] = 255 * Math.min(1, t) ** (1 / 2.2); }
      out.data[b + 3] = 255 * Math.min(1, cover);
    }
    x.putImageData(out, 0, 0); return canvas.toDataURL();
  }
  /** The same colours without the finish of the real thing, so that no new shaders are needed for each. */
  private simple(m: THREE.Material): THREE.Material {
    let s = this.plain.get(m.uuid); if (s) return s;
    const a = m as THREE.MeshStandardMaterial; s = new THREE.MeshStandardMaterial({ color: a.color ?? 0xcccccc, map: a.map ?? null, roughness: Math.max(a.roughness ?? 0.6, 0.35), metalness: (a.metalness ?? 0) * 0.4, vertexColors: a.vertexColors, side: THREE.DoubleSide });
    this.plain.set(m.uuid, s); return s;
  }
}
