//! Flying the same rocket many times with small differences, to see where it may come down.
//!
//! No two real flights are alike: the wind is a little stronger, the engine pushes a little harder, the rail is not
//! quite straight. Each of these gets a spread, every flight draws its own values, and the landings show how far
//! apart the outcomes lie. The method is the Monte Carlo method (Metropolis and Ulam, 1949).
//!
//! The draws are not left to pure luck. Each spread is cut into as many equal shares as there are flights and every
//! share is used once (Latin hypercube sampling: McKay, Beckman and Conover, 1979), so that a few hundred flights say
//! as much as many more would. Every quantity draws from its own stream: adding one never changes another.

use crate::atmosphere::Air;
use crate::environment::Environment;
use crate::propulsion::Kind;
use crate::rocket::Rocket;
use crate::world::{Command, DT, EventKind, LaunchPad, World};
use core::f64::consts::PI;
use libm::{cos, exp, log, sin, sqrt};
use serde::{Deserialize, Serialize};

/// What may differ from one flight to the next.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Quantity {
    /// Share of the wind that was planned with.
    WindSpeed,
    WindTurnDeg,
    /// Share of the air's density.
    AirDensity,
    /// Added to the lean of the rail, and to its compass direction.
    RailTiltDeg,
    RailTurnDeg,
    /// Share of the weight without propellant.
    DryWeight,
    /// Moves the balance point of everything but the propellant towards the tail.
    BalanceM,
    Drag,
    Lift,
    /// Stronger thrust for a shorter time, from the same propellant.
    Thrust,
    /// Stronger thrust for the same time.
    Impulse,
    /// Engine not quite in line with the rocket, to a random side.
    EngineLeanDeg,
    /// Every fin turned a little about the line it stands on.
    FinTurnDeg,
    /// Later than planned. Never earlier.
    StagingLateS,
    ParachuteLateS,
    ParachuteDrag,
    /// The spread is the chance, 0 to 1, that no parachute opens at all.
    ParachuteFails,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    /// Bell curve. The spread is one standard deviation.
    Normal,
    /// Anything within the spread is equally likely.
    Even,
    /// Bell curve of the logarithm: never below zero. For shares.
    LogNormal,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Spread {
    pub what: Quantity,
    pub shape: Shape,
    pub size: f64,
}

/// How one flight differs from the plan.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Trial {
    pub wind_speed: f64,
    pub wind_turn_deg: f64,
    pub air_density: f64,
    pub rail_tilt_deg: f64,
    pub rail_turn_deg: f64,
    pub dry_weight: f64,
    pub balance_m: f64,
    pub drag: f64,
    pub lift: f64,
    pub thrust: f64,
    pub impulse: f64,
    /// Body x and z.
    pub engine_lean_deg: [f64; 2],
    pub fin_turn_deg: f64,
    pub staging_late_s: f64,
    pub parachute_late_s: f64,
    pub parachute_drag: f64,
    pub parachute_fails: bool,
}

impl Default for Trial {
    fn default() -> Self {
        Self {
            wind_speed: 1.0,
            wind_turn_deg: 0.0,
            air_density: 1.0,
            rail_tilt_deg: 0.0,
            rail_turn_deg: 0.0,
            dry_weight: 1.0,
            balance_m: 0.0,
            drag: 1.0,
            lift: 1.0,
            thrust: 1.0,
            impulse: 1.0,
            engine_lean_deg: [0.0; 2],
            fin_turn_deg: 0.0,
            staging_late_s: 0.0,
            parachute_late_s: 0.0,
            parachute_drag: 1.0,
            parachute_fails: false,
        }
    }
}

/// Splitmix64 (Steele, Lea and Flood, 2014).
pub fn random(state: &mut u64) -> f64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
}

/// Share of a bell curve below `x`, by its continued fraction and series (Abramowitz and Stegun 26.2).
fn below(x: f64) -> f64 {
    let a = x.abs();
    let bell = exp(-a * a / 2.0) / sqrt(2.0 * PI);
    let upper = if a < 3.0 {
        let (mut term, mut sum, mut n) = (a, a, 1.0);
        while term > 1e-17 {
            n += 2.0;
            term *= a * a / n;
            sum += term;
        }
        0.5 - bell * sum
    } else {
        let mut f = a;
        for k in (1..=60).rev() {
            f = a + f64::from(k) / f;
        }
        bell / f
    };
    if x > 0.0 { 1.0 - upper } else { upper }
}

