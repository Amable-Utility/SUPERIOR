// The shapes every module agrees on. The first half is what the Rust core says (bridge/src/lib.rs);
// the second half is how the modules of this app see each other.

import type * as THREE from 'three';

// ---- numbers from the core ----

export interface V3 { x: number; y: number; z: number }
export interface Quat { w: number; x: number; y: number; z: number }

export interface Build { stages: BuildStage[] }
export interface BuildStage {
  /** Part ids, nose to tail. */
  stack: string[];
  surface?: SurfacePart[];
  /** Share of the liquid tanks that is filled, 0 to 1. */
  fill?: number;
}
export interface SurfacePart {
  part: string;
  /** Which part of `stack` it is fixed to. */
  on: number;
  /** Height of its lower end above that part's lower end. */
  offset_y_m: number;
}

export type Wind = 'calm' | 'light' | 'jet_stream';
export interface Site {
  id: string;
  name: string;
  latitude_deg: number;
  longitude_deg: number;
  altitude_m: number;
  rail_length_m: number;
  surface: string;
}

export interface Path {
  azimuth_deg: number;
  /** [distance along the ground, height above the pad], m. The first is [0, 0]. */
  points: [number, number][];
  end: 'coast' | 'orbit';
  /** Stop the engines at this speed over the ground, m/s. */
  stop_speed_m_s?: number | null;
}

export type Goal =
  | { aim: 'orbit'; height_m: number }
  | { aim: 'height'; height_m: number; stop_speed_m_s?: number | null };

export interface Estimate {
  path: Path;
  /** False when the rocket cannot get there; the path is then the best it can do. */
  reaches: boolean;
  apogee_m: number;
  range_m: number;
  engine_stop_s: number;
  spare_delta_v_m_s: number;
  /** [time s, height m, speed over the ground m/s, felt g] */
  track: [number, number, number, number][];
}

export interface StageReport {
  stage: number;
  engine: string;
  engines: number;
  ignition_mass_kg: number;
  burnout_mass_kg: number;
  propellant_kg: number;
  thrust_n: number;
  /** Thrust over weight at ignition. */
  twr: number;
  start_acceleration_m_s2: number;
  burnout_g: number;
  peak_g: number;
  burn_time_s: number;
  steers: boolean;
  cg_from_nose_m: number;
  cp_from_nose_m: number;
  /** How far the push of the air sits behind the balance point, in body widths. Above 1 is stable. */
  static_margin_cal: number;
  static_margin_cal_burnout: number;
  inertia_transverse_kg_m2: number;
}
/** `firing_order[0]` is the stage that lifts off. `stage` counts from the nose. */
export interface Report { length_m: number; ideal_delta_v_m_s: number; volume: Volume | null; firing_order: StageReport[] }

/** Added up once, when the rocket is finished. Weight is volume times density, piece by piece. */
export interface Volume {
  /** Inside the outer skin, without fins. */
  outside_m3: number;
  hardware_m3: number;
  propellant_m3: number;
  empty_m3: number;
  dry_kg: number;
  propellant_kg: number;
  total_kg: number;
  materials: Record<string, { m3: number; kg: number }>;
}

export interface Weights {
  /** part id: [dry weight kg, height of its balance point above its lower face m] */
  parts: Record<string, [number, number]>;
  /** kg per cubic metre, as set now. */
  densities: Record<string, number>;
  /** The handbook values. */
  real: Record<string, number>;
}

export type Command =
  | { type: 'ignite' }
  | { type: 'throttle'; level: number }
  | { type: 'shutdown' }
  | { type: 'stage' }
  | { type: 'deploy_parachute' };

export interface Telemetry {
  latitude_deg: number;
  longitude_deg: number;
  altitude_m: number;
  /** Above the pad. */
  height_m: number;
  speed_m_s: number;
  climb_m_s: number;
  mach: number;
  dynamic_pressure_pa: number;
  angle_of_attack_deg: number;
  thrust_n: number;
  felt_g: number;
  /** Lowest and highest point if everything stopped now, above sea level. */
  orbit_m: [number, number];
  static_margin_cal: number;
  region: string;
  flow: string;
}

