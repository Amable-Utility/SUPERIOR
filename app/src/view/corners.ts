// Corners and the undersides of things get less light from the sky. How much is worked out once for every point
// of a model, by looking at it from many sides on the graphics card, and then kept with the model. Nothing per frame.
import * as THREE from 'three';
import { GROUND, SHADOW } from './outline.ts';

const N = 384, WIDE = 512;
/** Seen from one side: how far away the nearest thing is, for every direction of view. */
const far = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, uniforms: { uFrom: { value: new THREE.Vector3() }, uWay: { value: new THREE.Vector3() } },
  vertexShader: 'uniform vec3 uFrom, uWay; varying float vD; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vD = dot(p.xyz - uFrom, uWay); gl_Position = projectionMatrix * viewMatrix * p; }',
  fragmentShader: 'varying float vD; void main() { gl_FragColor = vec4(vD, 0.0, 0.0, 1.0); }',
});
/** One dot for each point of the models: is there something close by in this direction? */
const ask = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  uniforms: { uFar: { value: null }, uFrom: { value: new THREE.Vector3() }, uWay: { value: new THREE.Vector3() }, uSee: { value: new THREE.Matrix4() }, uReach: { value: 1 }, uSkin: { value: 0.01 }, uRows: { value: 1 } },
  vertexShader: /* glsl */`uniform sampler2D uFar; uniform vec3 uFrom, uWay; uniform mat4 uSee; uniform float uReach, uSkin, uRows; attribute float aNo; varying vec2 vSum;
void main() {
  float turn = max(-dot(normal, uWay), 0.0); vec3 p = position + normal * uSkin;
  vec4 c = uSee * vec4(p, 1.0); float gap = dot(p - uFrom, uWay) - texture2D(uFar, c.xy * .5 + .5).r;
  float shut = gap > uSkin ? exp(-gap / uReach) : 0.0;
  vSum = vec2(shut * turn, turn);
  gl_Position = vec4((mod(aNo, ${WIDE}.0) + .5) / ${WIDE}.0 * 2.0 - 1.0, (floor(aNo / ${WIDE}.0) + .5) / uRows * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = 1.0;
}`,
  fragmentShader: 'varying vec2 vSum; void main() { gl_FragColor = vec4(vSum, 0.0, 1.0); }',
});
const finish = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { uSum: { value: null } },
  vertexShader: 'varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'varying vec2 vU; uniform sampler2D uSum; void main() { vec2 s = texture2D(uSum, vU).rg; gl_FragColor = vec4(s.r / max(s.g, 1e-3), 0.0, 0.0, 1.0); }' });

/** Points spread evenly over a ball. */
const ways = (n: number) => Array.from({ length: n }, (_, i) => { const y = 1 - (i + 0.5) * 2 / n, r = Math.sqrt(1 - y * y), a = i * 2.39996; return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)); });

/** Makes a material use what was worked out. Points without a value stay as bright as before. */
function listen(m: THREE.Material) {
  if (m.userData.corners || !(m instanceof THREE.MeshStandardMaterial)) return;
  m.userData.corners = true;
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('void main() {', 'attribute float aShut; varying float vShut;\nvoid main() { vShut = aShut;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying float vShut;\nvoid main() {').replace('#include <aomap_fragment>', `#include <aomap_fragment>
	float open_ = 1.0 - .85 * vShut; reflectedLight.indirectDiffuse *= open_;
	reflectedLight.indirectSpecular *= saturate(pow(saturate(dot(geometryNormal, geometryViewDir)) + open_, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + open_);`);
  };
  m.customProgramCacheKey = () => 'corners';
  m.needsUpdate = true;
}

/**
 * Work it out for every mesh under `models`, with everything in `scene` that throws a shadow in the way.
 * `reach_m`: things further away than this hardly count.
 */