/// The value of a bell curve that this share lies below. Found by halving, so it is as exact as `below`.
pub fn bell(share: f64) -> f64 {
    let (mut low, mut high) = (-8.0, 8.0);
    for _ in 0..52 {
        let mid = (low + high) / 2.0;
        if below(mid) < share { low = mid } else { high = mid }
    }
    (low + high) / 2.0
}

/// Shares between 0 and 1 for all flights of one quantity, each part of the range used once.
fn shares(seed: u32, stream: u64, flights: usize) -> Vec<f64> {
    let mut state = u64::from(seed) ^ (stream + 1).wrapping_mul(0xD1B5_4A32_D192_ED03);
    let mut order: Vec<usize> = (0..flights).collect();
    for i in (1..flights).rev() {
        order.swap(i, (random(&mut state) * (i + 1) as f64) as usize);
    }
    order.into_iter().map(|k| (k as f64 + random(&mut state)) / flights as f64).collect()
}

/// Every flight's own differences. The same seed gives the same ones.
pub fn draw(spreads: &[Spread], seed: u32, flights: usize) -> Result<Vec<Trial>, String> {
    let mut out = vec![Trial::default(); flights];
    for s in spreads {
        let shareful = matches!(
            s.what,
            Quantity::WindSpeed
                | Quantity::AirDensity
                | Quantity::DryWeight
                | Quantity::Drag
                | Quantity::Lift
                | Quantity::Thrust
                | Quantity::Impulse
                | Quantity::ParachuteDrag
        );
        if !(s.size.is_finite() && s.size >= 0.0) {
            return Err("a spread must be zero or more".into());
        }
        if shareful && s.size > 1.0 || s.what == Quantity::ParachuteFails && s.size > 1.0 {
            return Err("that spread is more than the whole of it".into());
        }
        let stream = 2 * s.what as u64;
        let sides = shares(seed, stream + 1, flights);
        for (i, u) in shares(seed, stream, flights).into_iter().enumerate() {
            let x = match s.shape {
                Shape::Even => s.size * (2.0 * u - 1.0),
                _ => s.size * bell(u),
            };
            // A share of something: never less than a twentieth of it.
            let share = match s.shape {
                Shape::LogNormal => exp(sqrt(log(1.0 + s.size * s.size)) * bell(u)),
                _ => (1.0 + x).max(0.05),
            };
            let t = &mut out[i];
            match s.what {
                Quantity::WindSpeed => t.wind_speed = share,
                Quantity::WindTurnDeg => t.wind_turn_deg = x,
                Quantity::AirDensity => t.air_density = share,
                Quantity::RailTiltDeg => t.rail_tilt_deg = x,
                Quantity::RailTurnDeg => t.rail_turn_deg = x,
                Quantity::DryWeight => t.dry_weight = share,
                Quantity::BalanceM => t.balance_m = x,
                Quantity::Drag => t.drag = share,
                Quantity::Lift => t.lift = share,
                Quantity::Thrust => t.thrust = share,
                Quantity::Impulse => t.impulse = share,
                Quantity::EngineLeanDeg => {
                    let way = 2.0 * PI * sides[i];
                    t.engine_lean_deg = [x * cos(way), x * sin(way)];
                }
                Quantity::FinTurnDeg => t.fin_turn_deg = x,
                Quantity::StagingLateS => t.staging_late_s = x.abs(),
                Quantity::ParachuteLateS => t.parachute_late_s = x.abs(),
                Quantity::ParachuteDrag => t.parachute_drag = share,
                Quantity::ParachuteFails => t.parachute_fails = u < s.size,
            }
        }
    }
    Ok(out)
}

