// Crowns of leaves as closed, lumpy bodies, grown from numbers: they look full from every side, above all from above.
// Also a picture of where trees stand, from which the ground under them takes its shade.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { dice } from '../field.ts';
import { dress } from './surface.ts';

/** Many small leaves over dark ones, repeating. Alpha marks the gaps: at the edge of a crown they are seen through. */
function leaves(dry: boolean): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!, rnd = dice(17);
  const hue = dry ? 48 : 90, sat = dry ? 30 : 42;
  x.fillStyle = `hsla(${hue} ${sat}% 13% / .45)`; x.fillRect(0, 0, 256, 256);
  const leaf = (px: number, py: number, a: number, b: number, turn: number, l: number, h: number) => {
    x.fillStyle = `hsl(${h} ${sat + rnd() * 10}% ${l}%)`;
    for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) if (px + dx > -12 && px + dx < 268 && py + dy > -12 && py + dy < 268) { x.beginPath(); x.ellipse(px + dx, py + dy, a, b, turn, 0, 7); x.fill(); }
  };
  // Bunches, each lit from one side.
  for (let i = 0; i < 150; i++) {
    const px = rnd() * 256, py = rnd() * 256, r = 9 + rnd() * 13, h = hue - 12 + rnd() * 24, tone = rnd() * 9;
    for (let k = 0; k < 24; k++) { const a = rnd() * 7, d = Math.sqrt(rnd()) * r; leaf(px + Math.cos(a) * d, py + Math.sin(a) * d, 2.8 + rnd() * 3, 1.5 + rnd() * 1.6, rnd() * 3.2, 21 + tone - Math.sin(a) * d / r * 8 + rnd() * 10, h); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const kept = new Map<string, THREE.MeshStandardMaterial>();
/** Sun that comes through leaves: the side turned from it is not dead, and against the light the edges glow. */
export function glow(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	#if NUM_DIR_LIGHTS > 0
	{ vec3 to_ = directionalLights[0].direction; float past_ = clamp(dot(-geometryViewDir, to_), 0.0, 1.0);
	reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * (.07 * clamp(.6 - dot(normal, to_), 0.0, 1.0) + .13 * past_ * past_ * past_) * vec3(1.05, 1.2, .55); }
	#endif`);
}
/** What crowns and bushes are covered with. `sway` bends them in the wind. */
export function canopy(dry = false, sway = 0): THREE.MeshStandardMaterial {
  const key = `${dry}${sway}`; let m = kept.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ map: leaves(dry), roughness: 1, vertexColors: true }); dress(m, { sway, clean: true, fuzz: 0.5 });
  const inner = m.onBeforeCompile, name = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => {
    inner.call(m, s, r); glow(s);
    // Ragged at the edge, closed in the middle; larger bunches lighter and darker over the small leaves.
    s.fragmentShader = s.fragmentShader.replace('#include <alphatest_fragment>', `
	if (diffuseColor.a < .7 && abs(dot(normalize(vNormal), normalize(vViewPosition))) < .55) discard;
	diffuseColor.a = 1.0; diffuseColor.rgb *= .35 + .65 * texture2D(map, vMapUv * .23 + .37).g / ${dry ? '.15' : '.171'};
	// Real leaves give back 5 to 10% of the light. The picture's mean is .07, .17, .02: this brings a crown to about .04, .065, .02.
	diffuseColor.rgb *= vec3(${dry ? '.6, .56, .7' : '.55, .39, .95'});`);
  };
  m.customProgramCacheKey = () => name + ' canopy';
  kept.set(key, m); return m;
}

/** One round mass of leaves: middle and half widths. `fine` rounds it more (80 faces instead of 20). */
export type Lobe = [x: number, y: number, z: number, rx: number, ry: number, fine?: number];

/** A crown of lobes, darker low down and deep inside. `scale`: repeats of the leaves for each unit of size. */
export function lobed(lobes: Lobe[], scale: number, seed: number, noBelow: boolean | number = false): THREE.BufferGeometry {
  const lo = Math.min(...lobes.map(l => l[1] - l[4])), hi = Math.max(...lobes.map(l => l[1] + l[4])), mid = new THREE.Vector3(0, lo * 0.65 + hi * 0.35, 0);
  const wide = Math.max(...lobes.map(l => Math.hypot(l[0], l[2]) + l[3])), v = new THREE.Vector3(), own = new THREE.Vector3(), all = new THREE.Vector3();
  const parts = lobes.map(([x, y, z, rx, ry, fine], n) => {
    const g = new THREE.IcosahedronGeometry(1, fine ?? 0), p = g.attributes.position!, pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [];
    for (let i = 0; i < p.count; i += 3) {
      const face = [0, 1, 2].map(k => {
        v.fromBufferAttribute(p, i + k);
        // The same push for every face that shares this corner, so that no cracks open.
        const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + n * 3.1 + seed) * 43758.5453, r = 0.8 + 0.4 * (h - Math.floor(h));
        return { dir: v.clone(), at: new THREE.Vector3(x + v.x * rx * r, y + v.y * ry * r, z + v.z * rx * r) };
      });
      if (noBelow && face.reduce((a, f) => a + f.dir.y, 0) < (noBelow === true ? -1.5 : noBelow)) continue;
      const flat = own.subVectors(face[1]!.at, face[0]!.at).cross(all.subVectors(face[2]!.at, face[0]!.at)), ax = Math.abs(flat.x), ay = Math.abs(flat.y), az = Math.abs(flat.z);
      for (const { dir, at } of face) {
        pos.push(at.x, at.y, at.z);
        own.copy(dir); own.y *= rx / ry; own.normalize(); all.subVectors(at, mid).normalize(); own.multiplyScalar(0.2).addScaledVector(all, 0.8).normalize(); nor.push(own.x, own.y, own.z);
        uv.push((ax > ay && ax > az ? at.z : at.x) * scale + n * 0.37, (ay >= ax && ay >= az ? at.z : at.y) * scale + n * 0.61);
        const up = (at.y - lo) / (hi - lo), out = Math.min(1, Math.hypot(at.x, at.z) / wide + up * 0.6), l = (0.72 + 0.46 * up) * (0.7 + 0.3 * out);
        col.push(l * (0.9 + 0.2 * up), l, l * (1.1 - 0.3 * up));
      }
    }
    g.dispose();
    const o = new THREE.BufferGeometry();
    for (const [name, a, size] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]] as const) o.setAttribute(name, new THREE.Float32BufferAttribute(a, size));
    return o;
  });
  return mergeGeometries(parts);
}

