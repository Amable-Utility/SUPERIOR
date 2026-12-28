// Flames, smoke, vapour and the glow of re-entry. Smoke moves and grows on the graphics card: the processor
// only writes down where and when each puff was born.
import * as THREE from 'three';
import type { BodyPose, EngineMount, Layout, Moment, V3 } from '../contract.ts';
import { withBoosters, withSides } from '../kit.ts';
import { add, clamp, len, scale, smooth, sub, turn, unit, v } from './math.ts';

interface Flame { hot: number; edge: number; bright: number; length: number; smoke: number; tint: number }
const flames: Record<string, Flame> = {
  lox_kerosene: { hot: 0xffd890, edge: 0xff6410, bright: 1.25, length: 13, smoke: 0.7, tint: 0xb9b0a6 },
  lox_alcohol: { hot: 0xfff0cc, edge: 0xff8f3a, bright: 1.1, length: 12, smoke: 0.14, tint: 0xe4e2de },
  lox_hydrogen: { hot: 0xcfe2ff, edge: 0x7f9dff, bright: 0.55, length: 10, smoke: 0.05, tint: 0xffffff },
  composite_solid: { hot: 0xfff6d8, edge: 0xffa23c, bright: 2.0, length: 15, smoke: 1, tint: 0xe6e1d8 },
  nitrous_hybrid: { hot: 0xffe8c4, edge: 0xff8a3c, bright: 1.0, length: 11, smoke: 0.3, tint: 0xcfcac2 },
  storable: { hot: 0xffe3cc, edge: 0xd98a70, bright: 0.35, length: 9, smoke: 0.05, tint: 0xd8b9a0 },
  xenon: { hot: 0xc8e4ff, edge: 0x5aa0ff, bright: 0.5, length: 6, smoke: 0, tint: 0xffffff },
};
const lookOf = (e: EngineMount) => flames[e.engine.propellant] ?? flames.storable!;

const plumeV = /* glsl */`
varying float vS; varying vec3 vN, vP;
uniform float uLen, uWide, uR;
void main() {
  vS = 1.0 - uv.y;
  float grow = uR * (1.0 + uWide * (1.0 - exp(-vS * 3.0)) + .25 * vS) * (1.0 - .55 * smoothstep(.55, 1.0, vS) / (1.0 + uWide));
  vec3 p = vec3(position.x * grow, -vS * uLen, position.z * grow);
  vec4 m = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * vec3(position.x, 0.0, position.z)); vP = -m.xyz;
  gl_Position = projectionMatrix * m;
}`;
const plumeF = /* glsl */`
varying float vS; varying vec3 vN, vP;
uniform vec3 uHot, uEdge; uniform float uGain, uTime, uShock, uWide;
float h(float n) { return fract(sin(n) * 43758.5); }
float n1(float x) { float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float f = abs(dot(normalize(vN), normalize(vP)));
  float body = pow(f, 1.4 + uWide * .25), along = pow(1.0 - vS, 1.25) * smoothstep(0.0, .015, vS + .008);
  float flick = .8 + .4 * n1(vS * 9.0 - uTime * 26.0) * (.3 + vS);
  float shock = 1.0 + uShock * pow(.5 + .5 * cos(vS * 62.0), 6.0) * (1.0 - smoothstep(.0, .38, vS)) * f;
  float a = body * along * flick * shock * uGain;
  // Covers part of what is behind it, so that it keeps its colour against a bright sky.
  gl_FragColor = vec4(mix(uEdge, uHot, clamp(f * f * (1.15 - vS * 2.2), 0.0, 1.0)) * a, clamp(a * .75, 0.0, .92));
  #include <colorspace_fragment>
}`;

