// What the Rust core says (bridge/src/lib.rs), what the parts catalogue holds, and the player's design.

// ---- numbers from the core ----

export interface V3 { x: number; y: number; z: number }
export interface Quat { w: number; x: number; y: number; z: number }

/** A set of equal boosters or pods, evenly around the lowest stage. */
export interface SideSet extends BuildStage { count: number; /** Height of their lower end above that of the rocket. */ up_m?: number; turn_deg?: number; /** Room between their skin and the rocket's. */ gap_m?: number }
export interface Build { stages: BuildStage[]; sides?: SideSet[]; /** Parts of any width join. */ loose?: boolean; /** Measured elsewhere, in place of our own values. */ air?: AirTables }
/** For the complete rocket, on its widest cross-section. */
export interface AirTables {
  /** Mach, drag coefficient. */
  drag?: [number, number][];
  /** Mach, lift slope per radian, metres from the nose tip to where it acts. */
  lift?: [number, number, number][];
}
/** Weather of a real day. Heights are above the sea. */
export interface Weather {
  /** Height, speed in m/s, where it blows from in degrees. */
  winds: [number, number, number][];
  /** Height, degrees Celsius. */
  temperatures: [number, number][];
  /** At the pad. */
  ground_c: number | null; ground_hpa: number | null;
}
export interface BuildStage {
  /** Part ids, nose to tail. */
  stack: string[];
  surface?: SurfacePart[];
  /** Share of the liquid tanks that is filled, 0 to 1. */
  fill?: number;
  /** What the player typed in for parts of the stack. */
  set_weights?: ({ on: number } & SetValues)[];
  /** The same for the whole stage. It wins over its parts. */
  set_stage?: SetValues;
}
/** Typed in by the player, in place of what follows from shape and material. */
export interface SetValues {
  /** Without propellant. */
  dry_kg?: number;
  /** Balance point above the lower face, without propellant. */
  balance_m?: number;
  /** Drag coefficient on its own widest cross-section, or for fins, on that of the body. */
  cd?: number;
  /** Height of the bumps on its surface. */
  rough_m?: number;
}
/** What one part does to the whole rocket. */
export interface Effect {
  /** Set of side boosters, or null. Its numbers are for the whole set. */
  side: number | null;
  stage: number; index: number; surface: boolean;
  /** Loaded, and its balance point from the nose tip. */
  mass_kg: number; balance_m: number;
  /** On the rocket's widest cross-section. Lift is per radian. */
  cd: number; lift: number; pressure_m: number | null;
  /** Turns per second it would settle at alone, per m/s. */
  spins: number; holds_spin: number;
}
export interface SurfacePart extends SetValues {
  part: string;
  /** Which part of `stack` it is fixed to. */
  on: number;
  /** Height of its lower end above that part's lower end. */
  offset_y_m: number;
}

export type Wind = 'calm' | 'light' | 'jet_stream';
export type Gusts = 'none' | 'light' | 'moderate' | 'severe';
export interface Site {
  id: string;
  name: string;
  latitude_deg: number;
  longitude_deg: number;
  altitude_m: number;
  rail_length_m: number;
  /** `coast` and `cliffs` have the sea to their east. */
  surface: string;
  /** Scenery of its own, drawn in place of the plain ground of its kind. */
  scenery?: 'cliffs';
  /** A real place: `assets/terrain/<name>.json` holds its measured heights, `<name>_colour.webp` its colour from above. */
  terrain?: string;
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
  /** Airspeed near the ground at which its fins begin to flutter. Null if they are hollow or there are none. */
  flutter_m_s: number | null;
}
/** `firing_order[0]` is the stage that lifts off. `stage` counts from the nose. */
export interface SideReport { count: number; mass_kg: number; dry_kg: number; propellant_kg: number; length_m: number; thrust_n: number; burn_time_s: number; off_m: number }
export interface Report { sides: SideReport[]; length_m: number; ideal_delta_v_m_s: number; volume: Volume | null; joints: { above: PartPlace; below: PartPlace; holds: Strength }[]; firing_order: StageReport[] }
/** Where a part is listed in a build. */
export interface PartPlace { stage: number; index: number; surface: boolean }

