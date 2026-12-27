//! A drone with four fans, flown by hand through a flight controller, in the same world as the rockets.
//!
//! Sticks -> flight controller -> four fan speeds -> thrust and twist on a free body. The controller only
//! knows what a real one knows: how the drone moves. It is not told where the weight sits; it finds out by
//! holding the drone level, which is why a load on one side makes the fans there work harder.
//!
//! Body axes: x right, y up, z back. Everything about the machine is in `assets/drone/kestrel.json`.

use crate::body::{self, Load, Mass, State, Tensor};
use crate::environment::Environment;
use crate::math::{Quat, Vec3, interp, vec3};
use libm::{asin, atan2, cos, pow, sin, sqrt};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::f64::consts::PI;

const JSON: &str = include_str!("../../assets/drone/kestrel.json");
const DENSITIES: &str = include_str!("../../assets/materials/densities.json");

pub const DT: f64 = 1.0 / 240.0;
const G: f64 = 9.80665;
/// Lift of a thin blade section per radian, with some lost at the tip.
const LIFT_SLOPE: f64 = 5.7;
/// Real propellers push air down unevenly, which costs this much more than the ideal.
const UNEVEN: f64 = 1.15;

// ---- the machine ----

#[derive(Clone, Debug, Deserialize)]
struct File {
    density_kg_m3: BTreeMap<String, f64>,
    parts: Vec<Part>,
    rotors: Rotors,
    motor: Motor,
    feet: [[f64; 3]; 4],
    /// Seen from the side, from above and from the front.
    flat_area_m2: [f64; 3],
    electronics_w: f64,
    cell: Cell,
    batteries: Vec<Battery>,
    cells_in_series: f64,
    battery_wrap: f64,
    battery_floor_m: f64,
    cargo: Cargo,
    reach_m: Reach,
}

#[derive(Clone, Debug, Deserialize)]
struct Part {
    name: String,
    material: String,
    size_m: [f64; 3],
    fill: f64,
    at: Vec<[f64; 3]>,
    #[serde(default)]
    yaw_deg: Vec<f64>,
}