export interface BodyView {
  /** First stage and one past the last, counted from the nose. */
  stages: [number, number];
  /** Tail of the complete rocket. Place parts from here with their `base_m`. */
  position_planet_m: V3;
  /** The same point from the pad: x east, y up, z south. */
  position_scene_m: V3;
  attitude_scene: Quat;
  /** Newest parachute released, or null. */
  parachute: number | null;
  down: boolean;
  engine_on: boolean;
  /** Engines of the cluster still running. */
  engines: number;
  throttle: number;
  /** Sideways share of thrust along body x and z. */
  swivel: [number, number];
  escape_tower: boolean;
  mass_kg: number;
  propellant_kg: number;
  telemetry: Telemetry | null;
}

export type FlightEvent = { time_s: number; body: number } & (
  | { type: 'ignition'; stage: number }
  | { type: 'liftoff' }
  | { type: 'no_liftoff' }
  | { type: 'rail_exit'; speed_m_s: number }
  | { type: 'burnout'; stage: number }
  | { type: 'engine_stop'; speed_m_s: number }
  | { type: 'separation'; dropped: number }
  | { type: 'engine_out'; left: number }
  | { type: 'escape_tower_away' }
  | { type: 'orbit'; low_m: number; high_m: number; inclination_deg: number }
  | { type: 'region'; region: string }
  | { type: 'apogee'; height_m: number }
  | { type: 'parachute'; index: number }
  | { type: 'touchdown'; speed_m_s: number }
);

export interface Summary {
  rail_exit_speed_m_s: number;
  apogee_m: number;
  apogee_time_s: number;
  max_speed_m_s: number;
  max_mach: number;
  max_dynamic_pressure_pa: number;
  max_felt_acceleration_m_s2: number;
  max_acceleration_m_s2: number;
  max_angle_of_attack_deg: number;
  max_entry_g: number;
  touchdown_speed_m_s: number | null;
}

export interface Look {
  time_s: number;
  /** [0] carries the nose; dropped pieces follow. */
  bodies: BodyView[];
  events: FlightEvent[];
  summary: Summary;
  /** Distance along the path's ground line, height, distance off to the side. Null without a path. */
  on_path: [number, number, number] | null;
  finished: boolean;
  in_orbit: boolean;
}

export interface LaunchRequest {
  build: Build;
  site: Pick<Site, 'latitude_deg' | 'longitude_deg' | 'altitude_m'> & { wind: Wind };
  /** Null flies without steering, straight off the rail. */
  path: Path | null;
  limit_g: number | null;
  rail_length_m: number;
  elevation_deg: number;
  azimuth_deg: number;
}

/** 'live' is the flight on screen. 'test' is a quick run that shows where an edited path leads. */
export type Slot = 'live' | 'test';

/** The flight core, running in its own thread. A refusal rejects with an Error in plain words. */
export interface Core {
  weights(): Promise<Weights>;
  setDensity(material: string, kg_m3: number | null): Promise<void>;
  report(build: Build): Promise<Report>;
  estimate(q: Pick<LaunchRequest, 'build' | 'site' | 'limit_g' | 'azimuth_deg'> & { goal: Goal }): Promise<Estimate>;
  /** The smooth line through the points, exactly as it is flown. */
  curve(path: Path): Promise<[number, number][]>;
  launch(slot: Slot, q: LaunchRequest): Promise<Look>;
  /** Fly on by this much, at most 60 s a call. */
  run(slot: Slot, seconds: number): Promise<Look>;
  command(slot: Slot, command: Command): Promise<void>;
}

// ---- the parts catalogue (assets/parts/catalogue.json) ----

export type Category =
  | 'nose' | 'escape' | 'capsule' | 'tank' | 'engine' | 'structure' | 'avionics'
  | 'payload' | 'recovery' | 'rcs' | 'fins' | 'wings';

