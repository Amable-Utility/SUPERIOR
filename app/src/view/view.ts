// The one 3D picture behind every screen.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BodyPose, DroneLook, Layout, Moment, Site, V3 } from '../contract.ts';
import { DroneModel } from './drone.ts';
import { Fire } from './fire.ts';
import { add, clamp, cross, len, mix, padAxes, scale, smooth, sub, turn, unit, upAt, v } from './math.ts';
import { GROUND, SHADOW } from './outline.ts';
import { Rocket } from './rocket.ts';
import { Field, Place } from './site.ts';
import { EARTH_R, Sky } from './sky.ts';

export type CameraMode = 'orbit' | 'chase' | 'ground' | 'onboard';
export interface Insets { left: number; right: number; top: number; bottom: number }

const FOV = 38;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 1e5);
  readonly rocket = new Rocket();
  readonly place = new Place();
  readonly fire = new Fire();
  readonly drone = new DroneModel();
  readonly field = new Field();
  readonly sky: Sky;
  readonly sunDir = unit(v(0.55, 0.62, 0.56));
  private sun = new THREE.DirectionalLight(0xfff1dc, 3.3);
  private fill = new THREE.HemisphereLight(0xa9c8ff, 0x6b6152, 0.7);
  moment: Moment | null = null;
  /** The drone right now. While it is set, the picture shows the flying field instead of the pad. */
  flyer: DroneLook | null = null;
  /** Lean of the drone's camera, radians. Down is negative. */
  gaze = -0.15;
  private behind = 0; private step = 0;
  mode: CameraMode = 'orbit';
  yaw = 0.6; pitch = 0.08; dist = 200; private wantDist = 200;
  /** Height on the rocket that the camera looks at while it stands on the pad. */
  look = 50; private wantLook = 50;
  private insets: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private origin = v();
  private axes: [V3, V3, V3] = padAxes(28.6, -80.6);
  private shaded = '';
  private mid = 0; private canopy = 0; private ruin: V3 | null = null; private swing: { yaw: number; pitch: number } | null = null;
  /** The land around the pad is painted by the sky and takes no shadows. This sheet lays them under a wreck. */
  private shadowed = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.42 }));
  private live = false;
  private dirty = true;
  private quality = 2; private slow = 0; private quick = 0;
  private lastT = 0; private clock = 0;
  private frames = new Set<(dt: number) => void>();
  onPick: ((part: number | null) => void) | null = null;
  onHover: ((name: string | null, x: number, y: number) => void) | null = null;
  readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: location.search === '?test' });
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true; r.localClippingEnabled = true;
    this.sky = new Sky(() => this.redraw());
    this.scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
    // The map is made again only when what it shows has changed.
    this.sun.shadow.autoUpdate = false; this.sun.shadow.camera.layers.set(SHADOW);
    this.scene.add(this.sky.mesh, this.sun, this.sun.target, this.fill, this.rocket.group, this.place.group, this.fire.group, this.drone.group, this.field.group);
    this.shadowed.receiveShadow = true; this.shadowed.visible = false; this.scene.add(this.shadowed);
    this.drone.group.visible = this.field.group.visible = false;
    this.setQuality(location.search === '?test' ? 0 : matchMedia('(pointer: coarse)').matches ? 1 : 2);
    this.listen();
    new ResizeObserver(() => this.redraw()).observe(canvas);
    requestAnimationFrame(t => this.tick(t));
  }

  redraw() { this.dirty = true; }
  setLive(on: boolean) { this.live = on; this.redraw(); }
  onFrame(fn: (dt: number) => void) { this.frames.add(fn); return () => { this.frames.delete(fn); }; }
  setInsets(i: Insets) { this.insets = i; this.redraw(); }

  private setQuality(q: number) {
    this.quality = q; this.sky.quality(q); this.fire.amount = [0.4, 0.7, 1][q]!;
    this.sun.shadow.mapSize.setScalar(q ? 2048 : 1024); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; this.shaded = '';
  }

  async setRocket(layout: Layout, site: Site, progress?: (done: number, all: number) => void) {
    this.axes = padAxes(site.latitude_deg, site.longitude_deg);
    this.sky.setSurface(site.surface);
    const first = !this.rocket.layout, before = this.rocket.layout?.length_m;
    const [ok] = await Promise.all([this.rocket.setLayout(layout, progress), this.place.set(site, layout, this.sunDir)]);
    if (!ok) return;
    this.fire.setLayout(layout);
    if (this.mode === 'chase') this.setMode('chase');
    else if (first || !before || Math.abs(before / layout.length_m - 1) > 0.25) this.frame(); else this.wantLook = clamp(this.wantLook, 0, layout.length_m);
    this.redraw();
  }

  /** Go to the flying field, or back to the pad with null. */
  async setField(site: Site | null, look: DroneLook | null) {
    const on = !!site && !!look;
    if (on) { this.axes = padAxes(site.latitude_deg, site.longitude_deg); this.sky.setSurface(site.surface); if (!this.flyer) { this.yaw = 0; this.pitch = 0.3; this.dist = this.wantDist = 2.2; } }
    this.flyer = look; this.shaded = '';
    this.drone.group.visible = this.field.group.visible = on; this.rocket.group.visible = this.place.group.visible = this.fire.group.visible = !on;
    this.redraw();
    if (on) { await this.field.set(site, this.sunDir); this.redraw(); }
  }
  /** After the field: the pad's own ground and light again. */
  backToPad(site: Site) { void this.setField(null, null); this.axes = padAxes(site.latitude_deg, site.longitude_deg); this.sky.setSurface(site.surface); this.mode = 'orbit'; this.yaw = 0.6; this.pitch = 0.08; this.frame(true); }

  /** Show the whole rocket on the pad. */
  frame(jump = false) {
    const l = this.rocket.layout; if (!l) return;
    const { clientWidth: w, clientHeight: h } = this.canvas, i = this.insets;
    const free = Math.max(0.3, (h - i.top - i.bottom) / h), wide = Math.max(0.2, (w - i.left - i.right) / h);
    const t = Math.tan(FOV * Math.PI / 360);
    this.wantDist = Math.max(l.length_m * 0.56 / free, l.diameter_m * 1.3 / wide) / t;
    this.wantLook = l.length_m / 2;
    if (jump) { this.dist = this.wantDist; this.look = this.wantLook; }
    this.redraw();
  }
  /** Move in on one part. */
  focus(index: number) {
    const p = this.rocket.layout?.parts[index]; if (!p) return;
    this.wantLook = p.base_m + p.part.length_m / 2;
    this.wantDist = Math.max(p.part.length_m, p.part.diameter_m * 1.2) * 0.95 / Math.tan(FOV * Math.PI / 360);
    this.redraw();
  }
  setMode(mode: CameraMode) {
    this.mode = mode;
    if (this.flyer) { this.yaw = 0; this.pitch = 0.3; this.wantDist = 2.2; this.redraw(); return; }
    const l = this.rocket.layout;
    if (l && mode === 'chase') {
      // The rocket and as much again of its flame, in the part of the page that is free.
      const h = this.canvas.clientHeight, free = Math.max(0.3, (h - this.insets.top - this.insets.bottom) / h);
      this.wantDist = Math.max(l.length_m * 0.82 / free / Math.tan(FOV * Math.PI / 360), 12); this.pitch = 0.1;
    }
    this.redraw();
  }

  private listen() {
    const c = this.canvas, down = new Map<number, { x: number; y: number }>();
    let moved = 0, gap = 0;
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); down.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; gap = 0; });
    c.addEventListener('pointermove', e => {
      const was = down.get(e.pointerId);
      if (!was) { if (e.pointerType === 'mouse' && !this.flyer) this.onHover?.(this.rocket.inside(this.ray(e.clientX, e.clientY)), e.clientX, e.clientY); return; }
      const dx = e.clientX - was.x, dy = e.clientY - was.y;
      down.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved += Math.abs(dx) + Math.abs(dy);
      if (down.size === 2) {
        const [a, b] = [...down.values()] as [{ x: number; y: number }, { x: number; y: number }], g = Math.hypot(a.x - b.x, a.y - b.y);
        if (gap) this.zoom(gap / g); gap = g; this.slide(dy / 2);
      } else if (e.buttons & 6 || e.shiftKey) this.slide(dy);
      else { this.swing = null; this.yaw -= dx * 0.006; this.pitch = clamp(this.pitch + dy * 0.005, this.moment && !this.flyer ? -1.4 : -0.05, 1.5); }
      this.redraw();
    });
    const up = (e: PointerEvent) => {
      if (down.delete(e.pointerId) && moved < 6 && e.type === 'pointerup' && this.mode === 'orbit') this.onPick?.(this.rocket.pick(this.ray(e.clientX, e.clientY)));
      gap = 0;
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => this.onHover?.(null, 0, 0));
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('dblclick', e => { const p = this.mode === 'orbit' ? this.rocket.pick(this.ray(e.clientX, e.clientY)) : null; if (p !== null) this.focus(p); else if (this.mode === 'orbit') this.frame(); });
    c.addEventListener('wheel', e => { e.preventDefault(); if (e.shiftKey) this.slide(-(e.deltaY || e.deltaX) * 0.5); else this.zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016)); }, { passive: false });
    c.addEventListener('webglcontextrestored', () => this.redraw());
  }
  private ray(x: number, y: number) {
    const b = this.canvas.getBoundingClientRect(), r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x - b.left) / b.width * 2 - 1, 1 - (y - b.top) / b.height * 2), this.camera);
    return r;
  }
  zoom(k: number) { if (this.flyer) { this.wantDist = clamp(this.wantDist * k, 0.7, 25); this.redraw(); return; } const l = this.rocket.layout?.length_m ?? 50; this.wantDist = clamp(this.wantDist * k, l * 0.03 + 0.4, this.mode === 'chase' ? l * 60 + 2000 : l * 12 + 60); this.redraw(); }
  private slide(px: number) {
    if (this.mode !== 'orbit') return;
    const l = this.rocket.layout?.length_m ?? 50;
    this.wantLook = this.look = clamp(this.look + px * this.dist * 2 * Math.tan(FOV * Math.PI / 360) / this.canvas.clientHeight, 0, l);
  }

  private tick(t: number) {
    requestAnimationFrame(x => this.tick(x));
    const dt = Math.min(0.1, (t - this.lastT) / 1000), real = t - this.lastT;
    this.lastT = t;
    const settle = Math.abs(this.wantDist / this.dist - 1) > 0.002 || Math.abs(this.wantLook - this.look) > this.dist * 0.0005;
    if (this.held || (!this.live && !this.dirty && !settle)) return;
    this.dirty = false;
    // Too slow for a while: draw less. Smooth for long: draw more again, once.
    if (this.live && real > 45 && real < 1500) { this.quick = 0; if (++this.slow > 25 && this.quality) { this.setQuality(this.quality - 1); this.slow = 0; } }
    else if (real < 20) { this.slow = Math.max(0, this.slow - 0.5); this.quick++; }
    this.clock += dt; this.step = dt;
    const k = calm.matches ? 1 : 1 - Math.exp(-dt * 7);
    this.dist += (this.wantDist - this.dist) * k; this.look += (this.wantLook - this.look) * k;
    for (const f of this.frames) f(dt);
    if (this.arrange()) this.paint();
  }

  /** Move time on by hand, without drawing. For checks on slow machines. */
  held = false;
  advance(dt: number) { this.clock += dt; this.step = dt; for (const f of this.frames) f(dt); this.arrange(); }

  private paint() {
    this.sky.render(this.renderer, this.camera, this.canvas.clientWidth, this.canvas.clientHeight);
    this.renderer.render(this.scene, this.camera);
  }

  /** The pad stands above the ground around it. A body coming down needs that height back before it lands. */
  private sunk(b: BodyPose, groundY: number): number {
    const k = b.landing || b.down ? 1 : b.velocity.y < 0 && !b.engine_on ? 1 - smooth(20, 400, b.position.y) : 0;
    return -groundY * k * (1 - smooth(1500, 6000, len(b.position)));
  }
  private settle(b: BodyPose, groundY: number): BodyPose {
    const low = (p: V3) => v(p.x, p.y - by, p.z), by = this.sunk(b, groundY);
    return by ? { ...b, position: low(b.position), landing: b.landing && { ground: low(b.landing.ground), pieces: b.landing.pieces.map(p => ({ ...p, position: low(p.position) })) } } : b;
  }

  /** Put everything in its place for this instant. */
  private arrange(): boolean {
    const { clientWidth: w, clientHeight: h } = this.canvas; if (!w || !h) return false;
    const ratio = Math.min(devicePixelRatio, [0.8, 1.5, 2][this.quality]!), size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h || this.renderer.getPixelRatio() !== ratio) { this.renderer.setPixelRatio(ratio); this.renderer.setSize(w, h, false); }
    const cam = this.camera, l = this.rocket.layout, groundY = this.place.ground_y, m = this.moment && { ...this.moment, bodies: this.moment.bodies.map(b => this.settle(b, groundY)) }, b = m?.bodies[0];
    cam.aspect = w / h;
    const i = this.insets;
    cam.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);
    if (this.flyer) { this.shadowed.visible = false; return this.arrangeDrone(this.flyer); }

    // Where the ground is: straight below the rocket by its real height, whatever the shape of the Earth.
    let up = v(0, 1, 0), centre = v(0, groundY - EARTH_R, 0), target = v(0, this.look, 0);
    if (m && b && l) {
      const top = l.stages[b.stages[0]]!.top_m, bottom = l.stages[b.stages[1] - 1]!.bottom_m;
      // With an engine burning, leave room below for its flame.
      const want = (top + bottom) / 2 - (b.engine_on && this.mode !== 'orbit' ? (top - bottom) * 0.3 : 0);
      this.mid += (want - this.mid) * (this.mid ? 0.06 : 1);
      target = add(b.position, turn(b.attitude, v(0, this.mid, 0)));
      // Take the parachute into the picture.
      this.canopy += (this.rocket.canopy_m - this.canopy) * 0.04;
      if (this.mode === 'chase') target = add(target, v(0, 1, 0), this.canopy * 0.45);
      up = upAt(this.axes, m.latitude_deg, m.longitude_deg);
      centre = add(b.position, up, -(EARTH_R + m.height_m - groundY * (1 - smooth(1500, 6000, len(b.position)))));
      if (b.landing) {
        // Look at the middle of what is left, and stand on the ground it hit.
        const all = b.landing.pieces.filter(p => !p.surface).map(p => this.rocket.middle(p)).filter(p => p !== null), mid = scale(all.reduce((a, p) => add(a, p), v()), 1 / all.length);
        if (!this.ruin && this.mode === 'chase') {
          // See the rocket from its side and a little from above.
          const a = turn(b.attitude, v(0, 1, 0)), side = Math.atan2(a.z, -a.x);
          this.swing = { yaw: side + Math.round((this.yaw - side) / Math.PI) * Math.PI, pitch: Math.max(this.pitch, 0.38) };
        }
        if (this.swing) { const k = calm.matches ? 1 : 1 - Math.exp(-this.step * 4); this.yaw += (this.swing.yaw - this.yaw) * k; this.pitch += (this.swing.pitch - this.pitch) * k; }
        this.ruin = this.ruin && len(sub(mid, this.ruin)) < 1e3 ? mix(this.ruin, mid, 0.15) : mid; target = this.ruin;
        centre = add(b.landing.ground, up, -EARTH_R);
      } else { this.ruin = this.swing = null; centre = add(centre, up, this.sunk(b, groundY)); }
      if (this.mode === 'orbit') target = v(0, this.look, 0);
    } else this.mid = this.canopy = 0;

    // The camera.
    const east = unit(add(v(1, 0, 0), up, -up.x)), south = cross(east, up);
    const round = (yaw: number, pitch: number) => add(add(scale(east, Math.sin(yaw) * Math.cos(pitch)), south, Math.cos(yaw) * Math.cos(pitch)), up, Math.sin(pitch));
    let eye = add(target, round(this.yaw, this.pitch), this.dist + (this.mode === 'chase' ? this.canopy * 1.8 : 0)), fov = FOV, camUp = up, near = Math.max(0.05, this.dist * 0.02);
    if (m && b && l && this.mode === 'ground') {
      const far = Math.max(70, l.length_m * 4.2);
      eye = add(v(Math.sin(this.yaw) * far, groundY + 2.2, Math.cos(this.yaw) * far), v());
      const d = len(sub(target, eye));
      // Zoom in as it climbs, but leave some sky around it.
      fov = clamp(2 * Math.atan(Math.max(l.length_m * 0.95, d * 0.012) / d) * 180 / Math.PI * clamp(this.dist / (l.length_m * 2.9), 0.3, 6), 0.6, 60);
      near = 1;
    } else if (m && b && l && this.mode === 'onboard') {
      const s = l.stages[b.stages[1] - 1]!, r = l.diameter_m, y = s.bottom_m + (s.top_m - s.bottom_m) * 0.85;
      const out = v(Math.sin(this.yaw) * r * 1.25, 0, Math.cos(this.yaw) * r * 1.25);
      eye = add(b.position, turn(b.attitude, add(v(0, y, 0), out)));
      target = add(b.position, turn(b.attitude, add(v(0, y - Math.max(8, r * 5), 0), scale(out, 0.75))));
      camUp = turn(b.attitude, unit(out)); fov = 72; near = 0.1;
    }
    if (m && b?.engine_on && !calm.matches && this.mode !== 'orbit') {
      const shake = Math.exp(-Math.max(m.height_m, 0) / 900) * (l?.diameter_m ?? 1) * (this.mode === 'ground' ? 0.02 : 0.012), t = this.clock * 60;
      eye = add(eye, v(Math.sin(t * 1.1), Math.sin(t * 1.7 + 1), Math.sin(t * 1.3 + 2)), shake);
    }
    const lowest = Math.min(1.5, this.dist * 0.1 + 0.4);
    const [e] = this.shoot(eye, target, camUp, up, centre, lowest, fov, near, groundY, m ? m.time_s : this.clock);
    const o = this.origin; eye = add(o, e);

    if (this.place.arm) this.place.arm.rotation.y += ((m ? 1.9 : 0) - this.place.arm.rotation.y) * (calm.matches ? 1 : 0.03);
    this.rocket.pose(m?.bodies ?? null, o);
    const under = b?.landing?.ground; this.shadowed.visible = !!under;
    if (under) { this.shadowed.position.set(under.x - o.x, under.y - o.y, under.z - o.z); this.shadowed.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(up.x, up.y, up.z)); this.shadowed.scale.setScalar((l?.length_m ?? 20) * 12); }
    this.place.group.position.set(-o.x, -o.y, -o.z);
    this.place.group.visible = len(sub(eye, v())) < 6e4;
    if (this.rocket.isOpen) {
      const n = new THREE.Vector3(-e.x, 0, -e.z).normalize();
      this.rocket.cut.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(-o.x, -o.y, -o.z));
    }

    // Sunlight, and shadows only around what the camera looks at.
    // In steps, so that zooming does not make a new map every frame.
    const span = 1.25 ** Math.ceil(Math.log(Math.max((l?.length_m ?? 20) * 0.75, Math.min(this.dist, (l?.length_m ?? 20) * 1.6))) / Math.log(1.25)), c = this.sun.shadow.camera;
    this.shine(span, span * 8);
    // High up there is no ground to shade, only the rocket itself.
    const ground = !m || m.height_m < span * 4;
    if (ground) c.layers.enable(GROUND); else c.layers.disable(GROUND);
    const key = [this.rocket.version, this.place.version, span, ground, o.x, o.y, o.z, m?.time_s, this.place.arm?.rotation.y.toFixed(3), this.rocket.isOpen && [e.x, e.z].map(x => x.toFixed(2))].join();
    if (key !== this.shaded) { this.shaded = key; this.sun.shadow.needsUpdate = true; }
    this.fire.update(m, o, this.clock, groundY, l, this.mode === 'ground' ? 60 : this.dist);
    return true;
  }

  /** Point the camera, never from under the ground, and tell the sky about it. Gives the camera's place from the target and its height. */
  private shoot(eye: V3, target: V3, camUp: V3, up: V3, centre: V3, lowest: number, fov: number, near: number, groundY: number, time: number): [V3, number] {
    const high = len(sub(eye, centre)) - EARTH_R, cam = this.camera;
    if (high < lowest) eye = add(eye, up, lowest - high);
    const above = sub(eye, centre), H = Math.max(len(above) - EARTH_R, 0.2), r = unit(above), e = sub(eye, target);
    this.origin = target;
    cam.fov = fov; cam.near = near; cam.far = Math.max(3e4, this.dist * 60) + (this.mode === 'ground' ? len(e) * 1.5 : 0);
    cam.position.set(e.x, e.y, e.z); cam.up.set(camUp.x, camUp.y, camUp.z); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const s = this.sunDir, u = this.sky.u, [ax, ay, az] = this.axes;
    u.uUp.value.set(r.x, r.y, r.z); u.uSun.value.set(s.x, s.y, s.z); u.uPad.value.set(eye.x, eye.y - groundY, eye.z);
    u.uH.value = H; u.uTime.value = time;
    u.uPlanet.value.set(ax.x, ay.x, az.x, ax.y, ay.y, az.y, ax.z, ay.z, az.z);
    const air = Math.exp(-H / 9000);
    this.fill.intensity = 0.22 + 0.75 * air; this.fill.position.set(up.x, up.y, up.z);
    this.scene.environmentIntensity = 0.16 + 0.3 * air;
    return [e, H];
  }
  /** Sunlight, with shadows this far around the target and as deep as `far`. */
  private shine(span: number, far: number) {
    const s = this.sunDir, c = this.sun.shadow.camera;
    this.sun.position.set(s.x * span * 3, s.y * span * 3, s.z * span * 3); this.sun.target.position.set(0, 0, 0);
    if (c.right !== span || c.far !== far) { c.left = c.bottom = -span; c.right = c.top = span; c.near = span * 0.5; c.far = far; c.updateProjectionMatrix(); this.sun.shadow.normalBias = span / 900; }
  }

  private arrangeDrone(l: DroneLook): boolean {
    const p = l.position, q = l.attitude, up = v(0, 1, 0), dt = this.step, centre = v(0, -EARTH_R, 0), heading = l.heading_deg * Math.PI / 180;
    const free = l.mode === 'manual' && l.phase === 'flying';
    let eye: V3, target = p, camUp = up, fov = 55, near = 0.03;
    if (this.mode === 'onboard') {
      eye = add(p, turn(q, v(0, -0.055, -0.17)));
      // The camera hangs level, except in manual flight, where it is fixed to the frame.
      const h = heading, t = this.gaze, ahead = free ? turn(q, v(0, Math.sin(0.3), -Math.cos(0.3))) : v(Math.sin(h) * Math.cos(t), Math.sin(t), -Math.cos(h) * Math.cos(t));
      target = add(eye, ahead, 2); if (free) camUp = turn(q, up);
      fov = 78;
    } else if (this.mode === 'ground') {
      // Where the pilot stands.
      eye = v(0.6, 1.7, 5); const d = len(sub(p, eye));
      fov = clamp(2 * Math.atan(Math.max(1.6, d * 0.13) / d) * 180 / Math.PI * this.dist / 2.2, 1.5, 65);
    } else {
      let turnBy = (heading - this.behind) % (Math.PI * 2); if (turnBy > Math.PI) turnBy -= Math.PI * 2; if (turnBy < -Math.PI) turnBy += Math.PI * 2;
      this.behind += turnBy * (calm.matches ? 1 : 1 - Math.exp(-dt * 4.5));
      const a = this.behind + Math.PI + this.yaw;
      target = add(p, v(0, 0.05, 0));
      eye = add(target, v(Math.sin(a) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(a) * Math.cos(this.pitch)), this.dist);
      // It pulls away a little as it speeds up.
      eye = add(eye, l.velocity, -0.035);
    }
    this.shoot(eye, target, camUp, up, centre, this.mode === 'onboard' ? 0.06 : 0.25, fov, near, 0, this.clock);
    const o = this.origin;
    this.drone.pose(l, o, dt, this.clock, this.gaze, this.mode === 'onboard');
    this.field.group.position.set(-o.x, -o.y, -o.z);
    // The sun's rays are parallel, so the drone's shadow falls inside the same narrow beam however high it is.
    const high = Math.max(0, p.y), far = 8 * 1.35 ** Math.ceil(Math.log(1 + high / this.sunDir.y / 4) / Math.log(1.35));
    this.shine(l.pieces ? 3 : this.mode === 'onboard' ? 2.6 : 1, far); this.sun.shadow.camera.layers.enable(GROUND);
    this.sun.shadow.needsUpdate = true;
    return true;
  }

  /** How far away the camera is from the nose piece, m. For sound. */
  get listener(): number { const b = this.moment?.bodies[0]; return b ? this.mode === 'ground' ? len(b.position) : this.dist : 1e9; }
}
