// Shadows on the ground of everything that never moves: trees, rocks, buildings. Drawn once from above into two
// pictures, a sharp one near by and a wide one, and then only looked up. Moving things still use the shadow map.
import * as THREE from 'three';
import type { V3 } from '../contract.ts';

/** Things on this layer throw their shadow into these pictures. */
export const STILL = 3;
export function still(o: THREE.Object3D) { o.traverse(x => { if ((x as THREE.Mesh).isMesh) x.layers.enable(STILL); }); }

/** Presses everything flat onto the ground, along the sun's rays for its shadow, or straight down for its footprint. */
const press = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  uniforms: { uOff: { value: new THREE.Vector3() }, uLean: { value: new THREE.Vector2() }, uHalf: { value: 1 }, uInk: { value: new THREE.Vector3() } },
  vertexShader: /* glsl */`uniform vec3 uOff; uniform vec2 uLean; uniform float uHalf;
void main() {
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  p = instanceMatrix * p;
  #endif
  vec3 q = (modelMatrix * p).xyz - uOff; q.xz -= uLean * max(q.y, 0.0);
  gl_Position = vec4(q.xz / uHalf, 0.0, 1.0);
}`,
  fragmentShader: 'uniform vec3 uInk; void main() { gl_FragColor = vec4(uInk, 1.0); }',
});

export class GroundShade {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  private pictures: THREE.WebGLRenderTarget[];
  private stage = new THREE.Scene();
  private from = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private share = { value: 0.85 };
  private dirty = true; private half: number[];

  constructor(near_m: number, far_m: number) {
    this.pictures = [4, 0].map(samples => new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: false, samples, format: THREE.RGFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 }));
    this.from.layers.set(STILL); this.stage.overrideMaterial = press;
    const m = new THREE.ShadowMaterial({ color: 0x000000 }), half = this.half = [near_m / 2, far_m / 2];
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uNear: { value: this.pictures[0]!.texture }, uFar: { value: this.pictures[1]!.texture }, uShare: this.share });
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec2 vAt;\nvoid main() { vAt = position.xz;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', `#define NEAR_ ${half[0]!.toFixed(1)}
#define FAR_ ${half[1]!.toFixed(1)}
varying vec2 vAt; uniform sampler2D uNear, uFar; uniform float uShare;
#ifdef FINE
vec2 look_(sampler2D t, vec2 p, float half_, vec2 dx, vec2 dy) {
  vec2 q = p / (half_ * 2.0) + .5; dx /= half_ * 2.0; dy /= half_ * 2.0;
  // The dark spot under a thing has soft edges.
  return vec2(textureGrad(t, q, dx, dy).r, textureGrad(t, q, dx * 4.0 + vec2(.0015, 0.0), dy * 4.0 + vec2(0.0, .0015)).g);
}
vec2 still_() {
  float edge = max(abs(vAt.x), abs(vAt.y)), far = smoothstep(.85 * NEAR_, .98 * NEAR_, edge); vec2 dx = dFdx(vAt), dy = dFdy(vAt), c = vec2(0.0);
  if (far < 1.0) c = look_(uNear, vAt, NEAR_, dx, dy);
  if (far > 0.0 && edge < FAR_) c = mix(c, look_(uFar, vAt, FAR_, dx, dy), far);
  return c;
}
#else
vec2 still_() {
  vec2 n = vAt / (NEAR_ * 2.0) + .5, f = vAt / (FAR_ * 2.0) + .5; float edge = max(abs(vAt.x), abs(vAt.y));
  return edge < NEAR_ ? texture2D(uNear, n).rg : edge < FAR_ ? texture2D(uFar, f).rg : vec2(0.0);
}
#endif
void main() {`).replace('opacity * ( 1.0 - getShadowMask() )', '1.0 - pow(uShare * min(getShadowMask(), 1.0 - shut.r) + (1.0 - uShare) * (1.0 - .6 * shut.g), .4545)').replace('gl_FragColor =', 'vec2 shut = still_();\n\tgl_FragColor =');
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), m);
    this.mesh.receiveShadow = true;
  }
  /** Something was moved, or the sun was. */
  stale() { this.dirty = true; }
  /** Give the memory back while nobody looks here. */
  free() { for (const p of this.pictures) p.dispose(); this.dirty = true; }
  quality(q: number) { this.mesh.material.defines = q ? { FINE: '' } : {}; this.mesh.material.needsUpdate = true; for (const p of this.pictures) p.texture.anisotropy = [1, 2, 4][q]!; this.free(); }
  light(share: number) { this.share.value = share; }
  /** Draw the pictures again if they are out of date. `group` holds the things, its ground is at height `low`. */
  update(r: THREE.WebGLRenderer, group: THREE.Object3D, low: number, sun: V3) {
    if (!this.dirty) return; this.dirty = false;
    const u = press.uniforms, auto = r.autoClear, was = r.getRenderTarget(), color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    group.updateWorldMatrix(true, true);
    this.stage.children = [group]; r.autoClear = false; r.setClearColor(0, 1);
    (u.uOff!.value as THREE.Vector3).setFromMatrixPosition(group.matrixWorld); (u.uOff!.value as THREE.Vector3).y += low;
    this.pictures.forEach((p, i) => {
      u.uHalf!.value = this.half[i];
      r.setRenderTarget(p); r.clear();
      for (const [ink, lean] of [[[1, 0, 0], 1 / Math.max(sun.y, 0.05)], [[0, 1, 0], 0]] as [[number, number, number], number][]) {
        (u.uInk!.value as THREE.Vector3).set(...ink); (u.uLean!.value as THREE.Vector2).set(sun.x * lean, sun.z * lean); r.render(this.stage, this.from);
      }
    });
    this.stage.children = []; r.setRenderTarget(was); r.autoClear = auto; r.setClearColor(color, alpha);
  }
}