/** The most a joint can carry, one kind of load at a time: N, and N m for bending and twisting. Null: it cannot break that way. */
export interface Strength { pull_n: number | null; push_n: number | null; side_n: number | null; bend_nm: [number, number]; twist_nm: number }
export type How = 'pull' | 'push' | 'side' | 'bend' | 'twist';
/** Hardest load on a joint in a crash, and the most it can take. */
export interface JointLoad { name: string; broke: boolean; how: How; load: number; limit: number }
/** One part of a rocket that touched the ground, or one fin of a set. */
export interface PieceView extends PartPlace {
  fin: number;
  /** Where the tail of the complete rocket would be if the part were still in place on it, from the pad. */
  position: V3;
  attitude: Quat;
  /** Length crushed away at the lower and upper end. */
  crushed_m: [number, number];
  /** Where its wall has folded in: height above the rocket's tail, angle round it, depth and width. */
  folds: [number, number, number, number][];
}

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
  | { type: 'deploy_parachute' }
  /** The three below only count in orbit. */
  | { type: 'fly_on' }
  | { type: 'point'; to: Heading }
  | { type: 'boost'; by_m_s: number }
  /** Near the Moon: come down on the engine. */
  | { type: 'land' }
  /** Swing the landing legs out. */
  | { type: 'legs' }
  /** Open the air brakes this far, 0 to 1. */
  | { type: 'brakes'; level: number };
export type Heading = 'forward' | 'backward' | 'north' | 'south' | 'outward' | 'inward';

export interface Telemetry {
  latitude_deg: number;
  longitude_deg: number;
  altitude_m: number;
  /** Above the pad. */
  height_m: number;
  speed_m_s: number;
  /** Relative to the middle of the Earth, which does not turn. */
  space_speed_m_s: number;
  climb_m_s: number;
  mach: number;
  dynamic_pressure_pa: number;
  /** Hottest skin. */
  skin_k: number | null;
  angle_of_attack_deg: number;
  thrust_n: number;
  felt_g: number;
  /** Lowest and highest point if everything stopped now, above sea level. */
  orbit_m: [number, number];
  static_margin_cal: number;
  /** Balance point and centre of pressure, from the nose tip of the complete rocket. */
  balance_m: number;
  pressure_m: number;
  drag_n: number;
  /** Turns per second about the long axis. */
  spin_hz: number;
  region: string;
  flow: string;
  moon: NearMoon | null;
}

/** The Moon from the rocket. `to_m` goes to its middle, in the axes the pad had at lift-off. `orbit_m` is there once the Moon rules. */
export interface NearMoon { to_m: V3; height_m: number; speed_m_s: number; orbit_m: [number, number] | null }
/** A burn that leads to the Moon, times from now. */
/** The path to come: seconds from now, the rocket and the Moon. */
export interface Ahead { track: [number, V3, V3][]; closest: [number, number] | null; hits: 'moon' | 'earth' | null }
/** The Sun or a planet from the rocket, in the axes the pad had at lift-off. */
export interface SkyBody { name: string; to_m: V3; radius_m: [number, number]; pole: V3; turned_deg: number; lit_from_sun: V3 }
/** A planet on the map: distances in Sun distances (AU), axes of the plane of the Earth's path. `path_au` is one round from now in 180 equal times. */
export interface MapPlanet { name: string; at_au: V3; speed_m_s: number; sun_au: number; closest_au: number; farthest_au: number; roundness: number; path_tilt_deg: number; axis_tilt_deg: number; year_days: number; turn_h: number; radius_m: number; gravity_m_s2: number; path_au: V3[] }
export interface Trip { wait_s: number; by_m_s: number; arrive_s: number; pass_m: number }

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
  legs_out: boolean;
  /** How far the air brakes are open, 0 to 1. */
  brakes: number;
  /** Lean of a gliding wing into its turn, rad, positive to the right. */
  bank: number;
  escape_tower: boolean;
  mass_kg: number;
  propellant_kg: number;
  /** The engine is off and can be lit. */
  can_light: boolean;
  telemetry: Telemetry | null;
  /** A side booster by itself: its set, and which one of it. */
  booster: [number, number] | null;
  /** Sets still fixed to it. The propellant is that of one booster. */
  sides: { set: number; on: boolean; propellant_kg: number }[];
  /** From the first touch of the ground on. `ground` is that place. Broken joints come first. */
  landing: { ground: V3; pieces: PieceView[]; joints: JointLoad[]; /** In water. Goes for the first part. */ water: 'afloat' | 'sunk' | null } | null;
}