export interface Part {
  id: string;
  display: string;
  family: string;
  category: Category;
  length_m: number;
  diameter_m: number;
  /** Bill of materials. Weight is the sum of volume x density. `at_m` is height above the lower face. */
  made_of: { what: string; material: string; volume_m3: number; at_m: number }[];
  /** Path under `assets/`. */
  model: string;
  model_base_m?: number;
  model_scale?: number;
  extra_models?: string[];
  attach_nodes: { id: string; position_m: number[]; direction: number[]; size_m: number }[];
  provenance: string;
  /** [distance from the front face, body radius] */
  outline_m?: [number, number][];
  /** Room inside, below and above the contents. Negative: they stick out into the next part. */
  clear_m?: [number, number];
  /** Model of what is inside, one named piece per thing. Pieces with `cut` in their extras wrap around others. */
  interior?: string;
  tanks?: { holds: string; material: string; volume_m3: number; base_m: number; length_m: number; radius_m: number }[];
  engine?: string;
  /** Engines in the cluster. */
  count?: number;
  /** Where each nozzle of a cluster sits, [x, z]. Missing means one, in the middle. */
  nozzles_m?: [number, number][];
  /** How far the nozzle reaches below the lower face. */
  overhang_m?: number;
  engine_check?: { mass_kg: number; shapes_alone_kg: number; source: string };
  /** A new stage begins at this part. */
  separates?: boolean;
  recovery?: { id: string; count?: number; diameter_m: number; cd: number }[];
  crew?: number;
  crew_limit_g?: number;
  fins?: { count: number; root_chord_m: number; tip_chord_m: number; span_m: number };
  /** Body width that fins or wings are made for. */
  fits?: number;
  published?: { mass_kg: number; note?: string; source: string };
}

export interface Engine {
  id: string;
  type: 'liquid' | 'solid' | 'hybrid' | 'electric';
  display: string;
  propellant: string;
  provenance: string;
  thrust_vacuum_N?: number;
  isp_vacuum_s?: number;
  exit_area_m2?: number;
  gimbal_deg?: number;
  throttle: [number, number];
  restarts: number;
  burn_time_s?: number;
}

// ---- a build, laid out ----

export interface PlacedPart {
  part: Part;
  stage: number;
  /** Position in the stage's `stack`, or in its `surface` list if `surface` is true. */
  index: number;
  surface: boolean;
  /** Height of its lower face above the rocket's tail. */
  base_m: number;
}

export interface EngineMount {
  stage: number;
  engine: Engine;
  part: Part;
  /** Middle of each nozzle's mouth, from the rocket's tail. */
  mouths: V3[];
  mouth_radius_m: number;
}

export interface Layout {
  parts: PlacedPart[];
  length_m: number;
  /** Widest body. */
  diameter_m: number;
  /** Height above the tail of each stage's lower and upper end. */
  stages: { bottom_m: number; top_m: number }[];
  engines: EngineMount[];
}

// ---- the player's design ----

export interface Design {
  name: string;
  /** Ready-made build this began as. */
  from: string;
  build: Build;
  site: string;
  wind: Wind;
  goal: Goal;
  azimuth_deg: number;
  limit_g: number | null;
  /** Null until estimated or drawn. */
  path: Path | null;
  /** For rockets that cannot steer: lean of the launch rail. 90 is straight up. */
  rail_elevation_deg: number;
  /** Only the densities the player changed. */
  densities: Record<string, number>;
}

/** What follows from the design. Refreshed after every edit. */
export interface Facts {
  layout: Layout;
  weights: Weights;
  /** Null while the build has problems. */
  report: Report | null;
  /** Why it cannot fly, in plain words. */
  problems: string[];
  /** Whether the engine that lifts off can swivel, so the rocket can follow a path. */
  steers: boolean;
}

export interface Store {
  readonly design: Readonly<Design>;
  readonly facts: Facts;
  /** Change the design. `label` names the step for undo. Steps with the same `merge` key join into one. */
  edit(label: string, change: (d: Design) => void, merge?: string): void;
  undo(): void;
  redo(): void;
  /** Label of the step that undo or redo would take, or null. */
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  /** Start from a ready-made build. */
  load(id: string): void;
  readonly presets: { id: string; name: string; description: string }[];
  readonly sites: Site[];
  readonly site: Site;
  /** Both call back at once with the present value, then on every change. They return a way to stop. */
  onDesign(fn: (d: Readonly<Design>) => void): () => void;
  onFacts(fn: (f: Facts) => void): () => void;
}