const puffV = /* glsl */`
attribute vec3 aPos, aVel; attribute vec4 aLife, aTint;   // born, lasts, start size, growth
uniform vec3 uOrigin; uniform float uNow, uMin;
varying vec2 vUv; varying vec4 vTint; varying float vAge, vSeed;
#ifdef SOFT
uniform vec3 uFlame; uniform float uGlow, uReach, uGround; varying vec2 vTurned; varying vec4 vGlow; varying float vHigh;
#endif
void main() {
  float age = uNow - aLife.x, k = age / aLife.y;
  if (aLife.y <= 0.0 || age < 0.0 || k >= 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 p = aPos + aVel * (1.0 - exp(-1.3 * age)) / 1.3 - uOrigin;
  float size = aLife.z + aLife.w * pow(age, .62);
  vec4 m = viewMatrix * vec4(p, 1.0);
  vSeed = fract(aLife.x * 7.31 + aPos.x * .13 + aPos.y * .07);
  float a = vSeed * 6.28 + age * (vSeed - .5) * .25, c = cos(a), s = sin(a);
  vec2 turned = mat2(c, s, -s, c) * position.xy; m.xy += turned * size;
  #ifdef SOFT
  vec3 to = uFlame - p; float d = length(to); vTurned = turned; vGlow = vec4((viewMatrix * vec4(to / max(d, .01), 0.0)).xyz, uGlow / (1.0 + d * d / (uReach * uReach)));
  vHigh = (p.y + (transpose(mat3(viewMatrix)) * vec3(turned * size, 0.0)).y - uGround) / (size * .35);
  #endif
  gl_Position = projectionMatrix * m;
  // A puff right in front of the camera would hide everything.
  vUv = position.xy; vAge = k; vTint = aTint; vTint.a *= smoothstep(uMin * .4, uMin * 2.0, -m.z);
}`;
const puffF = /* glsl */`
varying vec2 vUv; varying vec4 vTint; varying float vAge, vSeed;
uniform vec3 uLight; uniform sampler2D uNoise;
#ifdef SOFT
uniform vec3 uGlowC, uTo; varying vec2 vTurned; varying vec4 vGlow; varying float vHigh;
#endif
void main() {
  float r = length(vUv);
  float n = texture2D(uNoise, vUv * .14 + vSeed * vec2(3.7, 9.1)).r;
  float a = (1.0 - smoothstep(.15, 1.0, r + (n - .5) * .75)) * vTint.a * (1.0 - vAge) * smoothstep(0.0, .03, vAge + .012);
  #ifdef SOFT
  a *= clamp(vHigh, 0.0, 1.0);
  if (a < .004) discard;
  // Each puff is shaded like a lumpy ball: bright towards the sun, and lit from inside by the flame.
  vec2 lump = vec2(dFdx(n), dFdy(n)); lump *= .35 / max(length(lump), 1e-4) * smoothstep(0.0, .01, length(lump));
  vec3 ball = normalize(vec3(vTurned - lump, sqrt(max(1.0 - r * r, .05)))), base = uLight * (.72 + .5 * n) * (.62 + .62 * smoothstep(-.7, 1.0, dot(ball, uTo)));
  gl_FragColor = vec4(vTint.rgb * (base + uGlowC * vGlow.w * (.35 + .65 * max(dot(ball, vGlow.xyz), 0.0)) * (.5 + n)), a);
  #else
  if (a < .004) discard;
  gl_FragColor = vec4(vTint.rgb * uLight * (.72 + .5 * n), a);
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Soft lumps, worked out once. Reading a picture is far cheaper than working it out for every puff. */
function cloudy(): THREE.Texture {
  const n = 128, out = new Uint8Array(n * n * 4), sum = new Float32Array(n * n);
  for (const [cells, k] of [[16, 0.6], [32, 0.28], [64, 0.12]] as const) {
    const g = Array.from({ length: cells * cells }, Math.random), at = (x: number, y: number) => g[(y % cells) * cells + x % cells]!;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = x / n * cells, v = y / n * cells, i = Math.floor(u), j = Math.floor(v), a = smooth(0, 1, u - i), b = smooth(0, 1, v - j);
      sum[y * n + x]! += k * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
    }
  }
  sum.forEach((s, i) => out.fill(Math.round(s * 255), i * 4, i * 4 + 4));
  const t = new THREE.DataTexture(out, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

const POOL = 1500;

export class Fire {
  readonly group = new THREE.Group();
  readonly light = new THREE.PointLight(0xffa860, 0, 0, 2);
  private plumes: { mount: EngineMount; meshes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] }[] = [];
  private cone = new THREE.CylinderGeometry(1, 1, 1, 24, 28, true).translate(0, 0.5, 0);
  private puffs: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private next = 0;
  private cloud: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private glow: THREE.Sprite;
  private last = new Map<number, { t: number; at: V3 }>();
  private sum = 0;
  amount = 1;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [k, n] of [['aPos', 3], ['aVel', 3], ['aLife', 4], ['aTint', 4]] as const) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(POOL * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a);
    }
    this.puffs = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: puffV, fragmentShader: puffF, transparent: true, depthWrite: false,
      uniforms: { uOrigin: { value: new THREE.Vector3() }, uNow: { value: 0 }, uMin: { value: 10 }, uLight: { value: new THREE.Color(1.5, 1.45, 1.4) }, uNoise: { value: cloudy() },
        uFlame: { value: new THREE.Vector3() }, uGlow: { value: 0 }, uReach: { value: 10 }, uGround: { value: 0 }, uGlowC: { value: new THREE.Color() }, uTo: { value: new THREE.Vector3() } } }));
    this.puffs.frustumCulled = false; this.puffs.renderOrder = 5;
    this.cloud = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 1, 1, 40, 12, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: 'varying vec2 vU; varying vec3 vN,vP; void main(){ vU=uv; vec4 m=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vP=-m.xyz; gl_Position=projectionMatrix*m; }',
      fragmentShader: 'varying vec2 vU; varying vec3 vN,vP; uniform float uA; uniform vec3 uC; void main(){ float f=abs(dot(normalize(vN),normalize(vP))); gl_FragColor=vec4(pow(uC,vec3(.4545)),uA*smoothstep(0.,.35,vU.y)*smoothstep(1.,.55,vU.y)*(1.-f*.75)); }',
    }));
    this.cloud.visible = false;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d')!, r = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,240,220,1)'); r.addColorStop(0.3, 'rgba(255,150,70,.6)'); r.addColorStop(1, 'rgba(255,60,20,0)');
    x.fillStyle = r; x.fillRect(0, 0, 64, 64);
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    this.glow.visible = false;
    this.group.add(this.puffs, this.cloud, this.glow, this.light);
  }

  setLayout(bare: Layout) {
    const layout = withSides(bare);
    for (const p of this.plumes) for (const m of p.meshes) { this.group.remove(m); m.material.dispose(); }
    this.plumes = layout.engines.map(mount => {
      const f = lookOf(mount);
      return { mount, meshes: mount.mouths.map(() => {
        const m = new THREE.Mesh(this.cone, new THREE.ShaderMaterial({ vertexShader: plumeV, fragmentShader: plumeF, transparent: true, depthWrite: false,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: {
            uHot: { value: new THREE.Color(f.hot) }, uEdge: { value: new THREE.Color(f.edge) }, uGain: { value: 0 }, uTime: { value: 0 },
            uShock: { value: 0 }, uLen: { value: 1 }, uWide: { value: 0 }, uR: { value: mount.mouth_radius_m } } }));
        m.frustumCulled = false; m.visible = false; m.renderOrder = 6; this.group.add(m); return m;
      }) };
    });
    this.clear();
  }

  /** Smoke is as bright and as warm as the light that falls on it. */
  lit(white: [number, number, number]) {
    (this.puffs.material.uniforms.uLight!.value as THREE.Color).setRGB(white[0] * 1.2, white[1] * 1.2, white[2] * 1.2);
    const most = Math.max(...white, 1e-3), k = Math.min(1, most / 3); (this.cloud.material.uniforms.uC!.value as THREE.Color).setRGB(white[0] / most * k, white[1] / most * k, white[2] / most * k);
  }

  /** Shaded puffs that end softly at the ground, or plain ones. */
  soft(on: boolean) { const m = this.puffs.material; m.defines = on ? { SOFT: '' } : {}; m.needsUpdate = true; }
  /** The direction of the sun, as the camera sees it. */
  sunSeen(to: V3, camera: THREE.Camera) { (this.puffs.material.uniforms.uTo!.value as THREE.Vector3).set(to.x, to.y, to.z).transformDirection(camera.matrixWorldInverse); }

  clear() {
    (this.puffs.geometry.attributes.aLife as THREE.BufferAttribute).array.fill(0);
    this.puffs.geometry.attributes.aLife!.needsUpdate = true;
    this.last.clear();
  }

  private puff(at: V3, vel: V3, born: number, lasts: number, size: number, growth: number, tint: THREE.Color, alpha: number) {
    const i = this.next, a = this.puffs.geometry.attributes as unknown as Record<string, THREE.InstancedBufferAttribute>;
    this.next = (i + 1) % POOL;
    a.aPos!.setXYZ(i, at.x, at.y, at.z); a.aVel!.setXYZ(i, vel.x, vel.y, vel.z);
    a.aLife!.setXYZW(i, born, lasts, size, growth); a.aTint!.setXYZW(i, tint.r, tint.g, tint.b, alpha);
    for (const k of ['aPos', 'aVel', 'aLife', 'aTint']) { a[k]!.addUpdateRange(i * a[k]!.itemSize, a[k]!.itemSize); a[k]!.needsUpdate = true; }
  }

  update(m: Moment | null, origin: V3, clock: number, groundY: number, layout: Layout | null, viewDist: number) {
    this.light.intensity = 0; this.cloud.visible = false; this.glow.visible = false;
    for (const p of this.plumes) for (const x of p.meshes) x.visible = false;
    this.puffs.visible = !!m;
    if (!m || !layout) return;
    const u = this.puffs.material.uniforms;
    (u.uOrigin!.value as THREE.Vector3).set(origin.x, origin.y, origin.z);
    u.uNow!.value = m.time_s; u.uMin!.value = viewDist * 0.12;
    const air = Math.exp(-Math.max(m.height_m, 0) / 7200);
    u.uGlow!.value = 0; u.uGround!.value = m.height_m < 3000 ? groundY - origin.y : -1e9;

    withBoosters(m.bodies, layout).forEach((b, bi) => {
      if (!b.engine_on || b.down) { this.last.delete(b.stages[1]); return; }
      const p = this.plumes.find(x => x.mount.stage === b.stages[1] - 1);
      if (!p) return;
      this.burn(p, b, bi, m, origin, clock, air, groundY);
    });

    const b = m.bodies[0]!, speed = len(b.velocity);
    // Water squeezed out of the air near the speed of sound.
    const near = smooth(0.9, 0.99, m.mach) * (1 - smooth(1.04, 1.2, m.mach)) * smooth(9000, 22000, m.dynamic_pressure_pa);
    if (near > 0.02 && !b.down) {
      const s = layout.stages[b.stages[1] - 1]!, top = layout.stages[b.stages[0]]!.top_m, r = layout.diameter_m;
      const at = sub(add(b.position, turn(b.attitude, v(0, s.bottom_m + (top - s.bottom_m) * 0.6, 0))), origin);
      this.cloud.visible = true; this.cloud.position.set(at.x, at.y, at.z);
      this.cloud.quaternion.set(b.attitude.x, b.attitude.y, b.attitude.z, b.attitude.w);
      this.cloud.scale.set(r * 1.7, r * 2.2, r * 1.7); this.cloud.material.uniforms.uA!.value = near * 0.55;
    }
    // Air glowing in front of something fast.
    const heat = Math.sqrt(1.2 * air) * (speed / 1000) ** 3, falling = b.velocity.y < 0 || !b.engine_on;
    if (heat > 0.6 && falling && !b.down) {
      const s = layout.stages[b.stages[1] - 1]!, dir = unit(b.velocity), w = layout.parts.filter(x => x.stage < b.stages[1] && x.stage >= b.stages[0]).reduce((a, x) => Math.max(a, x.part.diameter_m), 0);
      const at = sub(add(add(b.position, turn(b.attitude, v(0, s.bottom_m, 0))), dir, w * 0.15), origin);
      this.glow.visible = true; this.glow.position.set(at.x, at.y, at.z);
      this.glow.scale.setScalar(w * (1.6 + clamp(heat / 12) * 1.8)); this.glow.material.opacity = clamp(heat / 8);
    }
  }

  private burn(p: Fire['plumes'][number], b: BodyPose, bi: number, m: Moment, origin: V3, clock: number, air: number, groundY: number) {
    const f = lookOf(p.mount), n = p.meshes.length, r = p.mount.mouth_radius_m;
    // Less air outside lets the flame spread.
    const wide = clamp(0.5 * Math.pow(1 / Math.max(air, 1e-5), 0.32) - 0.5, 0, 9);
    const long = r * 2 * f.length * (0.55 + 0.45 * b.throttle) * (1 + wide * 0.22);
    const dir = turn(b.attitude, unit(v(b.swivel[0], -1, b.swivel[1])));
    // The middle engine is the first to stop.
    const lit = p.mount.mouths.map((_, i) => b.engines >= n || i >= n - b.engines);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(dir.x, dir.y, dir.z));
    p.meshes.forEach((x, i) => {
      if (!lit[i]) return;
      const at = sub(add(b.position, turn(b.attitude, p.mount.mouths[i]!)), origin);
      x.visible = true; x.position.set(at.x, at.y, at.z); x.quaternion.copy(q);
      const u = x.material.uniforms;
      u.uLen!.value = long; u.uWide!.value = wide; u.uTime!.value = clock + i * 3.7;
      u.uGain!.value = f.bright * (0.5 + 0.5 * b.throttle) / (1 + wide * 0.75); u.uShock!.value = 0.9 * (1 - smooth(0.4, 3, wide));
    });
    const mouth = add(b.position, turn(b.attitude, v(0, p.mount.mouths[0]!.y, 0)));
    if (!bi) {
      const l = sub(add(mouth, dir, r * 4), origin);
      this.light.position.set(l.x, l.y, l.z); this.light.color.set(f.edge); this.light.intensity = f.bright * r * r * n * 3000 * air;
      const u = this.puffs.material.uniforms; (u.uFlame!.value as THREE.Vector3).set(l.x, l.y, l.z); (u.uGlowC!.value as THREE.Color).set(f.edge); u.uGlow!.value = 26 * f.bright * (0.5 + 0.5 * b.throttle); u.uReach!.value = r * Math.sqrt(n) * 3.2;
    }
    // Smoke: one puff per stretch of path, so a fast rocket leaves no gaps.
    const was = this.last.get(b.stages[1]), all = r * Math.sqrt(n), dt = was ? m.time_s - was.t : 0;
    this.last.set(b.stages[1], { t: m.time_s, at: mouth });
    if (!was || dt <= 0 || dt > 3) return;
    const tint = new THREE.Color(f.tint), h = mouth.y - groundY, density = f.smoke * smooth(0.01, 0.12, air);
    const gone = len(sub(mouth, was.at)), end = add(mouth, dir, Math.min(long * 0.55, Math.max(h, 0)));
    if (density > 0.03 && h > all * 6) {
      const pace = gone / dt;
      this.sum += Math.max(gone / (all * 3.5 + pace * 0.07), dt * 5) * this.amount;
      const count = Math.min(24, Math.floor(this.sum)); this.sum -= Math.floor(this.sum);
      for (let i = 0; i < count; i++) {
        const k = (i + Math.random()) / count, at = add(end, sub(was.at, mouth), 1 - k);
        this.puff(at, add(scale(dir, 14), v(Math.random() - .5, Math.random() - .5, Math.random() - .5), all), m.time_s - dt * (1 - k), 24 + Math.random() * 20, all * 1.5 + pace * 0.035, all * 0.95, tint, density * 0.62);
      }
    }
    // Clouds rolling out of the flame trench.
    const near = 1 - smooth(all * 10, all * 34, h);
    if (near > 0.02) {
      const steam = tint.clone().lerp(new THREE.Color(0xffffff), 0.45), want = dt * 34 * near * this.amount * (0.35 + f.smoke), count = Math.floor(want + Math.random());
      for (let i = 0; i < Math.min(count, 24); i++) {
        const side = Math.random() < 0.5 ? -1 : 1, a = (Math.random() - 0.5) * 1.5, s = all * (6 + Math.random() * 15);
        this.puff({ x: mouth.x + (Math.random() - .5) * all * 2, y: groundY + all * (0.5 + Math.random()), z: mouth.z + side * all * 2.4 },
          v(Math.sin(a) * s, all * (0.5 + Math.random() * 2.4), side * Math.cos(a) * s), m.time_s, 14 + Math.random() * 20, all * 1.4, all * 1.9, steam, (0.5 + 0.35 * near) * (0.4 + 0.6 * f.smoke));
      }
    }
  }
}