export type FlightEvent = { time_s: number; body: number } & (
  | { type: 'ignition'; stage: number }
  | { type: 'liftoff' }
  | { type: 'no_liftoff' }
  | { type: 'rail_exit'; speed_m_s: number }
  | { type: 'burnout'; stage: number }
  | { type: 'side_burnout'; set: number }
  | { type: 'sides_away'; set: number; dropped: [number, number] }
  | { type: 'engine_stop'; speed_m_s: number }
  | { type: 'separation'; dropped: number }
  | { type: 'engine_out'; left: number }
  | { type: 'escape_tower_away' }
  | { type: 'orbit'; low_m: number; high_m: number; inclination_deg: number }
  | { type: 'boost_end' }
  | { type: 'entry' }
  | { type: 'flutter'; stage: number; speed_m_s: number }
  | { type: 'too_hot'; stage: number; index: number; surface: boolean }
  | { type: 'region'; region: string }
  | { type: 'apogee'; height_m: number }
  | { type: 'parachute'; index: number }
  | { type: 'touchdown'; speed_m_s: number; /** Into water. */ water: boolean }
  | { type: 'legs_out' }
  /** Landing on the engine is not possible here and now. */
  | { type: 'no_landing' }
  | { type: 'moon_landing'; speed_m_s: number }
  /** It ran into the Sun or another planet. */
  | { type: 'hit_body'; name: string; speed_m_s: number }
  | { type: 'rule'; index: number }
  | { type: 'broke'; joint: number }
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
  /** Highest airspeed as a share of the speed at which a fin begins to flutter. */
  max_flutter: number;
  /** The skin that came closest to what it stands. */
  skin: { stage: number; index: number; surface: boolean; hottest_k: number; stands_k: number } | null;
  /** How much of the heat shield has charred away, and how thick it was. */
  shield_m: [number, number] | null;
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
  site: Pick<Site, 'latitude_deg' | 'longitude_deg' | 'altitude_m'> & { wind: Wind; surface?: string; terrain?: string; mound?: [number, number, number, number]; gusts?: Gusts; gust_seed?: number; weather?: Weather | null; sun_longitude_deg?: number };
  /** Null flies without steering, straight off the rail. */
  path: Path | null;
  limit_g: number | null;
  rail_length_m: number;
  elevation_deg: number;
  azimuth_deg: number;
  /** False leaves them packed: a crash test. */
  parachutes?: boolean;
  program?: Program;
}

// ---- control rules (core/src/rules.rs) ----

export type Watch = 'time_s' | 'height_m' | 'climb_m_s' | 'speed_m_s' | 'mach' | 'pressure_pa' | 'felt_g' | 'propellant' | 'since_burnout_s' | 'since_staging_s' | 'since_top_s';
export interface When { what: Watch; above: boolean; value: number }
export type Act = { type: 'ignite' | 'shutdown' | 'stage' | 'deploy_parachute' | 'land' | 'legs' | 'end' } | { type: 'throttle' | 'brakes'; level: number } | { type: 'top_at'; m: number } | { type: 'hold_speed'; m_s: number } | { type: 'spin'; deg_s: number };
export interface Rule { when: When[]; act: Act }
/** Another beginning than on the pad. In the air: only rockets without steering. */
export type Start = { at: 'air'; height_m: number; speed_m_s: number } | { at: 'earth_orbit' | 'moon_orbit'; height_m: number };
export interface Program {
  rules: Rule[];
  start: Start | null;
  stages_by_rule: boolean;
  parachutes_by_rule: boolean;
  /** Stages dropped with propellant left land on their engines. */
  stages_return?: boolean;
  /** Side boosters that can come back stop with this share of their propellant left. */
  sides_keep?: number;
}

