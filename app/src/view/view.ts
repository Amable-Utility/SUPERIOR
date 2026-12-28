// The one 3D picture behind every screen.
import * as THREE from 'three';
import type { BodyPose, DroneLook, Layout, Moment, Site, V3, SkyBody } from '../contract.ts';
import { Holes } from './holes.ts';
import { SEA, coastAt } from './coastline.ts';
import { DroneModel } from './drone.ts';
import { corners } from './corners.ts';
import { Fire } from './fire.ts';
import { blast } from './grass.ts';
import { SUN, air, lightAt, mist, saveTime, sunlight, savedTime, sunAt, veil } from './light.ts';
import type { Light, TimeOfDay } from './light.ts';
import { Hills } from './hills.ts';
import { Terra } from './terra.ts';
import { Flora } from './flora.ts';
import { drawSkins, skin } from './surface.ts';
import { about, add, clamp, cross, dot, len, mix, padAxes, scale, smooth, sub, turn, unit, upAt, v } from './math.ts';
import { LandingAid } from './landing.ts';
import { GROUND, SHADOW, castAll } from './outline.ts';
import { Pictures } from './pictures.ts';
import { Rocket } from './rocket.ts';
import { Field, Place } from './site.ts';
import { EARTH_R, Sky } from './sky.ts';
import { Space } from './space.ts';
import { Splash } from './splash.ts';
import { Post } from './post.ts';

export type CameraMode = 'orbit' | 'chase' | 'ground' | 'onboard' | 'lens';
export interface Insets { left: number; right: number; top: number; bottom: number }

const FOV = 38;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Colour of bare earth. */
const DUST: Record<string, [number, number, number]> = { coast: [0.25, 0.205, 0.14], desert_soil: [0.34, 0.25, 0.16], dry_lakebed: [0.44, 0.4, 0.34], concrete: [0.3, 0.28, 0.25] };