#[derive(Clone, Debug, Deserialize)]
struct Rotors {
    at: [[f64; 3]; 4],
    /// 1 turns anticlockwise seen from above, -1 clockwise.
    spin: [f64; 4],
    radius_m: f64,
    solidity: f64,
    thrust_coefficient: f64,
    power_coefficient: f64,
    side_drag: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Motor {
    kv_rpm_per_v: f64,
    resistance_ohm: f64,
    no_load_a: f64,
    /// The speed controller lets no more through.
    limit_a: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Cell {
    diameter_m: f64,
    length_m: f64,
    capacity_ah: f64,
    resistance_ohm: f64,
    /// Voltage at rest by the share of charge left.
    volts: Vec<(f64, f64)>,
}

#[derive(Clone, Debug, Deserialize)]
struct Battery {
    id: String,
    parallel: f64,
    size_m: [f64; 3],
}

#[derive(Clone, Debug, Deserialize)]
struct Cargo {
    size_m: [f64; 3],
    top_m: f64,
    heaviest_kg: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Reach {
    battery: [f64; 2],
    cargo: [f64; 2],
}

/// What the player may change. Places are metres right and back from the middle.
#[derive(Clone, Debug, Deserialize)]
pub struct Loading {
    pub battery: String,
    pub battery_at: [f64; 2],
    pub cargo_kg: f64,
    pub cargo_at: [f64; 2],
}

#[derive(Deserialize)]
struct DensityFile {
    density_kg_m3: BTreeMap<String, f64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Weight {
    pub name: String,
    pub kg: f64,
}

/// A drone ready to fly: weighed, with its rotors worked out.
#[derive(Clone, Debug)]
pub struct Drone {
    file: File,
    weights: Vec<Weight>,
    tensor: Tensor,
    /// Centre of gravity from the middle of the frame.
    balance: Vec3,
    /// Lowest point of the cargo, or None.
    cargo_low: Option<Vec3>,
    parallel: f64,
    /// Blade angle that gives the thrust coefficient.
    pitch: f64,
    /// Blade friction that gives the power coefficient.
    friction: f64,
    /// One propeller and the turning part of its motor, kg m^2.
    rotor_inertia: f64,
    /// Volt seconds per radian, which is also newton metres per ampere.
    kt: f64,
}

/// The air's answer to one spinning rotor.
#[derive(Clone, Copy, Debug)]
pub struct Blow {
    pub thrust: f64,
    /// Power the air takes from the shaft, W.
    pub power: f64,
}

struct Lump {
    kg: f64,
    size: [f64; 3],
    at: Vec3,
    yaw: f64,
}

fn at(p: [f64; 3]) -> Vec3 {
    vec3(p[0], p[1], p[2])
}

impl Drone {
    pub fn new(loading: &Loading) -> Result<Self, String> {
        let file: File = serde_json::from_str(JSON).map_err(|e| e.to_string())?;
        let shared: DensityFile = serde_json::from_str(DENSITIES).map_err(|e| e.to_string())?;
        let battery =
            file.batteries.iter().find(|b| b.id == loading.battery).ok_or("unknown battery")?.clone();
        let inside = |p: [f64; 2], r: [f64; 2]| (0..2).all(|i| p[i].abs() <= r[i] + 1e-9);
        if !inside(loading.battery_at, file.reach_m.battery) || !inside(loading.cargo_at, file.reach_m.cargo)
        {
            return Err("that load does not fit on the frame".into());
        }
        if !(0.0..=file.cargo.heaviest_kg).contains(&loading.cargo_kg) {
            return Err(format!("the cargo must weigh at most {} kg", file.cargo.heaviest_kg));
        }

        let mut lumps = Vec::new();
        let mut weights = Vec::new();
        for p in &file.parts {
            let density = file.density_kg_m3.get(&p.material).or(shared.density_kg_m3.get(&p.material));
            let density = density.ok_or_else(|| format!("unknown material: {}", p.material))?;
            let kg = p.size_m[0] * p.size_m[1] * p.size_m[2] * p.fill * density;
            for (i, a) in p.at.iter().enumerate() {
                let yaw = p.yaw_deg.get(i).copied().unwrap_or(0.0).to_radians();
                lumps.push(Lump { kg, size: p.size_m, at: at(*a), yaw });
            }
            weights.push(Weight { name: p.name.clone(), kg: kg * p.at.len() as f64 });
        }
        let c = &file.cell;
        let cell = PI / 4.0 * c.diameter_m * c.diameter_m * c.length_m * file.density_kg_m3["lithium_cell"];
        let kg = cell * file.cells_in_series * battery.parallel * file.battery_wrap;
        let [x, z] = loading.battery_at;
        let height = file.battery_floor_m + battery.size_m[1] / 2.0;
        lumps.push(Lump { kg, size: battery.size_m, at: vec3(x, height, z), yaw: 0.0 });
        weights.push(Weight { name: "Battery".into(), kg });
        let mut cargo_low = None;
        if loading.cargo_kg > 0.0 {
            let (s, [x, z]) = (file.cargo.size_m, loading.cargo_at);
            let middle = vec3(x, file.cargo.top_m - s[1] / 2.0, z);
            lumps.push(Lump { kg: loading.cargo_kg, size: s, at: middle, yaw: 0.0 });
            weights.push(Weight { name: "Cargo".into(), kg: loading.cargo_kg });
            cargo_low = Some(vec3(x, file.cargo.top_m - s[1], z));
        }
        let (balance, tensor) = add_up(&lumps);

        // Two measured numbers fix the two unknowns of blade theory: how steep and how rough the blades are.
        let r = &file.rotors;
        let ct = r.thrust_coefficient * 4.0 / (PI * PI * PI);
        let cp = r.power_coefficient * 4.0 / (PI * PI * PI * PI);
        let flow = sqrt(ct / 2.0);
        let pitch = 3.0 * (2.0 * ct / (r.solidity * LIFT_SLOPE) + flow / 2.0);
        let friction = 8.0 * (cp - UNEVEN * flow * ct) / r.solidity;
        let blades = weights.iter().find(|w| w.name == "Propellers").map_or(0.0, |w| w.kg / 4.0);
        // Blades as a thin rod, and the motor's outer bell.
        let rotor_inertia = blades * pow(2.0 * r.radius_m, 2.0) / 12.0 + 0.04 * 0.016 * 0.016;
        let kt = 60.0 / (2.0 * PI * file.motor.kv_rpm_per_v);
        Ok(Self {
            weights,
            tensor,
            balance,
            cargo_low,
            parallel: battery.parallel,
            pitch,
            friction,
            rotor_inertia,
            kt,
            file,
        })
    }

    pub fn mass(&self) -> f64 {
        self.tensor.mass()
    }
    pub fn balance(&self) -> Vec3 {
        self.balance
    }

    fn disc(&self) -> f64 {
        PI * self.file.rotors.radius_m * self.file.rotors.radius_m
    }

    /// Blade theory and the momentum of the air pushed down, solved together.
    ///
    /// `climb` is the speed of the rotor along its own axis through the air and `side` across it, m/s.
    /// `near_ground` is 1 in free air and smaller where the ground holds the outflow back.
    pub fn blow(&self, density: f64, spin: f64, climb: f64, side: f64, near_ground: f64) -> Blow {
        if spin < 5.0 || density <= 0.0 {
            return Blow { thrust: 0.0, power: 0.0 };
        }
        let (r, area) = (&self.file.rotors, self.disc());
        let tip = spin * r.radius_m;
        let q = density * area * tip * tip;
        let forward = side / tip;
        let pushed = |inflow: f64| {
            let steep = self.pitch / 3.0 * (1.0 + 1.5 * forward * forward);
            q * r.solidity * LIFT_SLOPE / 2.0 * (steep - (climb + inflow) / tip / 2.0)
        };
        // The more thrust, the more inflow, and the more inflow, the less thrust: close in on the balance.
        let (mut low, mut high) = (0.0, pushed(0.0).max(0.0));
        let mut inflow = 0.0;
        for _ in 0..22 {
            let thrust = (low + high) / 2.0;
            inflow = near_ground * induced(thrust, density, area, climb, side);
            if pushed(inflow) > thrust { low = thrust } else { high = thrust }
        }
        let thrust = (low + high) / 2.0;
        let rough = r.solidity * self.friction / 8.0 * (1.0 + 4.65 * forward * forward) * q * tip;
        Blow { thrust, power: thrust * (climb + UNEVEN * inflow) + rough }
    }

    /// Spin that gives this thrust in still air, rad/s.
    fn spin_for(&self, thrust: f64, density: f64) -> f64 {
        let r = &self.file.rotors;
        let turns = sqrt(thrust.max(0.0) / (r.thrust_coefficient * density * pow(2.0 * r.radius_m, 4.0)));
        turns * 2.0 * PI
    }
    /// Twist on the shaft at this spin in still air, N m.
    fn twist_at(&self, spin: f64, density: f64) -> f64 {
        let r = &self.file.rotors;
        let turns = spin / (2.0 * PI);
        r.power_coefficient * density * turns * turns * pow(2.0 * r.radius_m, 5.0) / (2.0 * PI)
    }
    /// Volts and amperes the motor needs to hold this spin.
    fn volts_for(&self, spin: f64, density: f64) -> (f64, f64) {
        let amps = self.twist_at(spin, density) / self.kt + self.file.motor.no_load_a;
        (spin * self.kt + amps * self.file.motor.resistance_ohm, amps)
    }
    /// Fastest the motor can turn on this many volts.
    fn fastest(&self, volts: f64, density: f64) -> f64 {
        let (mut low, mut high) = (0.0, volts / self.kt);
        for _ in 0..30 {
            let w = (low + high) / 2.0;
            if self.volts_for(w, density).0 < volts { low = w } else { high = w }
        }
        low
    }

    fn rest_volts(&self, left: f64) -> f64 {
        interp(&self.file.cell.volts, left) * self.file.cells_in_series
    }
    fn battery_ohm(&self) -> f64 {
        self.file.cell.resistance_ohm * self.file.cells_in_series / self.parallel
    }
    fn capacity_ah(&self) -> f64 {
        self.file.cell.capacity_ah * self.parallel
    }
    /// Current that gives this power, and the voltage left at the plug.
    fn draw(&self, watts: f64, left: f64) -> (f64, f64) {
        let (v, r) = (self.rest_volts(left), self.battery_ohm());
        let amps = (v - sqrt((v * v - 4.0 * r * watts).max(0.0))) / (2.0 * r);
        (amps, v - amps * r)
    }
    /// Minutes until the battery is down to `end` at this power.
    fn minutes(&self, watts: f64, left: f64, end: f64) -> f64 {
        let n = 24;
        let piece = (left - end).max(0.0) / n as f64;
        (0..n)
            .map(|i| piece * self.capacity_ah() * 60.0 / self.draw(watts, end + piece * (i as f64 + 0.5)).0)
            .sum()
    }

    /// What it takes to hang still in the air: worked out on paper, before any flight.
    pub fn report(&self, density: f64) -> Report {
        let r = &self.file.rotors;
        let (reach, weight) = (r.at[0][0].abs(), self.mass() * G);
        let fans = std::array::from_fn(|i| {
            let [x, _, z] = r.at[i];
            // The one set of thrusts that lifts the weight, does not tip, and does not turn.
            let share = (1.0 + (x.signum() * self.balance.x + z.signum() * self.balance.z) / reach) / 4.0;
            let thrust = weight * share;
            let spin = self.spin_for(thrust, density);
            let (volts, amps) = self.volts_for(spin, density);
            Fan { thrust_n: thrust, rpm: spin * 60.0 / (2.0 * PI), watts: volts * amps }
        });
        let watts = fans.iter().map(|f: &Fan| f.watts).sum::<f64>() + self.file.electronics_w;
        let (_, plug) = self.draw(watts, 0.5);
        let most = pow(self.fastest(plug, density), 2.0) / pow(self.spin_for(1.0, density), 2.0);
        let mut problems = Vec::new();
        let (weakest, hardest) =
            fans.iter().fold((f64::MAX, 0.0_f64), |(a, b), f| (a.min(f.thrust_n), b.max(f.thrust_n)));
        if weakest < 0.1 * weight / 4.0 || hardest > 0.85 * most {
            problems.push("The weight is too far to one side. The fans cannot hold it level.".into());
        }
        Report {
            weights: self.weights.clone(),
            mass_kg: self.mass(),
            balance_m: [self.balance.x, self.balance.y, self.balance.z],
            fans,
            most_thrust_n: most,
            hover_w: watts,
            hover_minutes: self.minutes(watts, 1.0, LAND_ITSELF),
            energy_wh: self.minutes(1.0, 1.0, 0.0) / 60.0,
            problems,
        }
    }
}

/// Speed of the air drawn through a rotor. Between hover and a fast fall, simple momentum theory has no
/// answer because the rotor sinks into its own wash; Leishman's fit to measurements covers that stretch.
fn induced(thrust: f64, density: f64, area: f64, climb: f64, side: f64) -> f64 {
    let hover = sqrt(thrust / (2.0 * density * area));
    if hover < 1e-6 {
        return 0.0;
    }
    let (x, s) = (climb / hover, side / hover);
    let still = if x >= 0.0 {
        sqrt(x * x / 4.0 + 1.0) - x / 2.0
    } else if x > -2.0 {
        1.0 + x * (-1.125 + x * (-1.372 + x * (-1.718 - 0.655 * x)))
    } else {
        -x / 2.0 - sqrt(x * x / 4.0 - 1.0)
    };
    // Moving sideways always meets fresh air, so less has to be drawn in.
    let half = s * s / 2.0;
    hover * sqrt((sqrt(half * half + still * still * still * still) - half).max(0.0))
}

fn add_up(lumps: &[Lump]) -> (Vec3, Tensor) {
    let mass: f64 = lumps.iter().map(|l| l.kg).sum();
    let balance = lumps.iter().fold(Vec3::ZERO, |a, l| a + l.at * l.kg) * (1.0 / mass);
    let mut rows = [Vec3::ZERO; 3];
    for l in lumps {
        let [w, h, d] = l.size.map(|s| s * s / 12.0);
        // Its own shape, turned about the upright axis, then moved out to where it sits.
        let (a, b) = (h + d, w + h);
        let (c, s) = (cos(l.yaw), sin(l.yaw));
        let r = l.at - balance;
        let k = r.dot(r);
        let (xx, zz, xz) = (a * c * c + b * s * s, a * s * s + b * c * c, (b - a) * c * s);
        rows[0] += vec3(xx + k - r.x * r.x, -r.x * r.y, xz - r.x * r.z) * l.kg;
        rows[1] += vec3(-r.x * r.y, w + d + k - r.y * r.y, -r.y * r.z) * l.kg;
        rows[2] += vec3(xz - r.x * r.z, -r.y * r.z, zz + k - r.z * r.z) * l.kg;
    }
    (balance, Tensor::new(mass, rows))
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Fan {
    pub thrust_n: f64,
    pub rpm: f64,
    /// Electric power into the motor.
    pub watts: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub weights: Vec<Weight>,
    pub mass_kg: f64,
    pub balance_m: [f64; 3],
    /// What each fan does to hold it still in the air.
    pub fans: [Fan; 4],
    /// Of one fan at full speed.
    pub most_thrust_n: f64,
    pub hover_w: f64,
    pub hover_minutes: f64,
    pub energy_wh: f64,
    pub problems: Vec<String>,
}

// ---- the pilot ----

/// -1 to 1 each. Throttle up, yaw right, pitch forward and roll right are positive.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Sticks {
    pub throttle: f64,
    pub yaw: f64,
    pub pitch: f64,
    pub roll: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// Holds its place and height when the sticks are let go. The right stick sets speed.
    Steady,
    /// Holds height and stays level, but drifts. The right stick sets lean.
    Tilt,
    /// The sticks set how fast it turns, and the left one the fans directly. Nothing levels it.
    Manual,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Order {
    Start,
    Stop,
    TakeOff,
    Land,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Off,
    Idle,
    Flying,
    Landing,
    Crashed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Event {
    Started,
    Stopped,
    TookOff,
    Landed,
    BatteryLow,
    /// So little is left that it comes down by itself.
    LandingItself,
    BatteryEmpty,
    HardLanding,
    HitGround,
}

const TOP_SPEED: f64 = 12.0;
const CLIMB: f64 = 5.0;
const SINK: f64 = 3.0;
const MOST_LEAN: f64 = 35.0 * PI / 180.0;
const YAW_RATE: f64 = 2.4;
const FLIP_RATE: f64 = 7.0;
/// Fans at rest on the ground, rad/s.
const IDLE_SPIN: f64 = 130.0;
const TAKE_OFF_HEIGHT: f64 = 1.5;
const LOW: f64 = 0.2;
const LAND_ITSELF: f64 = 0.06;
/// Touching down faster than this breaks the legs, m/s.
const HARD: f64 = 3.5;

/// Memory of the flight controller.
#[derive(Clone, Copy, Debug, Default)]
struct Hands {
    /// Twist it has learned it must hold, N m: this is where uneven weight ends up.
    trim: Vec3,
    /// Extra lift it has learned it needs, m/s^2.
    lift: f64,
    /// Against steady wind, m/s^2, east and south.
    lean: [f64; 2],
    heading: f64,
    height: Option<f64>,
    place: Option<[f64; 2]>,
}

/// How the drone moves over the ground here: x east, y up, z south.
#[derive(Clone, Copy, Debug)]
struct Sense {
    attitude: Quat,
    spin: Vec3,
    place: Vec3,
    velocity: Vec3,
    height: f64,
}

pub struct Flight {
    pub drone: Drone,
    environment: Environment,
    state: State,
    /// Start of the flight on the ground, at time zero, and its axes.
    start: Vec3,
    scene: [Vec3; 3],
    steps: u64,
    /// Time asked for but shorter than a step.
    owed: f64,
    spins: [f64; 4],
    wanted: [f64; 4],
    amps: [f64; 4],
    thrusts: [f64; 4],
    volts: f64,
    left: f64,
    used_wh: f64,
    watts: f64,
    phase: Phase,
    mode: Mode,
    hands: Hands,
    /// Height the drone is taking itself to.
    rising: Option<f64>,
    settled: f64,
    held_down: f64,
    warned: u8,
    touching: usize,
    events: Vec<Event>,
    points: Vec<Point>,
}

#[derive(Clone, Copy, Debug)]
struct Point {
    /// From the centre of gravity.
    at: Vec3,
    foot: bool,
}

fn expo(s: f64) -> f64 {
    let s = s.clamp(-1.0, 1.0);
    s * (0.45 + 0.55 * s * s)
}

fn turn(a: f64) -> f64 {
    let t = a - 2.0 * PI * libm::floor(a / (2.0 * PI) + 0.5);
    if t < -PI { t + 2.0 * PI } else { t }
}

impl Flight {
    pub fn new(drone: Drone, environment: Environment, latitude_deg: f64, longitude_deg: f64) -> Self {
        let start = environment.planet.position(latitude_deg, longitude_deg, environment.ground_m);
        let c = environment.at(start).compass;
        let scene = [c.east, c.up, c.north * -1.0];
        let b = drone.balance;
        let mut points: Vec<Point> =
            drone.file.feet.iter().map(|p| Point { at: at(*p) - b, foot: true }).collect();
        let hard = drone.file.rotors.at.iter().map(|p| at(*p)).chain(drone.cargo_low);
        let hard = hard.chain([vec3(0.0, 0.09, 0.0), vec3(0.0, -0.08, -0.13)]);
        points.extend(hard.map(|p| Point { at: p - b, foot: false }));
        // Standing on its legs, facing north.
        let position = start + c.up * (b.y - drone.file.feet[0][1]);
        let state = State {
            position,
            velocity: environment.spin().cross(position),
            attitude: Quat::from_axes(scene[0], scene[1], scene[2]),
            spin: Vec3::ZERO,
        };
        Self {
            volts: drone.rest_volts(1.0),
            drone,
            environment,
            state,
            start,
            scene,
            steps: 0,
            owed: 0.0,
            spins: [0.0; 4],
            wanted: [0.0; 4],
            amps: [0.0; 4],
            thrusts: [0.0; 4],
            left: 1.0,
            used_wh: 0.0,
            watts: 0.0,
            phase: Phase::Off,
            mode: Mode::Steady,
            hands: Hands::default(),
            rising: None,
            settled: 0.0,
            held_down: 0.0,
            warned: 0,
            touching: 4,
            events: Vec::new(),
            points,
        }
    }

    pub fn time(&self) -> f64 {
        self.steps as f64 * DT
    }
    pub fn phase(&self) -> Phase {
        self.phase
    }
    /// Begin with a partly used battery.
    pub fn set_charge(&mut self, left: f64) {
        self.left = left.clamp(0.0, 1.0);
    }

    pub fn order(&mut self, o: Order) {
        match (o, self.phase) {
            (Order::Start, Phase::Off) if self.left > 0.01 => {
                self.phase = Phase::Idle;
                self.hands = Hands { heading: self.sense().1, ..Hands::default() };
                self.events.push(Event::Started);
            }
            (Order::Stop, Phase::Idle) => self.stop(),
            (Order::TakeOff, Phase::Off | Phase::Idle) if self.left > LAND_ITSELF => {
                if self.phase == Phase::Off {
                    self.order(Order::Start);
                }
                self.rising = Some(self.sense().0.height + TAKE_OFF_HEIGHT);
                self.leave_ground();
            }
            (Order::Land, Phase::Flying) => self.phase = Phase::Landing,
            // The same button stops the landing again.
            (Order::TakeOff, Phase::Landing) if self.left > LAND_ITSELF => self.phase = Phase::Flying,
            _ => {}
        }
    }

    fn stop(&mut self) {
        self.phase = Phase::Off;
        self.rising = None;
        self.events.push(Event::Stopped);
    }
    fn leave_ground(&mut self) {
        self.phase = Phase::Flying;
        self.settled = 0.0;
        self.hands = Hands { heading: self.sense().1, lift: -0.45 * G, ..Hands::default() };
        self.events.push(Event::TookOff);
    }

    /// Fly on by this much. Sticks hold still meanwhile.
    pub fn run(&mut self, seconds: f64, sticks: Sticks, mode: Mode) {
        self.owed += seconds.max(0.0);
        if mode != self.mode {
            self.mode = mode;
            let s = self.sense();
            self.hands.place = None;
            self.hands.height = None;
            self.hands.heading = s.1;
        }
        while self.owed >= DT - 1e-9 {
            self.owed -= DT;
            self.step(sticks);
        }
        self.owed = self.owed.max(0.0);
    }

    /// What the instruments say, and the heading in radians clockwise from north.
    fn sense(&self) -> (Sense, f64) {
        let here = self.environment.at(self.state.position);
        let still = self.environment.planet_attitude(self.time()).conj();
        let axes = self.scene;
        let to_scene = |v: Vec3| vec3(axes[0].dot(v), axes[1].dot(v), axes[2].dot(v));
        let flat = Quat::from_axes(axes[0], axes[1], axes[2]).conj() * still;
        let attitude = (flat * self.state.attitude).unit();
        let ahead = attitude.rotate(vec3(0.0, 0.0, -1.0));
        let sense = Sense {
            attitude,
            spin: self.state.spin,
            place: to_scene(still.rotate(self.state.position) - self.start),
            velocity: to_scene(still.rotate(self.state.velocity - here.ground_velocity)),
            height: here.altitude_m - self.environment.ground_m,
        };
        (sense, atan2(ahead.x, -ahead.z))
    }

    /// Sticks in, thrust wanted from each fan out.
    fn steer(&mut self, s: &Sense, heading: f64, sticks: Sticks, density: f64, most: f64) -> [f64; 4] {
        let mode = if self.phase == Phase::Landing { Mode::Steady } else { self.mode };
        let (m, h) = (self.drone.mass(), &mut self.hands);
        let up = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
        let deep = s.height - (self.drone.balance.y - self.drone.file.feet[0][1]);

        // Turning: the left stick, sideways.
        let yaw = expo(sticks.yaw) * YAW_RATE;
        h.heading = heading + turn(h.heading + yaw * DT - heading).clamp(-0.35, 0.35);

        let (lift, spin_wanted);
        if mode == Mode::Manual {
            let full = 4.0 * most;
            let t = sticks.throttle;
            lift = if t < 0.0 { m * G * (1.0 + t) } else { m * G + t * (0.9 * full - m * G) };
            spin_wanted = vec3(-expo(sticks.pitch) * FLIP_RATE, -yaw * 1.4, -expo(sticks.roll) * FLIP_RATE);
            h.heading = heading;
            h.place = None;
            h.height = None;
        } else {
            // Up and down: the left stick. Let go, it holds the height it has.
            let t = expo(sticks.throttle);
            let mut climb = if t > 0.0 { t * CLIMB } else { t * SINK };
            if self.phase == Phase::Landing {
                climb = -SINK * 0.6;
            }
            if let Some(top) = self.rising {
                if climb < 0.0 || climb > 0.8 || s.height > top - 0.05 {
                    self.rising = None;
                    h.height = Some(top.max(s.height));
                } else {
                    climb = (1.5 * (top - s.height)).clamp(0.15, 1.0);
                }
            }
            if climb == 0.0 {
                if h.height.is_none() && s.velocity.y.abs() < 0.4 {
                    h.height = Some(s.height);
                }
                climb = h.height.map_or(0.0, |to| (1.3 * (to - s.height)).clamp(-2.0, 2.0));
            } else {
                h.height = None;
                // Softly over the last metres.
                climb = climb.max(-(0.45 + 0.7 * deep.max(0.0)));
            }
            let miss = climb - s.velocity.y;
            h.lift = (h.lift + 2.5 * miss * DT).clamp(-0.7 * G, 0.7 * G);
            let rise = (4.0 * miss + h.lift).clamp(-0.75 * G, 12.0);

            // Sideways: the right stick, seen from the drone.
            let (ahead, right) = ([sin(h.heading), -cos(h.heading)], [cos(h.heading), sin(h.heading)]);
            let (p, r) = if self.phase == Phase::Landing {
                (0.0, 0.0)
            } else {
                (expo(sticks.pitch), expo(sticks.roll))
            };
            let k = 1.0 / sqrt((p * p + r * r).max(1.0));
            let go: [f64; 2] = std::array::from_fn(|i| (ahead[i] * p + right[i] * r) * k);
            let speed = [s.velocity.x, s.velocity.z];
            let spot = [s.place.x, s.place.z];
            let most_push = G * libm::tan(MOST_LEAN);
            let push: [f64; 2] = if mode == Mode::Tilt {
                h.place = None;
                h.lean = [0.0; 2];
                go.map(|g| g * most_push)
            } else {
                let mut to = go.map(|g| g * TOP_SPEED);
                if go == [0.0; 2] {
                    if h.place.is_none() && speed[0] * speed[0] + speed[1] * speed[1] < 0.25 {
                        h.place = Some(spot);
                    }
                    if let Some(q) = h.place {
                        to = std::array::from_fn(|i| (1.0 * (q[i] - spot[i])).clamp(-2.0, 2.0));
                    }
                } else {
                    h.place = None;
                }
                std::array::from_fn(|i| {
                    let miss = (to[i] - speed[i]).clamp(-4.0, 4.0);
                    h.lean[i] = (h.lean[i] + 0.5 * miss * DT).clamp(-4.0, 4.0);
                    1.9 * miss + h.lean[i]
                })
            };
            let size = sqrt(push[0] * push[0] + push[1] * push[1]);
            let k = if size > most_push { most_push / size } else { 1.0 };
            let along = vec3(push[0] * k, G, push[1] * k).unit();
            let nose = vec3(sin(h.heading), 0.0, -cos(h.heading));
            let x = nose.cross(along).unit();
            let wanted = Quat::from_axes(x, along, x.cross(along));
            let off = s.attitude.conj() * wanted;
            let side = if off.w < 0.0 { -2.0 } else { 2.0 };
            let limit = |v: f64, most: f64| v.clamp(-most, most);
            spin_wanted = vec3(
                limit(7.5 * side * off.x, 4.0),
                limit(3.0 * side * off.y, 1.5) - yaw,
                limit(7.5 * side * off.z, 4.0),
            );
            lift = m * (G + rise) / up.y.max(0.5);
        }

        // From how it should turn to the twist that takes, and what it has learned to hold.
        let i = self.drone.tensor.diagonal();
        let miss = spin_wanted - s.spin;
        let twist = vec3(i.x * 20.0 * miss.x, i.y * 9.0 * miss.y, i.z * 20.0 * miss.z) + h.trim;
        let (fans, room) = self.share_out(lift, twist, density, most);
        if self.touching < 3 && room {
            let h = &mut self.hands;
            h.trim += vec3(i.x * 70.0 * miss.x, i.y * 12.0 * miss.y, i.z * 70.0 * miss.z) * DT;
        }
        fans
    }

    /// The mixer: one lift and three twists become four thrusts. Staying level comes first, then height,
    /// then heading. Also says whether everything fitted.
    fn share_out(&self, lift: f64, twist: Vec3, density: f64, most: f64) -> ([f64; 4], bool) {
        let r = &self.drone.file.rotors;
        let least = 0.03 * most;
        let spin = self.drone.spin_for(1.0, density);
        let per_newton = self.drone.twist_at(spin, density);
        let level: [f64; 4] = std::array::from_fn(|i| {
            let [x, _, z] = r.at[i];
            twist.z / (4.0 * x) - twist.x / (4.0 * z)
        });
        let round: [f64; 4] = std::array::from_fn(|i| -r.spin[i] * twist.y / (4.0 * per_newton));
        let spread = |f: &[f64; 4]| {
            let (a, b) = f.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
            (a, b)
        };
        let (a, b) = spread(&level);
        let k = ((most - least) / (b - a).max(1e-9)).min(1.0);
        let level = level.map(|v| v * k);
        // Heading may use what is left.
        let (mut low, mut high) = (0.0, 1.0);
        let both = |y: f64| std::array::from_fn::<f64, 4, _>(|i| level[i] + round[i] * y);
        let fits = |f: &[f64; 4]| {
            let (a, b) = spread(f);
            b - a <= most - least + 1e-9
        };
        if !fits(&both(1.0)) {
            for _ in 0..12 {
                let y = (low + high) / 2.0;
                if fits(&both(y)) { low = y } else { high = y }
            }
            high = low;
        }
        let f = both(high);
        let (a, b) = spread(&f);
        let base = (lift / 4.0).max(least - a).min(most - b);
        (f.map(|v| (v + base).clamp(least, most)), k == 1.0 && high == 1.0)
    }

    fn step(&mut self, sticks: Sticks) {
        let here = self.environment.at(self.state.position);
        let density = here.air.density_kg_m3;
        let (s, heading) = self.sense();
        self.decide(&s, sticks);

        let powered = matches!(self.phase, Phase::Idle | Phase::Flying | Phase::Landing);
        self.wanted = match self.phase {
            Phase::Flying | Phase::Landing => {
                let fastest = self.drone.fastest(self.volts, density);
                let most = pow(fastest / self.drone.spin_for(1.0, density), 2.0);
                self.steer(&s, heading, sticks, density, most).map(|t| self.drone.spin_for(t, density))
            }
            Phase::Idle => [IDLE_SPIN; 4],
            Phase::Off | Phase::Crashed => [0.0; 4],
        };

        // Fans.
        let r = &self.drone.file.rotors;
        let to_body = self.state.attitude.conj();
        let wind = to_body.rotate(self.state.velocity - here.air_velocity);
        let up = to_body.rotate(here.compass.up);
        let mut force = Vec3::ZERO;
        let mut torque = Vec3::ZERO;
        let mut current = 0.0;
        for i in 0..4 {
            let hub = at(r.at[i]) - self.drone.balance;
            let v = wind + self.state.spin.cross(hub);
            let side = sqrt(v.x * v.x + v.z * v.z);
            let above = (s.height + hub.dot(up)).max(r.radius_m / 2.0);
            let near = if up.y > 0.5 { 1.0 - pow(r.radius_m / (4.0 * above), 2.0) } else { 1.0 };
            let w = self.spins[i];
            let air = self.drone.blow(density, w, v.y, side, near);
            let braking = if w > 5.0 { air.power / w } else { 0.0 };

            // Motor: the speed controller sets a voltage, the current follows, and the current makes the twist.
            let motor = &self.drone.file.motor;
            let mut amps = 0.0;
            if powered {
                let need = self.drone.volts_for(self.wanted[i], density).0;
                let most = self.volts.min(self.drone.kt * w + motor.limit_a * motor.resistance_ohm);
                let volts = (need + 1.5 * self.drone.kt * (self.wanted[i] - w)).clamp(0.0, most.max(0.0));
                // Most of this settles faster than one step, so solve for the speed at its end.
                let j = self.drone.rotor_inertia / DT;
                let grip = self.drone.kt * self.drone.kt / motor.resistance_ohm;
                let drive = self.drone.kt * (volts / motor.resistance_ohm - motor.no_load_a);
                let next = ((j * w + drive - braking) / (j + grip)).max(0.0);
                amps = (volts - self.drone.kt * next) / motor.resistance_ohm;
                current += (amps * volts / self.volts.max(1.0)).max(0.0);
                self.spins[i] = next;
            } else {
                let rub = motor.no_load_a * self.drone.kt + braking;
                self.spins[i] = (w - rub * DT / self.drone.rotor_inertia).max(0.0);
            }
            let twist = if powered { self.drone.kt * (amps - motor.no_load_a) } else { 0.0 };
            // Blades meet more drag going forward than back, which holds the drone back in the wind.
            let hold = r.side_drag * density * pow(r.radius_m, 3.0) * w;
            let push = vec3(-hold * v.x, air.thrust, -hold * v.z);
            // A spinning rotor resists being tipped.
            let wheel = vec3(0.0, r.spin[i] * self.drone.rotor_inertia * w, 0.0);
            force += push;
            torque += hub.cross(push) + vec3(0.0, -r.spin[i] * twist, 0.0) - self.state.spin.cross(wheel);
            self.amps[i] = amps;
            self.thrusts[i] = air.thrust;
        }

        // Battery.
        let electronics =
            if self.left > 0.0 { self.drone.file.electronics_w / self.volts.max(1.0) } else { 0.0 };
        current += electronics;
        // The capacitors on the power leads smooth out sudden pulls.
        let plug = (self.drone.rest_volts(self.left) - current * self.drone.battery_ohm()).max(0.0);
        self.volts += (plug - self.volts) * 0.3;
        self.left = (self.left - current * DT / 3600.0 / self.drone.capacity_ah()).max(0.0);
        self.used_wh += current * self.volts * DT / 3600.0;
        self.watts += (current * self.volts - self.watts) * DT / 0.3;

        self.fly(force, torque, density);
        self.steps += 1;
        self.touch(sticks);
    }

    /// Changes that need no pilot: leaving the ground, the battery running down.
    fn decide(&mut self, s: &Sense, sticks: Sticks) {
        if self.phase == Phase::Idle && sticks.throttle > 0.12 {
            self.leave_ground();
        }
        let flying = matches!(self.phase, Phase::Flying | Phase::Landing);
        if self.left < LOW && self.warned == 0 {
            self.warned = 1;
            self.events.push(Event::BatteryLow);
        }
        if self.left < LAND_ITSELF && self.warned == 1 && flying {
            self.warned = 2;
            self.phase = Phase::Landing;
            self.events.push(Event::LandingItself);
        }
        if self.left <= 0.0 && self.warned < 3 {
            self.warned = 3;
            self.phase = if self.touching > 2 { Phase::Off } else { Phase::Crashed };
            self.events.push(Event::BatteryEmpty);
        }
        if !flying {
            return;
        }
        // On its legs and not asked to rise: the flight is over.
        let down = self.phase == Phase::Landing || sticks.throttle < -0.1;
        let still = self.touching >= 3 && s.velocity.norm() < 0.5;
        self.settled = if down && still && self.rising.is_none() { self.settled + DT } else { 0.0 };
        if self.settled > 0.35 {
            let itself = self.phase == Phase::Landing;
            self.phase = Phase::Idle;
            self.events.push(Event::Landed);
            if itself {
                self.stop();
            }
        }
    }

    /// Move the body by one step under the fans, the air, its weight and the ground.
    fn fly(&mut self, force: Vec3, torque: Vec3, density: f64) {
        let (env, points, tensor) = (&self.environment, &self.points, self.drone.tensor);
        let area = self.drone.file.flat_area_m2;
        let weight = tensor.mass() * G;
        let near = env.at(self.state.position).altitude_m - env.ground_m < 1.0;
        // Each point gives by a few millimetres and swallows most of the bounce.
        let (stiff, soft) = (weight / 4.0 / 0.003, 0.28 * sqrt(weight / 0.003 * tensor.mass()));
        let settling = if near { 260.0 } else { 0.0 };
        self.state = body::step(&self.state, DT, settling, |s, _| {
            let here = env.at(s.position);
            let to_body = s.attitude.conj();
            let v = to_body.rotate(s.velocity - here.air_velocity);
            let drag = |v: f64, a: f64| -0.5 * density * 1.1 * a * v.abs() * v;
            let mut f = force + vec3(drag(v.x, area[0]), drag(v.y, area[1]), drag(v.z, area[2]));
            // Air also holds back turning, a little.
            let mut t = torque + s.spin * (-0.002 * density);
            if near {
                let up = to_body.rotate(here.compass.up);
                let over = to_body.rotate(s.velocity - here.ground_velocity);
                let height = here.altitude_m - env.ground_m;
                for p in points {
                    let deep = -(height + p.at.dot(up));
                    if deep <= 0.0 {
                        continue;
                    }
                    let v = over + s.spin.cross(p.at);
                    let fall = v.dot(up);
                    let push = (stiff * deep - soft * fall).max(0.0);
                    let slide = v - up * fall;
                    let speed = slide.norm();
                    let grip = (0.7 * push / speed.max(1e-9)).min(soft);
                    let one = up * push - slide * grip;
                    f += one;
                    t += p.at.cross(one);
                }
            }
            Load { force: f, torque: t, gravity: here.gravity, inertia: tensor }
        });
    }

    /// See what touches the ground, and whether it survived.
    fn touch(&mut self, sticks: Sticks) {
        let here = self.environment.at(self.state.position);
        let to_body = self.state.attitude.conj();
        let up = to_body.rotate(here.compass.up);
        let height = here.altitude_m - self.environment.ground_m;
        let was = std::mem::take(&mut self.touching);
        if height > 1.0 {
            self.held_down = 0.0;
            return;
        }
        let over = to_body.rotate(self.state.velocity - here.ground_velocity);
        // Half the width of a tilted propeller disc hangs below its hub.
        let hang = self.drone.file.rotors.radius_m * sqrt((1.0 - up.y * up.y).max(0.0));
        let turning = self.spins.iter().any(|w| *w > 60.0);
        let mut broken = None;
        for (i, p) in self.points.iter().enumerate() {
            let low = height + p.at.dot(up);
            let hub = (4..8).contains(&i);
            if low < 0.0 {
                let fall = (over + self.state.spin.cross(p.at)).dot(up);
                if p.foot {
                    self.touching += 1;
                }
                if was == 0 && fall < -HARD {
                    broken = Some(Event::HardLanding);
                } else if !p.foot {
                    broken = broken.or(Some(Event::HitGround));
                }
            } else if hub && turning && low < hang {
                broken = broken.or(Some(Event::HitGround));
            }
        }
        if let Some(e) = broken.filter(|_| self.phase != Phase::Crashed) {
            self.phase = Phase::Crashed;
            self.events.push(e);
        }
        // Like many drones: left stick all the way down on the ground stops the fans.
        let held = self.phase == Phase::Idle && sticks.throttle < -0.9;
        self.held_down = if held { self.held_down + DT } else { 0.0 };
        if self.held_down > 1.0 {
            self.stop();
        }
    }

    pub fn look(&mut self) -> Look {
        let (s, heading) = self.sense();
        let up = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
        let here = self.environment.at(self.state.position);
        let flying = matches!(self.phase, Phase::Flying | Phase::Landing);
        let full = self.drone.fastest(self.volts, here.air.density_kg_m3);
        // The middle of the frame, not the balance point, carried on to the exact moment asked for.
        let middle = s.place - s.attitude.rotate(self.drone.balance);
        let ground = self.drone.file.feet[0][1];
        Look {
            time_s: self.time() + self.owed,
            phase: self.phase,
            mode: self.mode,
            position: middle + s.velocity * self.owed,
            attitude: s.attitude,
            velocity: s.velocity,
            height_m: (s.height - s.attitude.rotate(self.drone.balance).y + ground).max(0.0),
            speed_m_s: sqrt(s.velocity.x * s.velocity.x + s.velocity.z * s.velocity.z),
            climb_m_s: s.velocity.y,
            heading_deg: (heading.to_degrees() + 360.0) % 360.0,
            lean_deg: asin(sqrt((1.0 - up.y * up.y).clamp(0.0, 1.0))).to_degrees(),
            fans: std::array::from_fn(|i| FanNow {
                rpm: self.spins[i] * 60.0 / (2.0 * PI),
                share: (self.spins[i] / full.max(1.0)).min(1.0),
                thrust_n: self.thrusts[i],
            }),
            battery: BatteryNow {
                left: self.left,
                volts: self.volts,
                watts: self.watts,
                used_wh: self.used_wh,
                minutes: flying.then(|| self.drone.minutes(self.watts.max(1.0), self.left, LAND_ITSELF)),
            },
            events: std::mem::take(&mut self.events),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Look {
    pub time_s: f64,
    pub phase: Phase,
    pub mode: Mode,
    /// Middle of the frame from the start, x east, y up, z south.
    pub position: Vec3,
    pub attitude: Quat,
    pub velocity: Vec3,
    /// Of the feet, when level.
    pub height_m: f64,
    pub speed_m_s: f64,
    pub climb_m_s: f64,
    pub heading_deg: f64,
    pub lean_deg: f64,
    pub fans: [FanNow; 4],
    pub battery: BatteryNow,
    pub events: Vec<Event>,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct FanNow {
    pub rpm: f64,
    /// Of the fastest it could turn now.
    pub share: f64,
    pub thrust_n: f64,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct BatteryNow {
    /// 1 is full.
    pub left: f64,
    pub volts: f64,
    pub watts: f64,
    pub used_wh: f64,
    /// Until it lands by itself, at the power used now.
    pub minutes: Option<f64>,
}