export function corners(r: THREE.WebGLRenderer, scene: THREE.Scene, models: THREE.Object3D[], reach_m: number, looks = 48) {
  const list: THREE.Mesh[] = [], box = new THREE.Box3(), a = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const m of models) { m.updateWorldMatrix(true, true); m.traverseVisible(o => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && o.layers.isEnabled(0) && o.material instanceof THREE.MeshStandardMaterial && !o.material.transparent && o.geometry.attributes.normal) list.push(o); }); }
  const total = list.reduce((n, m) => n + m.geometry.attributes.position!.count, 0); if (!total) return;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), no = Float32Array.from({ length: total }, (_, i) => i);
  let at = 0;
  for (const m of list) {
    const p = m.geometry.attributes.position!, n = m.geometry.attributes.normal!; nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < p.count; i++, at += 3) { a.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); box.expandByPoint(a); a.toArray(pos, at); a.fromBufferAttribute(n, i).applyMatrix3(nm).normalize().toArray(nor, at); }
  }
  const ball = box.getBoundingSphere(new THREE.Sphere()), R = ball.radius, rows = Math.ceil(total / WIDE), skin = Math.max(R * 2.5 / N, reach_m * 0.01);
  const dots = new THREE.BufferGeometry(); dots.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dots.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); dots.setAttribute('aNo', new THREE.BufferAttribute(no, 1));
  const points = new THREE.Points(dots, ask), room = new THREE.Scene(); points.frustumCulled = false; points.layers.enableAll(); room.add(points);
  const view = new THREE.WebGLRenderTarget(N, N, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const sum = new THREE.WebGLRenderTarget(WIDE, rows, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const out = new THREE.WebGLRenderTarget(WIDE, rows, { depthBuffer: false });
  const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0, R * 4); cam.layers.set(SHADOW); cam.layers.enable(GROUND);
  const was = { auto: r.autoClear, shadow: r.shadowMap.enabled, over: scene.overrideMaterial, back: scene.background, color: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), clip: r.localClippingEnabled };
  r.autoClear = false; r.shadowMap.enabled = false; r.localClippingEnabled = false; const u = ask.uniforms;
  r.setRenderTarget(sum); r.setClearColor(0, 0); r.clear();
  for (const d of ways(looks)) {
    // Looking along `way`, from outside, towards the models.
    const way = d.clone().negate(), from = ball.center.clone().addScaledVector(d, R * 2);
    cam.position.copy(from); cam.up.set(0, Math.abs(d.y) > 0.9 ? 0 : 1, Math.abs(d.y) > 0.9 ? 1 : 0); cam.lookAt(ball.center); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    (far.uniforms.uFrom!.value as THREE.Vector3).copy(from); (far.uniforms.uWay!.value as THREE.Vector3).copy(way);
    scene.overrideMaterial = far; r.setRenderTarget(view); r.setClearColor(new THREE.Color(1e9, 0, 0), 1); r.clear(); r.render(scene, cam);
    u.uFar!.value = view.texture; (u.uFrom!.value as THREE.Vector3).copy(from); (u.uWay!.value as THREE.Vector3).copy(way); (u.uSee!.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    u.uReach!.value = reach_m; u.uSkin!.value = skin; u.uRows!.value = rows; r.setRenderTarget(sum); r.render(room, cam);
  }
  scene.overrideMaterial = was.over;
  finish.uniforms.uSum!.value = sum.texture; const full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), finish); full.frustumCulled = false; room.clear(); room.add(full);
  full.layers.enableAll(); r.setRenderTarget(out); r.render(room, cam);
  const got = new Uint8Array(WIDE * rows * 4); r.readRenderTargetPixels(out, 0, 0, WIDE, rows, got);
  r.setRenderTarget(null); r.autoClear = was.auto; r.shadowMap.enabled = was.shadow; r.setClearColor(was.color, was.alpha); r.localClippingEnabled = was.clip;
  for (const x of [view, sum, out]) x.dispose(); dots.dispose(); full.geometry.dispose();
  // Models are shared between parts, so each place gets its own values beside the shared shape.
  let k = 0;
  for (const m of list) {
    const g = new THREE.BufferGeometry(), old = m.geometry as THREE.BufferGeometry, n = old.attributes.position!.count, shut = new Uint8Array(n);
    for (let i = 0; i < n; i++) shut[i] = got[k++ * 4]!;
    for (const [name, x] of Object.entries(old.attributes)) if (name !== 'aShut') g.setAttribute(name, x);
    g.setIndex(old.index); g.groups = old.groups; g.boundingSphere = old.boundingSphere; g.boundingBox = old.boundingBox;
    g.setAttribute('aShut', new THREE.BufferAttribute(shut, 1, true)); m.geometry = g; listen(m.material as THREE.Material);
  }
}