impl Trial {
    fn vary(&self, rocket: &mut Rocket) {
        for s in &mut rocket.stages {
            for l in &mut s.dry {
                l.mass *= self.dry_weight;
                l.station += self.balance_m;
            }
            for f in s.fins.iter_mut().filter(|f| !f.planar) {
                f.cant_deg += self.fin_turn_deg;
            }
            match &mut s.engine.kind {
                Kind::None => {}
                Kind::Solid { curve, impulse, .. } => {
                    let k = self.thrust;
                    curve.iter_mut().for_each(|p| *p = (p.0 / k, p.1 * k * self.impulse));
                    impulse.iter_mut().for_each(|i| *i *= self.impulse);
                }
                Kind::Fluid { gross_n: push, flow_kg_s, .. }
                | Kind::Electric { thrust_n: push, flow_kg_s } => {
                    *push *= self.thrust * self.impulse;
                    *flow_kg_s *= self.thrust;
                }
            }
        }
        for p in &mut rocket.parachutes {
            p.cd *= self.parachute_drag;
        }
        rocket.drag.iter_mut().for_each(|p| p.1 *= self.drag);
        rocket.shape_drag.iter_mut().flat_map(|(_, t)| t).for_each(|p| p.1 *= self.drag);
        rocket.drag_given.iter_mut().flatten().flatten().for_each(|p| p.1 *= self.drag);
        rocket.drag_share *= self.drag;
        rocket.lift *= self.lift;
        for s in &mut rocket.sides {
            self.vary(&mut s.rocket);
        }
    }

    /// The world for this flight.
    pub fn world(&self, mut rocket: Rocket, mut environment: Environment, pad: LaunchPad) -> World {
        self.vary(&mut rocket);
        let [x, z] = self.engine_lean_deg.map(f64::to_radians).map(sin);
        rocket.engine_lean = [x, z];
        environment.wind.change(self.wind_speed, self.wind_turn_deg);
        environment.thicker *= self.air_density;
        let pad = LaunchPad {
            elevation_deg: pad.elevation_deg + self.rail_tilt_deg,
            azimuth_deg: pad.azimuth_deg + self.rail_turn_deg,
            ..pad
        };
        let mut world = World::new(rocket, environment, pad);
        world.autopilot.staging_delay_s += self.staging_late_s;
        world.autopilot.parachute_late_s = self.parachute_late_s;
        world.autopilot.parachutes = !self.parachute_fails;
        world
    }
}

/// Where a piece came down, seen from the pad.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Place {
    /// 0 carries the nose. The others are dropped stages, in the order they fell off.
    pub body: usize,
    pub east_m: f64,
    pub north_m: f64,
    pub speed_m_s: f64,
}

/// What came of one flight.
#[derive(Clone, Debug, Serialize)]
pub struct Outcome {
    pub trial: Trial,
    pub lifted: bool,
    pub orbit: bool,
    pub places: Vec<Place>,
    pub apogee_m: f64,
    pub apogee_time_s: f64,
    pub time_s: f64,
    pub max_speed_m_s: f64,
    pub max_mach: f64,
    pub max_pressure_pa: f64,
    pub max_felt_g: f64,
    pub rail_exit_m_s: f64,
    /// Largest angle to the air on the way up, where it still matters.
    pub max_angle_deg: f64,
}

/// Longest flight followed, s.
const LONGEST_S: f64 = 4.0 * 3600.0;

/// Fly to the ground, or into orbit. What breaks on landing is not worked out.
pub fn fly(mut world: World, trial: Trial) -> Outcome {
    world.crashes = false;
    world.sync_in(&[Command::Ignite]);
    let (mut lifted, mut orbit, mut places) = (false, false, vec![]);
    let mut steps = 0u64;
    while !world.finished() && (steps as f64) * DT < LONGEST_S {
        world.step();
        steps += 1;
        for e in world.take_events() {
            match e.kind {
                EventKind::Liftoff => lifted = true,
                EventKind::Orbit { .. } => orbit = true,
                EventKind::Touchdown { speed_m_s, .. } => {
                    let [east_m, north_m] = world.from_pad(e.body);
                    places.push(Place { body: e.body, east_m, north_m, speed_m_s });
                }
                _ => {}
            }
        }
    }
    let s = world.summary();
    Outcome {
        trial,
        lifted,
        orbit,
        places,
        apogee_m: s.apogee_m,
        apogee_time_s: s.apogee_time_s,
        time_s: world.time(),
        max_speed_m_s: s.max_speed_m_s,
        max_mach: s.max_mach,
        max_pressure_pa: s.max_dynamic_pressure_pa,
        max_felt_g: s.max_felt_acceleration_m_s2 / 9.80665,
        rail_exit_m_s: s.rail_exit_speed_m_s,
        max_angle_deg: s.max_angle_of_attack_deg,
    }
}

/// Denser or thinner air than planned.
pub(crate) fn thicken(mut air: Air, k: f64) -> Air {
    air.density_kg_m3 *= k;
    air
}