// ---- many flights with small differences ----

export type Quantity = 'wind_speed' | 'wind_turn_deg' | 'air_density' | 'rail_tilt_deg' | 'rail_turn_deg' | 'dry_weight' | 'balance_m' | 'drag' | 'lift' | 'thrust' | 'impulse'
  | 'engine_lean_deg' | 'fin_turn_deg' | 'staging_late_s' | 'parachute_late_s' | 'parachute_drag' | 'parachute_fails';
export interface Spread { what: Quantity; shape: 'normal' | 'even' | 'log_normal'; size: number }
export type Trial = Record<Exclude<Quantity, 'engine_lean_deg' | 'parachute_fails'>, number> & { engine_lean_deg: [number, number]; parachute_fails: boolean };
export interface Outcome {
  trial: Trial; lifted: boolean; orbit: boolean;
  /** Body 0 carries the nose, the others are dropped stages in the order they fell off. */
  places: { body: number; east_m: number; north_m: number; speed_m_s: number }[];
  apogee_m: number; apogee_time_s: number; time_s: number; max_speed_m_s: number; max_mach: number; max_pressure_pa: number; max_felt_g: number; rail_exit_m_s: number; max_angle_deg: number;
}

/** 'live' is the flight on screen. 'test' is a quick run that shows where an edited path leads, 'draft' the same for a rocket that is being built. */
export type Slot = 'live' | 'test' | 'draft';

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
  | 'payload' | 'recovery' | 'rcs' | 'fins' | 'wings' | 'legs' | 'brakes';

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
  /** Width of a motor's nozzle. */
  mouth_m?: number;
  engine_check?: { mass_kg: number; shapes_alone_kg: number; source: string };
  /** A new stage begins at this part. */
  separates?: boolean;
  recovery?: { id: string; count?: number; diameter_m: number; cd: number; strip_m?: [number, number] | null; rotor_m?: [number, number, number] | null; wing_m?: [number, number] | null; deploy?: { event: string; altitude_m?: number } }[];
  crew?: number;
  crew_limit_g?: number;
  fins?: { count: number; root_chord_m: number; tip_chord_m: number; span_m: number; sweep_length_m?: number; thickness_m?: number; planar?: boolean; cant_deg?: number; edge?: 'square' | 'rounded' | 'airfoil'; tube?: boolean };
  legs?: Legs;
  brakes?: Brakes;
  /** Body width that fins, wings, legs or air brakes are made for. */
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
  /** Case of a motor. */
  diameter_m?: number; length_m?: number;
  propellant_mass_kg?: number;
  loaded_mass_kg?: number;
  mass_flow_kg_s?: number;
  thrust_curve_s_N?: [number, number][];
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
  /** Fins on a body of another width than theirs stand this much further out. */
  out_m?: number;
}

export interface EngineMount {
  stage: number;
  engine: Engine;
  part: Part;
  /** Middle of each nozzle's mouth, from the rocket's tail. */
  mouths: V3[];
  mouth_radius_m: number;
}

/** Where one side booster stands: from the rocket's tail to its own, and its turn about the long axis. */
export interface SidePlace { set: number; number: number; at: V3; turn: Quat }

export interface Layout {
  parts: PlacedPart[];
  length_m: number;
  /** Widest body. */
  diameter_m: number;
  /** Height above the tail of each stage's lower and upper end. */
  stages: { bottom_m: number; top_m: number; /** A side booster, measured from its own lower end. */ side?: SidePlace }[];
  engines: EngineMount[];
  /** Each set as a small rocket of its own. */
  sides: { layout: Layout; places: SidePlace[] }[];
}

// ---- the player's design ----

// ---- parts the player makes ----