export class View {
  readonly renderer: THREE.WebGLRenderer;
  private post = new Post();
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 1e5);
  readonly rocket = new Rocket();
  readonly place = new Place();
  readonly fire = new Fire();
  readonly drone = new DroneModel();
  readonly field = new Field();
  readonly sky: Sky; private space: Space;
  readonly hills: Hills;
  /** The land of a real place, where the site is one. */
  readonly terra: Terra;
  private flora = new Flora();
  private site: Site | null = null;
  time: TimeOfDay = savedTime();
  sunDir = sunAt(28.6, this.time);
  private latitude = 28.6; private surface = 'coast';
  private sun = new THREE.DirectionalLight(0xffffff, 1);
  private light: Light = lightAt(0, 0.6);
  private lit = ''; private litAt = 0; private capture: 'no' | 'steps' | 'now' = 'no';
  /** Models whose dark corners still have to be worked out. */
  private corners = { rocket: false, place: -1, drone: false };
  moment: Moment | null = null;
  /** The ring and grid of a landing. `descends`: the body on show comes down on its engine. */
  readonly aid = new LandingAid(); descends = false;
  private splash = new Splash(); private splashed = 0; private wet = new Set<number>();
  /** A body the camera looks at through a long lens ('Sun', a planet, 'Moon' or 'Earth'), from beside the rocket. */
  gazeAt: string | null = null;
  /** The planets as seen now, in the view's axes, and where the Sun stood when first told. */
  private seen: SkyBody[] | null = null; private sunFirst: THREE.Vector3 | null = null;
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
  private mid = 0; private canopy = 0; private low = 0; private ruin: V3 | null = null; private moonSide = false; private swing: { yaw: number; pitch: number } | null = null;
  /** The land around the pad is painted by the sky and takes no shadows. This sheet lays them under a wreck. */
  private holes = new Holes();
  private shadowed = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 48, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.42 }));
  private live = false;
  private dirty = true;
  private quality = 2; private slow = 0; private quick = 0;
  private lastT = 0; private clock = 0;
  private frames = new Set<(dt: number) => void>();
  onPick: ((part: number | null) => void) | null = null;
  onHover: ((name: string | null, x: number, y: number) => void) | null = null;
  readonly canvas: HTMLCanvasElement;
  readonly pictures: Pictures;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: location.search === '?test' });
    const r = this.renderer; this.pictures = new Pictures(r, this.scene);
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = this.light.exposure; drawSkins(r);
    r.shadowMap.enabled = true; r.localClippingEnabled = true;
    this.sky = new Sky(() => this.redraw()); this.place.setSky(this.sky); this.hills = new Hills(this.sky); this.hills.onReady = () => this.redraw(); this.terra = new Terra(this.sky); this.terra.onReady = () => this.redraw(); this.space = new Space(this.sky);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
    // The map is made again only when what it shows has changed.
    this.sun.shadow.autoUpdate = false; this.sun.shadow.camera.layers.set(SHADOW);
    this.scene.add(this.splash.group, this.sky.mesh, this.space.group, this.hills.mesh, this.terra.mesh, this.flora.group, this.flora.base, this.sun, this.sun.target, this.rocket.group, this.place.group, this.fire.group, this.drone.group, this.field.group);
    // Hides whatever dug itself into the ground: it writes only depth, after the ground and before the wreck.
    const lid = new THREE.Mesh(this.shadowed.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 })); lid.renderOrder = -1; this.shadowed.add(lid);
    this.scene.add(this.holes.group, this.aid.mesh);
    this.shadowed.material.depthWrite = false; this.shadowed.receiveShadow = true; this.shadowed.visible = false; this.scene.add(this.shadowed);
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
    this.quality = q; this.sky.quality(q); if (q < 2) this.post.rest(); this.terra?.setQuality(q); if (this.site) void this.terra.set(this.site, q); this.fire.amount = [0.4, 0.7, 1][q]!; this.fire.soft(q > 0);
    skin.uDetail.value = q; this.place.shade.quality(q); this.field.shade.quality(q);
    this.sun.shadow.mapSize.setScalar(q ? 2048 : 1024); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; this.shaded = '';
  }

  async setRocket(layout: Layout, site: Site, progress?: (done: number, all: number) => void) {
    this.stand(site); this.flora.length = layout.length_m;
    const first = !this.rocket.layout, before = this.rocket.layout?.length_m;
    const [ok] = await Promise.all([this.rocket.setLayout(layout, progress), this.place.set(site, { ...layout, diameter_m: layout.sides.reduce((a, s) => Math.max(a, 2 * Math.hypot(s.places[0]?.at.x ?? 0, s.places[0]?.at.z ?? 0) + s.layout.diameter_m), layout.diameter_m) })]);
    if (!ok) return;
    this.corners.rocket = true;
    this.fire.setLayout(layout);
    if (this.mode === 'chase') this.setMode('chase');
    else if (first || !before || Math.abs(before / layout.length_m - 1) > 0.25) this.frame(); else this.wantLook = clamp(this.wantLook, 0, layout.length_m);
    this.redraw();
  }

  /** Which way the camera looks on arrival. On the cliff coast: along it, with the sea to the left. */
  private facing = 'plain';
  private face(site: Site) {
    const kind = site.scenery ?? 'plain'; if (kind === this.facing) return; this.facing = kind;
    this.yaw = kind === 'cliffs' ? 3.55 : 0.6; this.pitch = kind === 'cliffs' ? 0.17 : 0.08;
  }
  /** Drapes the sheet under a landed rocket, `reach` to each side, over the drawn ground, fine in the middle and coarse
   * at its rim. A level one would cut into any slope. On water it stays level. */
  private lay(under: V3, reach: number, groundY: number, water: boolean) {
    const key = [under.x.toFixed(1), under.z.toFixed(1), reach, groundY, water, this.terra.on, this.place.version].join(); if (key === this.laid) return; this.laid = key;
    const g = this.shadowed.geometry, at = g.attributes.position!, uv = g.attributes.uv!;
    const ground = (x: number, z: number) => groundY + this.drawn(x, z) - (x * x + z * z) / (2 * EARTH_R);
    // The core's height at the rocket wins over the picture's, unless it stands on something built.
    const off = under.y - ground(under.x, under.z), by = Math.abs(off) < 3 ? off : 0, wide = (t: number) => Math.sign(t) * Math.abs(t) ** 1.8 * reach;
    for (let i = 0; i < at.count; i++) {
      const x = wide(uv.getX(i) * 2 - 1), z = wide(1 - uv.getY(i) * 2);
      at.setXYZ(i, x, water ? 0 : ground(under.x + x, under.z + z) + by + 0.25 - under.y, z);
    }
    at.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
  }
  private laid = '';
  /** How far the drawn ground lies above the level ground that the flight core knows. */
  private drawn(x: number, z: number) { return this.terra.on ? this.terra.at(x, z) : this.facing === 'cliffs' && !this.flyer ? this.place.floor(x, z) : this.hills.at(x, z); }
  /** Where on Earth this is, for the sun and the ground. */
  private stand(site: Site) {
    this.face(site);
    this.axes = padAxes(site.latitude_deg, site.longitude_deg); this.latitude = site.latitude_deg; this.surface = site.surface;
    this.sky.setSurface(site.scenery ?? site.surface); skin.uDust.value.set(...(DUST[site.surface] ?? DUST.concrete!)); this.lit = ''; this.turnSun(); void this.hills.set(site); this.site = site; void this.terra.set(site, this.quality);
  }
  setTime(t: TimeOfDay) { this.time = t; saveTime(t); this.turnSun(); this.redraw(); }
  /** Where the Sun stands at the start. The Earth turns under it while a flight goes on. */
  private sunStart = this.sunDir; private spring = this.sunDir;
  private turnSun() { this.sunDir = this.spring = this.sunStart = sunAt(this.latitude, this.time, this.facing === 'cliffs'); this.place.shade.stale(); this.field.shade.stale(); this.lit = this.shaded = ''; }

  /** Go to the flying field, or back to the pad with null. */
  async setField(site: Site | null, look: DroneLook | null) {
    const on = !!site && !!look;
    if (on !== !!this.flyer) (on ? this.place : this.field).shade.free();
    if (on) { this.stand(site); if (!this.flyer) { this.yaw = 0; this.pitch = 0.3; this.dist = this.wantDist = 2.2; } }
    this.flyer = look; this.shaded = '';
    this.drone.group.visible = this.field.group.visible = on; this.rocket.group.visible = this.place.group.visible = this.fire.group.visible = !on;
    this.redraw();
    if (on) { await this.field.set(site); this.redraw(); }
  }
  /** After the field: the pad's own ground and light again. */
  backToPad(site: Site) { void this.setField(null, null); this.stand(site); this.mode = 'orbit'; this.facing = ''; this.face(site); this.frame(true); }

  /** Show the whole rocket on the pad. */
  frame(jump = false) {
    const l = this.rocket.layout; if (!l) return;
    const { clientWidth: w, clientHeight: h } = this.canvas, i = this.insets;
    const free = Math.max(0.3, (h - i.top - i.bottom) / h), wide = Math.max(0.2, (w - i.left - i.right) / h);
    const t = Math.tan(FOV * Math.PI / 360);
    // An empty base is shown with room for a small rocket.
    const s = this.shown, long = s ? s.length_m : l.length_m || 5, across = s ? s.width_m : l.diameter_m || 1;
    this.wantDist = Math.max(long * 0.56 / free, across * 1.3 / wide) / t * (s ? 1.25 : 1);
    this.wantLook = long / 2;
    if (jump) { this.dist = this.wantDist; this.look = this.wantLook; }
    this.redraw();
  }
  private shown: { group: THREE.Group; base_m: number; length_m: number; width_m: number } | null = null;
  /** Show one part by itself in place of the rocket, or the rocket again with null. */
  showPart(p: { group: THREE.Group; base_m: number; length_m: number; width_m: number } | null) {
    const was = this.shown;
    if (was) { this.scene.remove(was.group); was.group.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); }
    this.shown = p; this.rocket.group.visible = !p; this.shaded = '';
    if (p) { castAll(p.group); this.scene.add(p.group); }
    // Follow a part that grows a lot, and leave the camera alone otherwise.
    if (!p || !was || Math.abs(Math.max(p.length_m, p.width_m) / Math.max(was.length_m, was.width_m) - 1) > 0.02) this.frame();
    this.redraw();
  }
  /** Move in on one part. */
  focus(index: number) {
    const p = this.rocket.layout?.parts[index]; if (!p) return;
    this.wantLook = p.base_m + p.part.length_m / 2 + (this.rocket.layout!.stages[p.stage]!.side?.at.y ?? 0);
    const h = this.canvas.clientHeight, free = Math.max(0.3, (h - this.insets.top - this.insets.bottom) / h);
    this.wantDist = Math.max(p.part.length_m, p.part.diameter_m * 1.2) * 0.75 / free / Math.tan(FOV * Math.PI / 360);
    this.redraw();
  }
  /** Which body the camera follows. 0 is the one with the nose. */
  watch = 0;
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
  /** Whether the Earth stands between the rocket and the Moon. */
  get moonHidden(): boolean {
    const m = this.moment, b = m?.bodies[0]; if (!m?.moon_m || !b) return false;
    const up = upAt(this.axes, m.latitude_deg, m.longitude_deg), to = unit(about(m.moon_m, this.north(), -7.292115e-5 * m.time_s)), r = EARTH_R + Math.max(m.altitude_m, 0), c = dot(up, to);
    return c < 0 && r * Math.sqrt(1 - c * c) < EARTH_R;
  }
  /** The Earth's axis, seen from the pad. */
  private north(): V3 { const [x, y, z] = this.axes; return v(x.z, y.z, z.z); }
  private ray(x: number, y: number) {
    const b = this.canvas.getBoundingClientRect(), r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x - b.left) / b.width * 2 - 1, 1 - (y - b.top) / b.height * 2), this.camera);
    return r;
  }
  zoom(k: number) { if (this.flyer) { this.wantDist = clamp(this.wantDist * k, 0.7, 25); this.redraw(); return; } const l = (this.shown?.length_m ?? this.rocket.layout?.length_m) || 5; this.wantDist = clamp(this.wantDist * k, l * 0.03 + 0.4, this.mode === 'chase' ? l * 60 + 2000 : l * 12 + 60); this.redraw(); }
  private slide(px: number) {
    if (this.mode !== 'orbit') return;
    const l = (this.shown?.length_m ?? this.rocket.layout?.length_m) || 5;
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
    // The eye takes a moment to get used to new light.
    this.renderer.toneMappingExposure += (this.light.exposure - this.renderer.toneMappingExposure) * Math.min(1, dt * 3);
    const k = calm.matches ? 1 : 1 - Math.exp(-dt * 7);
    this.dist += (this.wantDist - this.dist) * k; this.look += (this.wantLook - this.look) * k;
    for (const f of this.frames) f(dt);
    if (this.arrange()) this.paint();
  }

  /** Move time on by hand, without drawing. For checks on slow machines. */
  held = false;
  advance(dt: number) { this.clock += dt; this.step = dt; for (const f of this.frames) f(dt); this.arrange(); }

  /** The picture on screen now, as a file. */
  photo(): Promise<Blob | null> { this.arrange(); this.paint(); return new Promise(r => this.canvas.toBlob(r, 'image/png')); }

  private paint() {
    if (this.capture !== 'no') { const seen = this.sky.capture(this.renderer, this.capture === 'now'); if (seen) { this.scene.environment = seen; this.capture = 'no'; } }
    this.sky.render(this.renderer, this.camera, this.canvas.clientWidth, this.canvas.clientHeight);
    if (this.quality > 1) this.post.draw(this.renderer, this.scene, this.camera, this.sunDir, this.shafts()); else this.renderer.render(this.scene, this.camera);
  }

  /** Strength of the shafts of light: only in air, most with a low Sun and in mist. */
  private shafts(): number {
    const high = this.sky.u.uH.value, up = this.upHere.dot(this.sunHere.set(this.sunDir.x, this.sunDir.y, this.sunDir.z));
    return (1 - smooth(8000, 25_000, high)) * smooth(-0.05, 0.04, up) * (0.55 - 0.33 * smooth(0.1, 0.6, up) + 0.25 * air.uMist.value);
  }
  private upHere = new THREE.Vector3(0, 1, 0); private sunHere = new THREE.Vector3();

  /** The pad stands above the ground around it. A body coming down needs that height back before it lands. */
  private sunk(b: BodyPose, groundY: number): number {
    // At the real places the core knows the mound and the yard itself.
    if (this.site?.terrain) return 0;
    const k = b.landing || b.down ? 1 : b.velocity.y < 0 && !b.engine_on ? 1 - smooth(20, 400, b.position.y) : 0;
    // On the cliff coast the drawn ground also differs from the core's: the hills above it. The core knows the sea.
    return (-groundY * (1 - smooth(1500, 6000, len(b.position))) - (this.facing === 'cliffs' ? this.place.floor(b.position.x, b.position.z) + (b.position.x > coastAt(b.position.z) ? SEA : 0) : 0)) * k;
  }
  private settle(b: BodyPose, groundY: number): BodyPose {
    const low = (p: V3) => v(p.x, p.y - by, p.z), by = this.sunk(b, groundY);
    return by ? { ...b, position: low(b.position), landing: b.landing && { ...b.landing, ground: low(b.landing.ground), pieces: b.landing.pieces.map(p => ({ ...p, position: low(p.position) })) } } : b;
  }

  /** Put everything in its place for this instant. */
  private arrange(): boolean {
    const { clientWidth: w, clientHeight: h } = this.canvas; if (!w || !h) return false;
    const ratio = Math.min(devicePixelRatio, [0.8, 1.5, 2][this.quality]!), size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h || this.renderer.getPixelRatio() !== ratio) { this.renderer.setPixelRatio(ratio); this.renderer.setSize(w, h, false); }
    const cam = this.camera, l = this.rocket.layout, groundY = this.place.ground_y, m = this.moment && { ...this.moment, bodies: this.moment.bodies.map(b => this.settle(b, groundY)) }, first = m?.bodies[0], b = m?.bodies[this.watch] ?? first;
    cam.aspect = w / h;
    const i = this.insets;
    cam.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);
    if (this.flyer) { this.shadowed.visible = false; this.aid.hide(); return this.arrangeDrone(this.flyer); }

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
      centre = add(b.position, up, -(EARTH_R + m.height_m + dot(sub(b.position, first!.position), up) - groundY * (1 - smooth(1500, 6000, len(b.position)))));
      if (b.landing) {
        // Look at where most of what is left lies, not at one part that flew far, and stand on the ground it hit.
        const all = b.landing.pieces.filter(p => !p.surface).map(p => this.rocket.middle(p)).filter(p => p !== null), half = (k: 'x' | 'y' | 'z') => all.map(p => p[k]).sort((a, b) => a - b)[all.length >> 1]!, mid = v(half('x'), half('y'), half('z'));
        if (!this.ruin && this.mode === 'chase') {
          // See the rocket from its side and a little from above.
          const a = turn(b.attitude, v(0, 1, 0)), side = Math.atan2(a.z, -a.x);
          this.swing = { yaw: side + Math.round((this.yaw - side) / Math.PI) * Math.PI, pitch: Math.max(this.pitch, 0.38) };
        }
        if (this.swing) { const k = calm.matches ? 1 : 1 - Math.exp(-this.step * 4); this.yaw += (this.swing.yaw - this.yaw) * k; this.pitch += (this.swing.pitch - this.pitch) * k; }
        this.ruin = this.ruin && len(sub(mid, this.ruin)) < 1e3 ? mix(this.ruin, mid, 0.15) : mid; target = this.ruin;
        centre = add(b.landing.ground, up, -EARTH_R - this.drawn(b.landing.ground.x, b.landing.ground.z));
      } else { this.ruin = this.swing = null; centre = add(centre, up, this.sunk(b, groundY)); }
      if (this.mode === 'orbit') target = v(0, this.look, 0);
    } else this.mid = this.canopy = this.low = 0;

    // The sky is fixed and the Earth turns.
    const north = this.north(), late = m && this.mode !== 'orbit' ? m.time_s : 0, spun = (d: V3) => about(d, north, -7.292115e-5 * late);
    const spring = late > 60 ? spun(this.sunStart) : this.sunStart, told = m?.sky ?? null, sol = told?.find(o => o.name === 'Sun');
    // In long flights the Sun moves on among the stars, about a degree a day: the light turns with it.
    let lit = spring;
    if (!sol) this.sunFirst = null;
    else {
      const now = new THREE.Vector3(sol.to_m.x, sol.to_m.y, sol.to_m.z).normalize(); this.sunFirst ??= now;
      if (this.sunFirst.angleTo(now) > 0.001) { const p = new THREE.Vector3(this.sunStart.x, this.sunStart.y, this.sunStart.z).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(this.sunFirst, now)), q = v(p.x, p.y, p.z); lit = late > 60 ? spun(q) : q; }
    }
    if (late > 60 || this.sunDir !== this.sunStart || lit !== spring) this.sunDir = lit;
    this.spring = spring;
    this.seen = told && told.map(o => ({ ...o, to_m: spun(o.to_m), pole: spun(o.pole), lit_from_sun: spun(o.lit_from_sun) }));
    const toMoon = m?.moon_m && b ? add(spun(m.moon_m), b.position) : null;

    // The camera.
    // Where the Moon rules, its ground is below.
    const atMoon = !!toMoon && !!b && len(m!.moon_m!) < 2e7 && this.mode !== 'orbit', over = atMoon ? unit(scale(sub(toMoon!, b!.position), -1)) : up;
    const some = Math.abs(over.x) < 0.95 ? v(1, 0, 0) : v(0, 0, 1), east = unit(add(some, over, -dot(some, over))), south = cross(east, over);
    // First seen from its sunny side.
    if (atMoon && !this.moonSide) { this.yaw = Math.atan2(dot(this.sunDir, east), dot(this.sunDir, south)) + 0.7; this.pitch = 0.3; }
    this.moonSide = atMoon;
    const round = (yaw: number, pitch: number) => add(add(scale(east, Math.sin(yaw) * Math.cos(pitch)), south, Math.cos(yaw) * Math.cos(pitch)), over, Math.sin(pitch));
    // Low over the ground, take the ring below into the picture.
    this.low += ((this.mode === 'chase' ? this.aid.room : 0) - this.low) * 0.06; if (this.low > 0.05) target = add(target, over, -this.low * 0.45);
    let eye = add(target, round(this.yaw, this.pitch), this.dist + (this.mode === 'chase' ? this.canopy * 1.8 + this.low * 2.4 : 0)), fov = FOV, camUp = over, near = Math.max(0.05, this.dist * 0.02);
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
    if (m && b && l && this.mode === 'lens' && toMoon) {
      // A camera so far off that the rocket looks no bigger than the Moon behind it. Dragging moves it a little to the side.
      const to = sub(toMoon, target), x = unit(cross(to, Math.abs(unit(to).y) < 0.9 ? v(0, 1, 0) : v(1, 0, 0))), y = cross(x, unit(to)), wide = Math.asin(Math.min(1, 1_737_400 / len(to)));
      // As long as it looks from there, end-on or from the side.
      const top = l.stages[b.stages[0]]!.top_m - l.stages[b.stages[1] - 1]!.bottom_m, c = dot(turn(b.attitude, v(0, 1, 0)), unit(to)), seen = top * Math.sqrt(Math.max(0, 1 - c * c)) + l.diameter_m * Math.abs(c);
      const off = clamp(this.dist / (l.length_m * 2.9), 0.25, 4) * seen * 0.75 / Math.tan(Math.min(wide, 0.5));
      eye = add(add(add(target, unit(to), -off), x, off * wide * 0.8 * Math.sin(this.yaw)), y, off * wide * 0.8 * Math.sin(this.pitch));
      camUp = Math.abs(dot(up, unit(to))) > 0.97 ? x : up; fov = clamp(wide * 2.9 * 180 / Math.PI, 0.3, 60); near = Math.max(1, off * 0.3);
    }
    const gaze = m && b && l && this.gazeAt ? this.aim(this.gazeAt, target, centre, toMoon) : null;
    if (gaze && l) {
      // Just past the rocket, so that it is not in the way, and a lens long enough for the body to fill a third.
      eye = add(target, gaze.way, l.length_m * 1.5 + 5); target = add(eye, gaze.way, 1000);
      camUp = Math.abs(dot(up, gaze.way)) > 0.97 ? unit(add(some, gaze.way, -dot(some, gaze.way))) : up;
      fov = clamp(gaze.wide * 3 * 360 / Math.PI, 2e-4, 60); near = 1;
    }
    if (m && b?.engine_on && !gaze && this.mode !== 'lens' && !calm.matches && this.mode !== 'orbit') {
      const shake = Math.exp(-Math.max(m.height_m, 0) / 900) * (l?.diameter_m ?? 1) * (this.mode === 'ground' ? 0.02 : 0.012), t = this.clock * 60;
      eye = add(eye, v(Math.sin(t * 1.1), Math.sin(t * 1.7 + 1), Math.sin(t * 1.3 + 2)), shake);
    }
    const lowest = Math.min(1.5, this.dist * 0.1 + 0.4);
    if (atMoon) { const from = sub(eye, toMoon!), d = len(from) - 1_737_400 - this.space.ground(from); if (d < lowest) eye = add(eye, over, lowest - d); }
    const [e] = this.shoot(eye, target, camUp, up, centre, lowest, fov, near, groundY, m ? m.time_s : this.clock, toMoon);
    const o = this.origin; eye = add(o, e);
    this.guide(b, l, o, atMoon ? toMoon : null, over, east, south, groundY, w, h);

    if (this.place.arm) this.place.arm.rotation.y += ((m ? 1.9 : 0) - this.place.arm.rotation.y) * (calm.matches ? 1 : 0.03);
    this.rocket.pose(m?.bodies ?? null, o);
    this.place.aloft(!!m && m.time_s >= 0.5);
    this.holes.set(m?.bodies ?? null, l ?? null, o);
    const under = b?.landing?.ground; this.shadowed.visible = !!under && !atMoon;
    if (under) {
      // Only where the ground is a painting does the lid have to hide what dug itself in. Real ground does that itself, and
      // the lid, drawn before it, would leave holes there.
      this.shadowed.children[0]!.visible = !this.terra.on && this.facing !== 'cliffs';
      this.shadowed.position.set(under.x - o.x, under.y - o.y, under.z - o.z); this.lay(under, (l?.length_m || 20) * 8, groundY, !!b!.landing!.water);
      // Near the pad of a real place the level sheet of its yard already takes the shadow: a second would darken it twice.
      this.shadowed.material.visible = !(this.terra.on && Math.max(Math.abs(under.x), Math.abs(under.z)) < 270);
    }
    this.place.group.position.set(-o.x, -o.y, -o.z);
    this.shown?.group.position.set(-o.x, this.shown.base_m - o.y, -o.z);
    this.place.group.visible = len(sub(eye, v())) < 6e4;
    if (this.rocket.isOpen) {
      const n = new THREE.Vector3(-e.x, 0, -e.z).normalize();
      this.rocket.cut.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(-o.x, -o.y, -o.z));
    }

    this.shapeCorners();
    this.place.shade.update(this.renderer, this.place.group, groundY, this.sunDir, this.terra.on ? this.flora.base : undefined); this.terra.shadows(this.place.shade.wide, this.place.shade.lean);
    // Sunlight, and shadows only around what the camera looks at.
    // In steps, so that zooming does not make a new map every frame.
    const tall = this.shown?.length_m ?? (l?.length_m || 20), span = 1.25 ** Math.ceil(Math.log(Math.max(tall * 0.75, Math.min(this.dist, tall * 1.6))) / Math.log(1.25)), c = this.sun.shadow.camera;
    // A low sun throws long shadows.
    this.shine(span, span * (4 + 1.6 / Math.max(this.sunDir.y, 0.1)));
    // High up there is no ground to shade, only the rocket itself.
    const ground = !m || m.height_m < span * 4;
    if (ground) c.layers.enable(GROUND); else c.layers.disable(GROUND);
    const key = [this.rocket.version, this.place.version, this.flora.base.children[0]?.uuid, span, ground, o.x, o.y, o.z, m?.time_s, this.place.arm?.rotation.y.toFixed(3), this.rocket.isOpen && [e.x, e.z].map(x => x.toFixed(2))].join();
    if (key !== this.shaded) { this.shaded = key; this.sun.shadow.needsUpdate = true; }
    this.water(o); this.fire.sunSeen(this.sunDir, this.camera); this.fire.update(m, o, this.clock, groundY, l, this.mode === 'ground' ? 60 : this.dist);
    return true;
  }

  /** The ring on the ground below a rocket that comes down on its engine. On the Earth it lies as high as the concrete round the pad. */
  private guide(b: BodyPose | undefined, l: Layout | null, o: V3, moon: V3 | null, up: V3, east: V3, south: V3, groundY: number, w: number, h: number) {
    const m = this.moment; if (!m || !b || !l || !this.descends || b.landing || this.flyer) { this.aid.hide(); return; }
    const R = moon ? 1_737_400 : EARTH_R, p = b.position, flat = (x: number, z: number) => groundY + 0.36 + this.drawn(x, z) - (x * x + z * z) / (2 * R);
    const under = moon ? add(moon, up, R + this.space.ground(sub(p, moon))) : v(p.x, flat(p.x, p.z), p.z);
    const high = moon ? (a: number, c: number) => { const d = add(add(sub(under, moon), east, a), south, c); return R + this.space.ground(d) - len(d); } : (a: number, c: number) => flat(p.x + east.x * a + south.x * c, p.z + east.z * a + south.z * c) - under.y;
    this.aid.show(sub(under, o), up, east, south, Math.max(0, dot(sub(p, under), up)), l.stages[b.stages[0]]!.top_m - l.stages[b.stages[1] - 1]!.bottom_m, this.clock, high, this.camera, w, h);
  }

  /** Point the camera, never from under the ground, and tell the sky about it. Gives the camera's place from the target and its height. */
  /** Body `body` of the flight has struck the sea at this speed: spray and a column of water where it is. */
  splashAt(body: number, speed_m_s: number) {
    const b = this.moment?.bodies[body], l = this.rocket.layout; if (!b || !l) return;
    const top = l.stages[b.stages[0]]!.top_m, bottom = l.stages[b.stages[1] - 1]!.bottom_m;
    this.splash.hit(this.onSea(b), Math.max(l.diameter_m, (top - bottom) * 0.25), speed_m_s); this.wet.add(body);
  }
  /** The point of the sea below the middle of a body, as drawn. */
  private onSea(b: BodyPose): V3 {
    const l = this.rocket.layout!, middle = (l.stages[b.stages[0]]!.top_m + l.stages[b.stages[1] - 1]!.bottom_m) / 2, at = add(b.position, turn(b.attitude, v(0, middle, 0)));
    return v(at.x, this.place.ground_y + this.drawn(at.x, at.z) - (at.x * at.x + at.z * at.z) / (2 * EARTH_R), at.z);
  }
  /** Rings and foam round what floats, and the spray on its way. */
  private water(origin: V3) {
    const l = this.rocket.layout;
    if (!this.moment || !l || this.flyer) { this.splash.clear(); this.wet.clear(); }
    else {
      this.splash.lift();
      this.moment.bodies.forEach((b, i) => {
        // What is told to float does; else what struck the water and has not gone under.
        const told = b.landing?.water;
        if (!b.landing || (told ? told !== 'afloat' : !this.wet.has(i))) return;
        const long = l.stages[b.stages[0]]!.top_m - l.stages[b.stages[1] - 1]!.bottom_m, a = turn(b.attitude, v(0, 1, 0)), flat = Math.hypot(a.x, a.z), at = this.onSea(b);
        if (this.settle(b, this.place.ground_y).position.y + a.y * long / 2 < at.y - l.diameter_m - 2) return;
        this.splash.rest(at, Math.max(long * flat, l.diameter_m) * 1.15, l.diameter_m * 1.3, Math.atan2(a.z, a.x));
      });
    }
    this.splash.frame(Math.min(Math.max(this.clock - this.splashed, 0), 0.25), origin); this.splashed = this.clock;
  }
  /** The way to a body from a point, and the angle from its middle to its edge (rings included). */
  private aim(name: string, from: V3, centre: V3, moon: V3 | null): { way: V3; wide: number } | null {
    let to: V3, radius: number;
    if (name === 'Earth') { to = sub(centre, from); radius = EARTH_R; }
    else if (name === 'Moon') { to = moon ? sub(moon, from) : this.space.toMoon(); radius = 1_737_400; }
    else { const o = this.seen?.find(s => s.name === name); if (!o) return null; to = o.to_m; radius = o.radius_m[0] * (name === 'Saturn' ? 2 : 1); }
    return { way: unit(to), wide: Math.asin(Math.min(1, radius / len(to))) };
  }
  private shoot(eye: V3, target: V3, camUp: V3, up: V3, centre: V3, lowest: number, fov: number, near: number, groundY: number, time: number, moon: V3 | null = null): [V3, number] {
    const high = len(sub(eye, centre)) - EARTH_R, cam = this.camera;
    const floor = lowest + this.drawn(eye.x, eye.z); if (high < floor) eye = add(eye, up, floor - high);
    const above = sub(eye, centre), H = Math.max(len(above) - EARTH_R, 0.2), r = unit(above), e = sub(eye, target);
    this.origin = target;
    cam.fov = fov; cam.near = near; cam.far = Math.max(3e4, this.dist * 60) + (this.mode === 'ground' || this.mode === 'lens' ? len(e) * 1.5 : 0);
    // The land of a real place is seen to its edge, also from high up.
    if (this.terra.on) cam.far = Math.max(cam.far, 42_000 + H * 1.5);
    cam.position.set(e.x, e.y, e.z); cam.up.set(camUp.x, camUp.y, camUp.z); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const s = this.sunDir, u = this.sky.u, [ax, ay, az] = this.axes;
    u.uUp.value.set(r.x, r.y, r.z); u.uSun.value.set(s.x, s.y, s.z); u.uPad.value.set(eye.x, eye.y - groundY, eye.z);
    u.uH.value = H; u.uTime.value = time;
    u.uPlanet.value.set(ax.x, ay.x, az.x, ax.y, ay.y, az.y, ax.z, ay.z, az.z);
    this.relight(H, r);
    // Behind the Moon there is no Sun.
    const toMoon = moon && sub(moon, eye); if (toMoon && dot(toMoon, s) > 0 && len(cross(toMoon, s)) < 1_737_400) this.sun.intensity = 0;
    this.space.update(this.north(), this.flyer ? s : this.spring, r, this.flyer ? 0 : H, moon && sub(moon, eye), this.renderer.toneMappingExposure, this.renderer.getPixelRatio(), () => this.redraw(), this.moment?.bodies[0] && !this.flyer ? sub(this.moment.bodies[0].position, eye) : null,
      this.flyer ? null : this.seen, cam, this.renderer.domElement.height, this.flyer ? null : this.gazeAt);
    // The air in between, for models and hills.
    const mu = dot(r, s); air.uAirAt.value.copy(u.uPad.value); air.uAirAt.value.y = H; air.uDrift.value.set(8, 5).multiplyScalar(this.clock); air.uMist.value = this.quality ? mist(this.time, this.surface) : 0; air.uAirH.value = H; air.uAirUp.value.set(r.x, r.y, r.z); this.upHere.set(r.x, r.y, r.z); air.uAirTo.value.set(s.x, s.y, s.z); air.uAirSun.value.set(...sunlight(H, mu)).multiplyScalar(SUN); air.uAirDim.value = SUN * 0.045 * smooth(-0.1, 0.2, mu);
    const wide = this.rocket.layout?.diameter_m ?? 1, soot = !this.flyer && this.place.ground_y ? this.moment ? smooth(-1, 4, this.moment.time_s) * 0.3 + 0.7 : 0.7 : 0;
    skin.uHome.value.set(-target.x, groundY - target.y, -target.z); skin.uScorch.value.set(Math.max(2.6, wide * 2.4), soot, -groundY);
    this.push(groundY); skin.uTime.value = this.clock; this.hills.sink(groundY); this.hills.mesh.position.set(-target.x, -target.y, -target.z); this.terra.update(cam, target, this.flyer ? 0 : groundY, s); this.flora.update(this.terra, target, this.flyer ? 0 : groundY, eye.x, eye.y, eye.z, Math.tan(fov * Math.PI / 360) / 0.45); this.flora.group.visible &&= !this.flyer; this.flora.base.visible &&= !this.flyer;
    (this.flyer ? this.field : this.place).grove?.update(eye.x, eye.y, eye.z, Math.tan(fov * Math.PI / 360) / 0.45);
    return [e, H];
  }
  /** Air along the ground, from the engines or the drone's fans, lays the grass flat around it. */
  private push(groundY: number) {
    const f = this.flyer, b = this.moment?.bodies[0];
    if (f) {
      // Speed of the air below fans that hold this much, by momentum theory, over 0.45 m2 of fans.
      const speed = Math.sqrt(f.fans.reduce((a, x) => a + Math.max(x.thrust_n, 0), 0) / (2 * 1.2 * 0.45)), high = Math.max(f.position.y, 0);
      blast.value.set(f.position.x, f.position.z, clamp(speed / 6, 0, 0.85) * smooth(4, 0.3, high), 1.1 + high * 0.7);
    } else if (b?.engine_on) {
      const wide = this.rocket.layout?.diameter_m ?? 1, high = Math.max(b.position.y - groundY, 0);
      blast.value.set(b.position.x, b.position.z, Math.exp(-high / (wide * 25)), wide * 14 + high * 0.4);
    } else blast.value.z = 0;
  }
  /** Sun, sky and reflections for this height. Done again only when they have changed enough to see. */
  private relight(H: number, up: V3) {
    const key = [Math.round(Math.log(H + 60) * 6), Math.round(up.x * 40), Math.round(up.y * 40), Math.round(up.z * 40), Math.round(dot(up, this.sunDir) * 60)].join();
    if (this.lit && (key === this.lit || this.capture !== 'no' || this.clock - this.litAt < 0.2)) return;
    const jump = !this.lit; this.lit = key; this.litAt = this.clock;
    const l = this.light = lightAt(H, dot(up, this.sunDir)), most = Math.max(...l.sun, 1e-3), u = this.sky.u;
    // Above the air: the sun held back a little so that white paint keeps its detail, and the Earth's light on the
    // side turned to it given more weight, so that the two sides read apart by colour as well as by brightness.
    const out = smooth(2e4, 9e4, H); this.scene.environmentIntensity = 1 + 0.4 * out;
    this.sun.color.setRGB(l.sun[0] / most * (1 - 0.05 * out), l.sun[1] / most * (1 - 0.02 * out), l.sun[2] / most); this.sun.intensity = most * (1 - 0.28 * out);
    u.uBlue.value.set(...l.sky); air.uAirBlue.value.set(...l.sky);
    for (const s of [this.place.shade, this.field.shade]) { s.light(l.share); s.glow.value.set(...l.sun).multiplyScalar(Math.max(dot(up, this.sunDir), 0)).add(u.uBlue.value).multiplyScalar(1 / Math.PI); }
    this.shadowed.material.opacity = veil(l.share);
    this.fire.lit(l.white); this.drone.lit(l.white); this.place.lit(l.white);
    if (jump) this.renderer.toneMappingExposure = l.exposure;
    this.capture = jump ? 'now' : 'steps';
  }
  /** Once after something was built: see corners.ts. */
  private shapeCorners() {
    const looks = this.quality ? 48 : 24, l = this.rocket.layout;
    if (this.flyer) {
      if (this.corners.drone) return; this.corners.drone = true;
      const g = this.drone.group, at = g.position.clone(), turned = g.quaternion.clone(); g.position.set(0, 0, 0); g.quaternion.identity();
      corners(this.renderer, this.scene, [g], 0.12, looks);
      g.position.copy(at); g.quaternion.copy(turned); g.updateMatrixWorld(true); return;
    }
    if (!l || this.moment?.bodies[1] || !this.corners.rocket && this.corners.place === this.place.version) return;
    const o = this.origin, was = this.place.group.visible; this.rocket.pose(null, v()); this.place.group.position.set(0, 0, 0); this.place.group.visible = true; this.scene.updateMatrixWorld(true);
    if (this.corners.rocket) corners(this.renderer, this.scene, this.rocket.bodies(), l.diameter_m * 1.5, looks);
    if (this.corners.place !== this.place.version) corners(this.renderer, this.scene, this.place.around(), l.diameter_m * 2 + 1, looks);
    this.corners.rocket = false; this.corners.place = this.place.version;
    this.rocket.pose(this.moment?.bodies ?? null, o); this.place.group.position.set(-o.x, -o.y, -o.z); this.place.group.visible = was; this.scene.updateMatrixWorld(true);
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
    this.shapeCorners(); this.field.shade.update(this.renderer, this.field.group, 0, this.sunDir);
    // The sun's rays are parallel, so the drone's shadow falls inside the same narrow beam however high it is.
    const high = Math.max(0, p.y), far = 8 * 1.35 ** Math.ceil(Math.log(1 + high / this.sunDir.y / 4) / Math.log(1.35));
    this.shine(l.pieces ? 3 : this.mode === 'onboard' ? 2.6 : 1, far); this.sun.shadow.camera.layers.enable(GROUND);
    this.sun.shadow.needsUpdate = true;
    return true;
  }

  /** Where the ears are: metres from the pad, y above the ground. */
  get ears(): V3 { const p = air.uAirAt.value; return v(p.x, p.y, p.z); }
  /** How far away the camera is from the nose piece, m. For sound. */
  get listener(): number { const b = this.moment?.bodies[0]; return b ? this.mode === 'ground' ? len(b.position) : this.dist : 1e9; }
}