// ---- drawing ----
// Positions given as V3 are metres from the pad, x east, y up, z south, as 64-bit numbers.
// The GPU only sees positions relative to `view.origin`, which stays near the camera's target.

export interface BodyPose {
  stages: [number, number];
  /** Tail of the complete rocket. */
  position: V3;
  attitude: Quat;
  engine_on: boolean;
  engines: number;
  throttle: number;
  swivel: [number, number];
  parachute: number | null;
  escape_tower: boolean;
  down: boolean;
  /** Speed through the air, m/s, in pad axes. */
  velocity: V3;
}

/** One instant of a flight, ready to draw. */
export interface Moment {
  /** Flight time. Negative counts down. */
  time_s: number;
  /** Seconds of flight per second of watching. */
  warp: number;
  bodies: BodyPose[];
  /** Of bodies[0]. */
  altitude_m: number;
  air_pressure_pa: number;
  dynamic_pressure_pa: number;
  mach: number;
}

export type CameraMode = 'orbit' | 'chase' | 'ground' | 'onboard';

export interface CameraRig {
  mode: CameraMode;
  /** Camera and what it looks at, from the pad. */
  readonly position: V3;
  readonly target: V3;
  /** Show the whole rocket standing on the pad. `rise` moves it up the page, to clear panels. */
  frame(layout: Layout): void;
  update(dt: number): void;
}

export interface RocketView {
  readonly group: THREE.Group;
  /** Load and assemble the models. */
  setLayout(layout: Layout): Promise<void>;
  /** The moving group of a stage. Children use the rocket's own axes with the tail at zero. */
  stage(index: number): THREE.Group;
  /** Mark one part, as an index into `layout.parts`. */
  highlight(index: number | null): void;
  /** Which part is under this point of the page? */
  pick(clientX: number, clientY: number): number | null;
  update(dt: number): void;
}

export interface SiteView {
  readonly group: THREE.Group;
  setSite(site: Site, layout: Layout): Promise<void>;
  /** Height of the ground, from the pad's zero (the rocket's tail). Usually negative: the rocket stands on a deck. */
  readonly ground_y_m: number;
  update(dt: number): void;
}

export interface SkyView {
  setSite(site: Site): void;
  update(dt: number): void;
}

/** Flames, smoke, steam, frost, vapour, the glow of re-entry. */
export interface EffectsView {
  setLayout(layout: Layout): void;
  update(dt: number): void;
}

export interface View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  /** Unit vector towards the sun, in pad axes. */
  readonly sunDirection: V3;
  /** What drawing coordinates are measured from, in pad metres. */
  readonly origin: V3;
  readonly rig: CameraRig;
  readonly rocket: RocketView;
  readonly site: SiteView;
  readonly sky: SkyView;
  readonly effects: EffectsView;
  /** The flight instant to draw, or null while the rocket just stands there. */
  moment: Moment | null;
  /** 0 is the plainest, 2 the best. The view lowers it by itself when frames take too long. */
  readonly quality: 0 | 1 | 2;
  /** True: draw every frame. False: draw only after `redraw()`. */
  live(on: boolean): void;
  redraw(): void;
  /** Runs before each drawn frame. */
  onFrame(fn: (dt: number) => void): () => void;
  /** Pad metres to drawing coordinates. */
  toDrawing(p: V3, out: THREE.Vector3): THREE.Vector3;
}

// ---- screens ----

export type Mode = 'build' | 'path' | 'fly';

export interface App {
  readonly core: Core;
  readonly store: Store;
  readonly view: View;
  go(mode: Mode): void;
  /** A short message that fades by itself. */
  say(text: string): void;
}

export interface Screen {
  enter(): void;
  leave(): void;
}

/** `root` is this screen's own element: fill it, and add nothing outside it. */
export type MakeScreen = (app: App, root: HTMLElement) => Screen;