export type OwnKind = 'nose' | 'tube' | 'tank' | 'engine' | 'recovery' | 'fins' | 'wings' | 'legs' | 'brakes' | 'capsule' | 'escape' | 'avionics' | 'payload' | 'rcs';
/** What the player draws and picks. The flight core works out everything else. */
/** A solid motor with its measured thrust curve. */
export interface Motor {
  name: string; maker: string; diameter_m: number; length_m: number; propellant_kg: number; loaded_kg: number;
  /** [seconds, newtons] */
  curve: [number, number][];
  /** Made up from the name of the motor until its file is opened. */
  guessed?: boolean;
}
/** `at_m` above the ground on the way down, or at the top of the flight without it. */
/** `strip_m`: a streamer, length and width. */
export interface Canopy { diameter_m: number; cd: number; strip_m?: [number, number] | null; /** Blades, their length and width. */ rotor_m?: [number, number, number] | null; /** A gliding wing: how wide and how deep. */ wing_m?: [number, number] | null; at_m?: number | null; kg?: number }
/** Plates around the body, hinged at their upper edge. */
export interface Brakes { count: number; wide_m: number; tall_m: number }
/** Two lower tubes and a brace to each foot. */
export interface Legs { count: number; reach_m: number; /** Feet below the lower end of the set. */ drop_m: number; /** Between the upper ends of brace and lower tubes. */ brace_m: number; tube_m: number; pad_m: number; stroke_m: number; folds: boolean }
export interface Sketch {
  id: string;
  name: string;
  kind: OwnKind;
  /** [distance from the front, radius], front to back. */
  outline_m: [number, number][];
  smooth: boolean;
  wall_m: number;
  material: string;
  finish: string;
  holds?: string;
  engine?: { like: string; exit_diameter_m: number; count: number; /** A real motor from a file. It keeps its size. */ motor?: Motor };
  fins?: { count: number; root_chord_m: number; tip_chord_m: number; span_m: number; sweep_length_m: number; cant_deg?: number; edge?: 'square' | 'rounded' | 'airfoil'; tube?: boolean };
  /** Any outline for a fin, [from the front, outwards], in place of its four corners. */
  fin_outline_m?: [number, number][];
  /** Half an ellipse. */
  fin_round?: boolean;
  legs?: Legs;
  brakes?: Brakes;
  fits_m?: number;
  chute_m?: number;
  /** Each parachute by itself, in place of a main one and a small one. */
  chutes?: Canopy[];
  /** What it carries: instruments, an experiment, gas, or an escape rocket's propellant. */
  load_kg?: number;
  crew?: number;
  /** Heat shield of a capsule. */
  shield_m?: number;
  /** Cork glued over the outside. */
  cork_m?: number;
  /** Outside thickness of wings. */
  thick_m?: number;
  separates?: boolean;
}
export interface MadeFacts {
  weight_kg: number; balance_m: number; material_m3: number; empty_m3: number; area_m2: number;
  /** Middle, lying on its two ends. For fins, a tip under its lift at 100 m/s and 5 degrees. */
  bends_m: number;
  folds_n: number | null; tears_n: number | null;
  /** At 100 m/s at sea level. */
  drag_n: number; lift_n: number | null;
  propellant_kg: number | null; thrust_vacuum_n: number | null; thrust_ground_n: number | null; nozzle_area_m2: number | null; burns_s: number | null; lands_kg: number | null;
  /** What one foot stands from below, and the heaviest rocket the feet catch at 3 m/s. */
  foot_n: number | null; soft_kg: number | null;
  /** Drag of open air brakes at 100 m/s at sea level, and the speed there that bends their arms. */
  brakes_n: number | null; brakes_bend_m_s: number | null;
}
export interface Made { part: Part; facts: MadeFacts; /** Nozzle area against the engine it copies. */ scale: number }

