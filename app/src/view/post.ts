// What is added to the finished picture at the highest quality: shade in corners, from the depth of each point (ambient
// occlusion in screen space). The scene is drawn into a picture of its own, with the same programs as for the screen,
// and then copied to the screen.
import * as THREE from 'three';

/** What thin grass writes as its alpha: under 1 while the occlusion is at work, which then leaves it, and what it
 *  stands on, unshaded. Grass would otherwise sit in black crosses. */
export const mark = { value: 1 };

const vertex = 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const depth = /* glsl */`
uniform sampler2D uDepth; uniform mat4 uProj, uInv; varying vec2 vUv;
/* The point seen at this place of the picture, as the camera sees it, m. */
vec3 at_(vec2 uv) {
  // Looked up at the middle of a dot and placed there too, or level ground seen aslant would shade itself in bands.
  ivec2 size = textureSize(uDepth, 0), i = clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1); vec2 mid = (vec2(i) + .5) / vec2(size);
  vec4 p = uInv * vec4(mid * 2.0 - 1.0, texelFetch(uDepth, i, 0).x * 2.0 - 1.0, 1.0); return p.xyz / p.w;
}`;

/** Half size, eight looks around each point. Red: how open it is. Green and blue: its distance, for the smoothing. */
const occlusion = depth + /* glsl */`
uniform sampler2D uColor;
void main() {
  vec3 p = at_(vUv); float far_ = -p.z;
  gl_FragColor = vec4(1.0, fract(min(far_ / 600.0, .999) * vec2(1.0, 255.0)), 1.0);
  if (far_ > 320.0) return;
  vec2 px = 1.0 / vec2(textureSize(uDepth, 0));
  // Which way the surface faces, from the neighbours that lie closest in depth: no false edges.
  vec3 r = at_(vUv + vec2(px.x, 0.0)) - p, l = p - at_(vUv - vec2(px.x, 0.0)), u = at_(vUv + vec2(0.0, px.y)) - p, d = p - at_(vUv - vec2(0.0, px.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  // How far it looks: larger for what is further off, never more than a tenth of the picture.
  float reach = clamp(far_ * .03, .8, 4.0), wide = min(reach * uProj[1][1] / far_ * .5, .1);
  if (wide / px.y < 2.0) return;
  float turn = fract(52.9829 * fract(dot(mod(gl_FragCoord.xy, 4.0), vec2(.0671, .00584)))) * 6.2832, shut = 0.0;
  for (int i = 0; i < 8; i++) {
    float k = (float(i) + .6) / 8.0, a = turn + float(i) * 2.39996;
    vec2 there = vUv + vec2(cos(a) * uProj[0][0] / uProj[1][1], sin(a)) * wide * k; vec3 v = at_(there) - p; float d2 = dot(v, v);
    // What stands far in front, such as the rocket before the ground, shades nothing.
    shut += max(dot(v, n) * inversesqrt(d2 + 1e-4) - .15 - far_ * .0004, 0.0) * max(1.0 - d2 / (reach * reach), 0.0) * step(.99, textureLod(uColor, there, 0.0).a);
  }
  gl_FragColor.r = 1.0 - min(shut * .8, .8) * (1.0 - smoothstep(150.0, 320.0, far_));
}`;

/** Shafts of light from the Sun: a quarter size, what is bright in the open sky smeared towards the eye from where the
 *  Sun stands in the picture. Whatever stands before the sky cuts them. */
const shafts = /* glsl */`
uniform sampler2D uColor, uDepth; uniform vec4 uSunOn; varying vec2 vUv;
void main() {
  vec2 step_ = (uSunOn.xy - vUv) / 24.0; float wide = uSunOn.w, sum = 0.0, fade = 1.0;
  vec2 at = vUv + step_ * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584))));
  for (int i = 0; i < 24; i++) {
    vec2 off = (at - uSunOn.xy) * vec2(wide, 1.0);
    if (at == clamp(at, 0.0, 1.0) && texture2D(uDepth, at).x >= 1.0) sum += smoothstep(.55, .95, dot(texture2D(uColor, at).rgb, vec3(.21, .72, .07))) * exp(-dot(off, off) * 9.0) * fade;
    else if (at != clamp(at, 0.0, 1.0)) sum += .25 * exp(-dot(off, off) * 9.0) * fade;
    at += step_; fade *= .965;
  }
  gl_FragColor = vec4(vec3(sum / 24.0), 1.0);
}`;