/** A round crown: a heart with lobes about it. `n` lobes reach `wide` out and from `low` to `high`. */
export function round(low: number, high: number, wide: number, n: number, fine: number, scale: number, seed: number, noBelow: boolean | number = false): THREE.BufferGeometry {
  const rnd = dice(131 + seed), tall = high - low, list: Lobe[] = n > 3 ? [[0, low + tall * 0.45, 0, wide * 0.68, tall * 0.38, fine]] : [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, a = i * 2.39996 + rnd(), r = wide * (0.38 + 0.09 * rnd()) * (n > 3 ? 1 : 1.35), out = (wide - r) * (n > 3 ? 0.55 + 0.5 * Math.sqrt(1 - t * t) : 0.8);
    list.push([Math.cos(a) * out, low + tall * (0.27 + 0.5 * t + 0.1 * (rnd() - 0.5)), Math.sin(a) * out, r, Math.min(r * 0.85, tall * 0.25), fine]);
  }
  return lobed(list, scale, seed, noBelow);
}

/** The plainest crown, for the far woods: a ring of five between a top and a bottom, ten faces. */
export function bud(low: number, high: number, wide: number, scale: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], tall = high - low, mid = low + tall * 0.45;
  const ring = Array.from({ length: 5 }, (_, i) => { const a = i / 5 * Math.PI * 2, q = wide * (i % 2 ? 0.88 : 1.08); return [Math.cos(a) * q, mid + (i % 2 ? 0.06 : -0.04) * tall, Math.sin(a) * q]; });
  const put = (p: number[]) => {
    const [x, y, z] = p as [number, number, number], up = (y - low) / tall, n = new THREE.Vector3(x / wide, (y - mid) / tall * 2.2 + 0.25, z / wide).normalize(), l = 0.74 + 0.46 * up;
    pos.push(x, y, z); nor.push(n.x, n.y, n.z); uv.push((x + y * 0.3) * scale, (z + y * 0.5) * scale); col.push(l * (0.9 + 0.2 * up), l, l * (1.1 - 0.3 * up));
  };
  for (let i = 0; i < 5; i++) { const a = ring[i]!, b = ring[(i + 1) % 5]!; [[0, high, 0], b, a, [0, low, 0], a, b].forEach(put); }
  const g = new THREE.BufferGeometry();
  for (const [name, a, size] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(a, size));
  return g;
}

/** A fir: skirts of branches one over another, their hems uneven. */
export function spire(low: number, high: number, wide: number, tiers: number, points: number, scale: number, seed: number): THREE.BufferGeometry {
  const rnd = dice(77 + seed), pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], step = (high - low) / (tiers + 0.7);
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers, base = low + step * t, top = Math.min(high, base + step * 2.1), r = wide * (1 - 0.72 * k), turn = rnd() * 7;
    const rim = Array.from({ length: points }, (_, i) => { const a = turn + i / points * Math.PI * 2, q = r * (i % 2 ? 0.94 : 1) * (0.93 + 0.14 * rnd()); return [Math.cos(a) * q, base + (i % 2 ? step * 0.14 : 0) + step * 0.1 * rnd(), Math.sin(a) * q] as const; });
    for (let i = 0; i < points; i++) for (const [x, y, z, tip] of [[...rim[(i + 1) % points]!, 0], [...rim[i]!, 0], [0, top, 0, 1]] as const) {
      pos.push(x, y, z);
      const n = Math.hypot(x, z) || 1; if (tip) nor.push(0, 1, 0); else nor.push(x / n * 0.72, 0.7, z / n * 0.72);
      uv.push((x + t * 0.3) * scale, (z + y * 0.5) * scale);
      const l = (0.48 + 0.5 * (y - low) / (high - low)) * (tip ? 0.9 : 1.12); col.push(l * 0.85, l, l * 1.05);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, a, size] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(a, size));
  return g;
}

/** Where crowns stand, seen from above, over a square `wide` metres across: each tree's shade in red, its surroundings in green. */
export function treeMap(trees: readonly { x: number; z: number; r: number }[], wide: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const x = c.getContext('2d')!, k = 1024 / wide;
  x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 1024); x.globalCompositeOperation = 'lighter';
  const blob = (px: number, pz: number, r: number, colour: string, solid: number) => { const g = x.createRadialGradient(px, pz, r * solid, px, pz, r); g.addColorStop(0, colour); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(px - r, pz - r, r * 2, r * 2); };
  for (const t of trees) { const px = (t.x / wide + 0.5) * 1024, pz = (t.z / wide + 0.5) * 1024; blob(px, pz, t.r * k * 1.35, '#e00000', 0.55); blob(px, pz, t.r * k * 3.2, '#004c00', 0.1); }
  const m = new THREE.CanvasTexture(c); m.flipY = false; m.anisotropy = 4;
  return m;
}