export interface Design {
  name: string;
  /** Ready-made build this began as. */
  from: string;
  build: Build;
  site: string;
  wind: Wind;
  gusts: Gusts;
  /** Another number, other gusts. */
  gust_seed: number;
  /** Null is the average day. */
  weather: Weather | null;
  goal: Goal;
  azimuth_deg: number;
  limit_g: number | null;
  /** Null until estimated or drawn. */
  path: Path | null;
  /** For rockets that cannot steer: lean of the launch rail. 90 is straight up. */
  rail_elevation_deg: number;
  /** Control rules and a start in the air. Missing: the usual flight. */
  program?: Program;
  /** Only the densities the player changed. */
  densities: Record<string, number>;
  /** Parts the player made, used here or not. */
  own: Sketch[];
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

// ---- drawing ----

export interface BodyPose {
  stages: [number, number];
  /** Tail of the complete rocket, from the pad: x east, y up, z south. */
  position: V3;
  attitude: Quat;
  engine_on: boolean;
  engines: number;
  throttle: number;
  swivel: [number, number];
  parachute: number | null;
  legs_out: boolean;
  brakes: number;
  bank: number;
  escape_tower: boolean;
  down: boolean;
  /** m/s, in pad axes. */
  velocity: V3;
  /** Side boosters still fixed to it. */
  sides: { set: number; on: boolean }[];
  /** Once it has touched the ground. */
  landing: { ground: V3; pieces: PieceView[]; water: 'afloat' | 'sunk' | null } | null;
}

/** One instant of a flight, ready to draw. */
export interface Moment {
  time_s: number;
  bodies: BodyPose[];
  /** Of bodies[0]. */
  latitude_deg: number;
  longitude_deg: number;
  height_m: number;
  altitude_m: number;
  mach: number;
  dynamic_pressure_pa: number;
  /** From the rocket to the middle of the Moon, in the axes the pad had at lift-off. */
  moon_m: V3 | null;
  /** The Sun first, then the planets. Only once in orbit. */
  sky?: SkyBody[] | null;
}

// ---- the drone ----

/** Places are metres right and back from the middle of the frame. */
export interface Loading { battery: string; battery_at: [number, number]; cargo_kg: number; cargo_at: [number, number] }
export interface DroneReport {
  weights: { name: string; kg: number }[];
  mass_kg: number;
  /** Balance point: right, up, back. */
  balance_m: [number, number, number];
  /** What each fan does to hold it still in the air. Front right, back left, front left, back right. */
  fans: { thrust_n: number; rpm: number; watts: number }[];
  most_thrust_n: number;
  hover_w: number;
  hover_minutes: number;
  energy_wh: number;
  /** `push_n` is the smallest push on the far end of the part that breaks the joint. */
  joints: { name: string; count: number; holds: Strength; push_n: number }[];
  problems: string[];
}
/** -1 to 1 each. Up, right, forward and right are positive. */
export interface Sticks { throttle: number; yaw: number; pitch: number; roll: number }
export type FlyMode = 'steady' | 'tilt' | 'manual';
export type DroneOrder = 'start' | 'stop' | 'take_off' | 'land';
export type DronePhase = 'off' | 'idle' | 'flying' | 'landing' | 'crashed';
export type DroneEvent = 'started' | 'stopped' | 'took_off' | 'landed' | 'battery_low' | 'landing_itself' | 'battery_empty' | 'hit_ground' | 'hit_object' | 'tipped_over';
/** Something the drone can fly into. Heights are from the ground. */
export type Solid =
  | { shape: 'round'; x: number; z: number; low: number; high: number; low_radius: number; high_radius: number }
  | { shape: 'box'; x: number; z: number; low: number; high: number; half_x: number; half_z: number; turn: number };
export interface DroneLook {
  time_s: number;
  phase: DronePhase;
  mode: FlyMode;
  /** Middle of the frame from the start: x east, y up, z south. */
  position: V3;
  attitude: Quat;
  velocity: V3;
  height_m: number;
  speed_m_s: number;
  climb_m_s: number;
  heading_deg: number;
  lean_deg: number;
  /** `share` is of the fastest it could turn now. */
  fans: { rpm: number; share: number; thrust_n: number }[];
  battery: { left: number; volts: number; watts: number; used_wh: number; minutes: number | null };
  /** Once something broke: frame, 4 arms, 4 motors, 4 propellers, 4 legs, battery, camera, cargo. Each carries the frame's axes with it. */
  pieces: { position: V3; attitude: Quat; velocity: V3 }[] | null;
  joints: JointLoad[] | null;
  events: DroneEvent[];
}