const compose = depth + /* glsl */`
uniform sampler2D uColor, uShade, uShafts; uniform vec3 uShaftColour;
void main() {
  vec4 c = texture2D(uColor, vUv); float far_ = min(-at_(vUv).z, 599.4), open_ = 0.0, all_ = 0.0;
  if (far_ < 320.0) {
    // Smoothed over the 4 by 4 pattern of the looks, but only across what is about as far off.
    vec2 px = 1.0 / vec2(textureSize(uShade, 0));
    for (int i = 0; i < 9; i++) {
      vec4 s = textureLod(uShade, vUv + vec2(i % 3 - 1, i / 3 - 1) * px * 1.5, 0.0);
      float w = max(1.0 - abs((s.g + s.b / 255.0) * 600.0 - far_) / (.3 + far_ * .02), 0.0) + 1e-4;
      open_ += s.r * w; all_ += w;
    }
    // Shade takes away light from the sky; what the sun lights brightly loses less of it.
    c.rgb *= mix(1.0, mix(open_ / all_, 1.0, .6 * smoothstep(.45, .9, dot(c.rgb, vec3(.21, .72, .07)))), clamp(c.a * 2.0 - 1.0, 0.0, 1.0));
  }
  // Light added to what is there, less to what is bright already.
  c.rgb += texture2D(uShafts, vUv).r * 1.6 * uShaftColour * (1.0 - c.rgb * .65);
  gl_FragColor = vec4(c.rgb, 1.0);
}`;

export class Post {
  private target = new THREE.WebGLRenderTarget(2, 2, { samples: 4, depthTexture: new THREE.DepthTexture(2, 2, THREE.UnsignedIntType) });
  private shade = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false });
  private glare = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false }); private eye = new THREE.Vector3();
  private u = { uShafts: { value: this.glare.texture }, uShaftColour: { value: new THREE.Vector3() }, uSunOn: { value: new THREE.Vector4() }, uDepth: { value: this.target.depthTexture }, uColor: { value: this.target.texture }, uShade: { value: this.shade.texture }, uProj: { value: new THREE.Matrix4() }, uInv: { value: new THREE.Matrix4() } };
  private full: THREE.Mesh; private cam = new THREE.OrthographicCamera(); private size = new THREE.Vector2();
  private occlusion = this.material(occlusion); private compose = this.material(compose); private shafts = this.material(shafts);
  constructor() {
    // Told that this is a screen, the renderer gives the same colours here as there, and compiles nothing twice.
    Object.assign(this.target, { isXRRenderTarget: true }); Object.assign(this.target.texture, { colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.full = new THREE.Mesh(g); this.full.frustumCulled = false;
  }
  private material(fragmentShader: string) { return new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: vertex, fragmentShader, depthTest: false, depthWrite: false }); }
  private pass(r: THREE.WebGLRenderer, m: THREE.Material, to: THREE.WebGLRenderTarget | null) { this.full.material = m; r.setRenderTarget(to); r.render(this.full, this.cam); }
  /** Gives the memory back while the quality is too low to use it. */
  rest() { this.target.dispose(); this.shade.dispose(); this.glare.dispose(); }
  /** `sun`: the way to it, and how strong its shafts are (0 where there is no air). */
  draw(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: { x: number; y: number; z: number }, strength: number) {
    const s = r.getDrawingBufferSize(this.size);
    if (this.target.width !== s.x || this.target.height !== s.y) { this.target.setSize(s.x, s.y); this.shade.setSize(Math.ceil(s.x / 2), Math.ceil(s.y / 2)); this.glare.setSize(Math.ceil(s.x / 4), Math.ceil(s.y / 4)); }
    mark.value = .5; r.setRenderTarget(this.target); r.render(scene, camera); mark.value = 1;
    this.u.uProj.value.copy(camera.projectionMatrix); this.u.uInv.value.copy(camera.projectionMatrixInverse);
    this.pass(r, this.occlusion, this.shade);
    // Only when the Sun is in the picture or near it.
    const at = this.eye.set(sun.x, sun.y, sun.z).transformDirection(camera.matrixWorldInverse);
    let lit = 0;
    if (at.z < -0.1 && strength > 0) {
      at.applyMatrix4(camera.projectionMatrix);
      const x = at.x * 0.5 + 0.5, y = at.y * 0.5 + 0.5, out = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5));
      lit = strength * Math.min(1, Math.max(0, (1.1 - out) / 0.5)); this.u.uSunOn.value.set(x, y, 0, s.x / s.y);
    }
    this.u.uShaftColour.value.set(1, 0.86, 0.66).multiplyScalar(lit);
    if (lit > 0) this.pass(r, this.shafts, this.glare);
    this.pass(r, this.compose, null);
  }
}
