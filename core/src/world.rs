//! The running simulation: commands in, a fixed step, a snapshot out.
//!
//! ```text
//! world.sync_in(&commands);
//! world.step();
//! let snapshot = world.sync_out();
//! ```

use crate::aero;
use crate::atmosphere::{FlowRegime, Region};
use crate::body::{self, Inertia, State};
use crate::earth::Compass;
use crate::environment::{Environment, Surroundings};
use crate::math::{Quat, Vec3, vec3};
use crate::propulsion::Kind;
use crate::rocket::{Deploy, MassProperties, Parachute, Rocket};
use libm::{cos, sin};
use serde::{Deserialize, Serialize};
use std::ops::Range;

/// Length of one step. Fixed, so a flight always repeats exactly.
pub const DT: f64 = 1.0 / 240.0;

#[derive(Clone, Copy, Debug)]
pub struct LaunchPad {
    pub latitude_deg: f64,
    pub longitude_deg: f64,
    pub rail_length_m: f64,
    /// 90 is straight up.
    pub elevation_deg: f64,
    /// Compass direction the rail leans towards.
    pub azimuth_deg: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Autopilot {
    /// Drop each spent stage and light the next.
    pub staging: bool,
    /// Wait between burnout and staging.
    pub staging_delay_s: f64,
}

impl Default for Autopilot {
    fn default() -> Self {
        Self { staging: true, staging_delay_s: 0.5 }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    /// Light the current stage, or relight it if it can restart.
    Ignite,
    /// Share of full thrust. Held within what the engine allows; solid motors ignore it.
    Throttle {
        level: f64,
    },
    /// Stop the engine. Solid motors cannot stop.
    Shutdown,
    /// Drop the lowest stage and light the next.
    Stage,
    DeployParachute,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Event {
    pub time_s: f64,
    /// Which body it happened to. 0 carries the nose.
    pub body: usize,
    #[serde(flatten)]
    pub kind: EventKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EventKind {
    Ignition {
        stage: usize,
    },
    Liftoff,
    /// The engine stopped before the rocket moved.
    NoLiftoff,
    RailExit {
        speed_m_s: f64,
    },
    Burnout {
        stage: usize,
    },
    /// The dropped stages carry on as this new body.
    Separation {
        dropped: usize,
    },
    Region {
        region: Region,
    },
    Apogee {
        height_m: f64,
    },
    Parachute {
        index: usize,
    },
    Touchdown {
        speed_m_s: f64,
    },
}

/// Best and worst values of the flight so far, for the body that carries the nose.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Summary {
    pub rail_exit_speed_m_s: f64,
    /// Above the launch pad.
    pub apogee_m: f64,
    pub apogee_time_s: f64,
    pub max_speed_m_s: f64,
    pub max_mach: f64,
    pub max_dynamic_pressure_pa: f64,
    /// What an accelerometer on board reads. Excludes gravity.
    pub max_felt_acceleration_m_s2: f64,
    /// Rate of change of velocity, gravity included.
    pub max_acceleration_m_s2: f64,
    /// Largest angle to the airflow under power or coasting up, once clear of the rail.
    pub max_angle_of_attack_deg: f64,
    pub touchdown_speed_m_s: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// Held to the rail: distance moved along it, and speed.
    Rail {
        travel: f64,
        speed: f64,
    },
    Flying,
    Down,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Ignition {
    Ready,
    Burning,
    /// Stopped by command, so it may have restarts left.
    Stopped,
    Spent,
}

#[derive(Clone, Debug)]
struct Body {
    stages: Range<usize>,
    phase: Phase,
    state: State,
    /// Place and attitude relative to the planet once it has landed.
    rest: (Vec3, Quat),
    ignition: Ignition,
    restarts: u32,
    burn_time: f64,
    burnout_at: Option<f64>,
    throttle: f64,
    /// How many parachutes have been released, and when the last was.
    released: usize,
    released_at: f64,
    past_apogee: bool,
    region: Region,
}

/// One step's worth of engine behaviour.
struct Burn {
    /// Share of the step the engine runs, when propellant runs out part way.
    share: f64,
    running: bool,
}

#[derive(Clone, Debug)]
pub struct World {
    pub environment: Environment,
    pub autopilot: Autopilot,
    rocket: Rocket,
    pad: LaunchPad,
    /// Rail foot, planet-fixed.
    foot: Vec3,
    pad_compass: Compass,
    rail: Vec3,
    rail_attitude: Quat,
    /// Propellant left in each stage, kg.
    left: Vec<f64>,
    bodies: Vec<Body>,
    commands: Vec<Command>,
    events: Vec<Event>,
    summary: Summary,
    tick: u64,
}

impl World {
    pub fn new(rocket: Rocket, environment: Environment, pad: LaunchPad) -> Self {
        let foot = environment.planet.position(pad.latitude_deg, pad.longitude_deg, environment.ground_m);
        let c = environment.planet.locate(foot).1;
        let (el, az) = (pad.elevation_deg.to_radians(), pad.azimuth_deg.to_radians());
        let rail = c.to_planet([cos(el) * sin(az), cos(el) * cos(az), sin(el)]);
        let side = c.to_planet([cos(az), -sin(az), 0.0]);
        let rail_attitude = Quat::from_axes(side, rail, side.cross(rail));
        let restarts = rocket.stages[rocket.stages.len() - 1].engine.restarts;
        let body = Body {
            stages: 0..rocket.stages.len(),
            phase: Phase::Rail { travel: 0.0, speed: 0.0 },
            state: State {
                position: Vec3::ZERO,
                velocity: Vec3::ZERO,
                attitude: Quat::IDENTITY,
                spin: Vec3::ZERO,
            },
            rest: (foot, rail_attitude),
            ignition: Ignition::Ready,
            restarts,
            burn_time: 0.0,
            burnout_at: None,
            throttle: 1.0,
            released: 0,
            released_at: 0.0,
            past_apogee: false,
            region: environment.atmosphere.region(environment.ground_m),
        };
        let mut world = Self {
            left: rocket.full_tanks(),
            rocket,
            environment,
            autopilot: Autopilot::default(),
            pad,
            foot,
            pad_compass: c,
            rail,
            rail_attitude,
            bodies: vec![body],
            commands: vec![],
            events: vec![],
            summary: Summary::default(),
            tick: 0,
        };
        world.bodies[0].state = world.on_rail(0.0, 0.0, 0.0);
        world
    }

    pub fn time(&self) -> f64 {
        self.tick as f64 * DT
    }

    pub fn summary(&self) -> &Summary {
        &self.summary
    }

    /// Everything has come to rest.
    pub fn finished(&self) -> bool {
        self.bodies.iter().all(|b| b.phase == Phase::Down)
    }

    /// Queue commands. They take effect at the start of the next step, never during one.
    pub fn sync_in(&mut self, commands: &[Command]) {
        self.commands.extend_from_slice(commands);
    }

    /// Advance everything by `DT`.
    pub fn step(&mut self) {
        for c in std::mem::take(&mut self.commands) {
            self.obey(c);
        }
        if let (true, Some(t)) = (self.autopilot.staging, self.bodies[0].burnout_at)
            && self.bodies[0].stages.len() > 1
            && self.time() - t >= self.autopilot.staging_delay_s
        {
            self.separate();
        }
        for i in 0..self.bodies.len() {
            self.advance(i);
        }
        self.tick += 1;
    }

    // ---- commands ----

    fn obey(&mut self, c: Command) {
        let b = &self.bodies[0];
        let engine = &self.rocket.stages[b.stages.end - 1].engine;
        let solid = matches!(engine.kind, Kind::Solid { .. });
        match c {
            Command::Ignite => self.ignite(),
            Command::Throttle { level } => {
                let [low, high] = engine.throttle;
                // NaN fails the comparison and is ignored.
                if level >= 0.0 {
                    self.bodies[0].throttle = level.clamp(low, high);
                }
            }
            Command::Shutdown if b.ignition == Ignition::Burning && !solid => {
                self.bodies[0].ignition = Ignition::Stopped;
            }
            Command::Shutdown => {}
            Command::Stage if b.stages.len() > 1 && b.phase == Phase::Flying => self.separate(),
            Command::Stage => {}
            Command::DeployParachute if b.phase == Phase::Flying => self.release(0),
            Command::DeployParachute => {}
        }
    }

    fn ignite(&mut self) {
        let time_s = self.time();
        let b = &mut self.bodies[0];
        match b.ignition {
            Ignition::Ready => {}
            Ignition::Stopped if b.restarts > 0 => b.restarts -= 1,
            _ => return,
        }
        if b.phase != Phase::Down {
            b.ignition = Ignition::Burning;
            let stage = b.stages.end - 1;
            self.events.push(Event { time_s, body: 0, kind: EventKind::Ignition { stage } });
        }
    }

    /// Drop the lowest stage of the main body and light the next.
    fn separate(&mut self) {
        let whole = self.bodies[0].clone();
        let split = whole.stages.end - 1;
        let old = self.rocket.mass(whole.stages.clone(), &self.left);
        let piece = |stages: Range<usize>| {
            let m = self.rocket.mass(stages.clone(), &self.left);
            // Each piece keeps the motion its own centre of gravity already had.
            let arm = vec3(0.0, old.station - m.station, 0.0);
            let s = whole.state;
            Body {
                stages,
                state: State {
                    position: s.position + s.attitude.rotate(arm),
                    velocity: s.velocity + s.attitude.rotate(s.spin.cross(arm)),
                    ..s
                },
                burnout_at: None,
                burn_time: 0.0,
                ..whole.clone()
            }
        };
        let mut upper = piece(0..split);
        let mut lower = piece(split..whole.stages.end);
        let engine = &self.rocket.stages[split - 1].engine;
        upper.ignition = Ignition::Ready;
        upper.restarts = engine.restarts;
        upper.throttle = engine.throttle[1];
        lower.ignition = Ignition::Spent;
        lower.released = 0;
        self.bodies[0] = upper;
        self.bodies.push(lower);
        let dropped = self.bodies.len() - 1;
        self.emit(0, EventKind::Separation { dropped });
        if !self.bodies[0].past_apogee {
            self.ignite();
        }
    }

    fn release(&mut self, i: usize) {
        let time = self.time();
        let b = &mut self.bodies[i];
        if b.stages.start == 0 && b.released < self.rocket.parachutes.len() {
            b.released += 1;
            b.released_at = time;
            let index = b.released - 1;
            self.emit(i, EventKind::Parachute { index });
        }
    }

    fn emit(&mut self, body: usize, kind: EventKind) {
        self.events.push(Event { time_s: self.time(), body, kind });
    }

    // ---- motion ----

    fn advance(&mut self, i: usize) {
        if self.bodies[i].phase == Phase::Down {
            return;
        }
        let stage = self.bodies[i].stages.end - 1;
        let burn = self.plan_burn(i);
        let before = self.left[stage];
        match self.bodies[i].phase {
            Phase::Rail { travel, speed } => self.slide(i, travel, speed, &burn),
            _ => self.fly(i, &burn),
        }
        self.left[stage] = self.left_at(i, before, &burn, 1.0);
        if burn.running {
            self.bodies[i].burn_time += DT;
            self.note_burnout(i, stage);
        }
        self.watch(i);
    }

    fn plan_burn(&self, i: usize) -> Burn {
        let b = &self.bodies[i];
        let stage = b.stages.end - 1;
        let e = &self.rocket.stages[stage].engine;
        if b.ignition != Ignition::Burning {
            return Burn { share: 0.0, running: false };
        }
        let need = e.flow(b.throttle) * DT;
        let usable = self.left[stage] - self.unusable(stage);
        let share = if need > 0.0 { (usable / need).clamp(0.0, 1.0) } else { 1.0 };
        Burn { share, running: true }
    }

    fn unusable(&self, stage: usize) -> f64 {
        let s = &self.rocket.stages[stage];
        s.propellant() * s.engine.residual
    }

    /// Propellant left in the burning stage part way through a step.
    fn left_at(&self, i: usize, before: f64, burn: &Burn, share_of_step: f64) -> f64 {
        let b = &self.bodies[i];
        let s = &self.rocket.stages[b.stages.end - 1];
        if !burn.running {
            before
        } else if let Kind::Solid { .. } = s.engine.kind {
            s.propellant() * (1.0 - s.engine.burnt_share(b.burn_time + share_of_step * DT))
        } else {
            before - s.engine.flow(b.throttle) * DT * burn.share * share_of_step
        }
    }

    fn note_burnout(&mut self, i: usize, stage: usize) {
        let b = &self.bodies[i];
        let e = &self.rocket.stages[stage].engine;
        let empty = match e.kind {
            Kind::Solid { .. } => b.burn_time >= e.burn_time(),
            _ => self.left[stage] <= self.unusable(stage) + 1e-9,
        };
        if empty {
            let time = self.time() + DT;
            self.bodies[i].ignition = Ignition::Spent;
            self.bodies[i].burnout_at = Some(time);
            self.emit(i, EventKind::Burnout { stage });
            if matches!(self.bodies[i].phase, Phase::Rail { travel: 0.0, .. }) {
                self.bodies[i].phase = Phase::Down;
                self.emit(i, EventKind::NoLiftoff);
            }
        }
    }

    fn mass_at(&self, i: usize, burn: &Burn, share_of_step: f64) -> MassProperties {
        let stages = self.bodies[i].stages.clone();
        let stage = stages.end - 1;
        if !burn.running {
            return self.rocket.mass(stages, &self.left);
        }
        let mut left = self.left.clone();
        left[stage] = self.left_at(i, left[stage], burn, share_of_step);
        self.rocket.mass(stages, &left)
    }

    fn thrust(&self, i: usize, burn: &Burn, share_of_step: f64, ambient_pa: f64) -> f64 {
        let b = &self.bodies[i];
        if !burn.running {
            return 0.0;
        }
        let e = &self.rocket.stages[b.stages.end - 1].engine;
        e.thrust(b.burn_time + share_of_step * DT, b.throttle, ambient_pa) * burn.share
    }

    fn slide(&mut self, i: usize, travel: f64, speed: f64, burn: &Burn) {
        let start = self.time();
        let pull = |travel: f64, speed: f64, share: f64| {
            let s = self.on_rail(travel, speed, start + share * DT);
            let here = self.environment.at(s.position);
            let m = self.mass_at(i, burn, share);
            let wind = s.attitude.conj().rotate(s.velocity - here.air_velocity);
            let stages = self.bodies[i].stages.clone();
            let drag = aero::air_load(&self.rocket, stages, m.station, &here.air, wind, Vec3::ZERO).force.y;
            let along = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
            let w = self.environment.spin();
            let weight = here.gravity - w.cross(w.cross(s.position));
            let a = (self.thrust(i, burn, share, here.air.pressure_pa) + drag) / m.mass + weight.dot(along);
            // The foot of the rail holds the rocket up.
            if travel <= 0.0 { a.max(0.0) } else { a }
        };
        let a1 = pull(travel, speed, 0.0);
        let (x2, v2) = (travel + speed * DT / 2.0, speed + a1 * DT / 2.0);
        let a2 = pull(x2, v2, 0.5);
        let (x3, v3) = (travel + v2 * DT / 2.0, speed + a2 * DT / 2.0);
        let a3 = pull(x3, v3, 0.5);
        let (x4, v4) = (travel + v3 * DT, speed + a3 * DT);
        let a4 = pull(x4, v4, 1.0);
        let mut x = travel + (speed + 2.0 * (v2 + v3) + v4) * DT / 6.0;
        let mut v = speed + (a1 + 2.0 * (a2 + a3) + a4) * DT / 6.0;
        if x <= 0.0 {
            (x, v) = (0.0, v.max(0.0));
        }
        let foot = self.environment.at(self.bodies[i].state.position).gravity;
        self.feel(i, a1 - foot.dot(self.bodies[i].state.attitude.rotate(vec3(0.0, 1.0, 0.0))), a1);
        self.bodies[i].phase = Phase::Rail { travel: x, speed: v };
        self.bodies[i].state = self.on_rail(x, v, start + DT);
        if travel == 0.0 && x > 0.0 {
            self.emit(i, EventKind::Liftoff);
        }
        if x >= self.pad.rail_length_m {
            self.bodies[i].phase = Phase::Flying;
            self.summary.rail_exit_speed_m_s = v;
            self.emit(i, EventKind::RailExit { speed_m_s: v });
        }
    }

    /// State of the whole rocket held to the rail.
    fn on_rail(&self, travel: f64, speed: f64, time: f64) -> State {
        let m = self.rocket.mass(0..self.rocket.stages.len(), &self.left);
        let turn = self.environment.planet_attitude(time);
        let position = turn.rotate(self.foot + self.rail * (travel + self.rocket.length - m.station));
        let attitude = turn * self.rail_attitude;
        let w = self.environment.spin();
        State {
            position,
            velocity: turn.rotate(self.rail * speed) + w.cross(position),
            attitude,
            spin: attitude.conj().rotate(w),
        }
    }

    fn fly(&mut self, i: usize, burn: &Burn) {
        let b = &self.bodies[i];
        let stages = b.stages.clone();
        let (m0, m1) = (self.mass_at(i, burn, 0.0), self.mass_at(i, burn, 1.0));
        let here = self.environment.at(b.state.position);
        let speed = (b.state.velocity - here.air_velocity).norm();

        // Gas leaving the nozzle carries spin away. It outweighs the inertia lost with it.
        let flow = (m0.mass - m1.mass) / DT;
        let nozzle = self.rocket.stages[stages.end - 1].back - m0.station;
        let jet_damping = (flow * nozzle * nozzle + (m1.transverse - m0.transverse) / DT).max(0.0);

        let mut settling = aero::settling_rate(&self.rocket, stages.clone(), &m0, &here.air, speed);
        let canopy = self.canopy(i, speed);
        let line = m0.station - self.rocket.parachute_station;
        settling += here.air.density_kg_m3 * speed * canopy * (1.0 / m0.mass + line * line / m0.transverse);

        let (mut felt, mut total) = (0.0, 0.0);
        let next = body::step(&b.state, DT, settling, |s, share| {
            let here = self.environment.at(s.position);
            // Mass changes little within a step, so a straight line between its ends is exact enough.
            let mix = |a: f64, b: f64| a + share * (b - a);
            let cg = mix(m0.station, m1.station);
            let inertia = Inertia {
                mass: mix(m0.mass, m1.mass),
                transverse: mix(m0.transverse, m1.transverse),
                axial: mix(m0.axial, m1.axial),
            };
            let through_air = s.attitude.conj().rotate(s.velocity - here.air_velocity);
            let mut air = aero::air_load(&self.rocket, stages.clone(), cg, &here.air, through_air, s.spin);
            air.force.y += self.thrust(i, burn, share, here.air.pressure_pa);
            if canopy > 0.0 {
                let arm = vec3(0.0, cg - self.rocket.parachute_station, 0.0);
                let v = through_air + s.spin.cross(arm);
                let pull = v * (-0.5 * here.air.density_kg_m3 * v.norm() * canopy);
                air.force += pull;
                air.torque += arm.cross(pull);
            }
            air.torque.x -= jet_damping * s.spin.x;
            air.torque.z -= jet_damping * s.spin.z;
            // Gravity is a little stronger on the lower end, which slowly turns long bodies.
            let up = s.attitude.conj().rotate(s.position.unit());
            let k =
                self.environment.planet.gravity_gradient(s.position) * (inertia.axial - inertia.transverse);
            air.torque += up.cross(vec3(0.0, up.y, 0.0)) * k;
            if share == 0.0 {
                felt = air.force.norm() / inertia.mass;
                total = (s.attitude.rotate(air.force) * (1.0 / inertia.mass) + here.gravity).norm();
            }
            body::Load { force: air.force, torque: air.torque, gravity: here.gravity, inertia }
        });
        // The state follows the centre of gravity, which moves inside the rocket as it burns.
        let shift = next.attitude.rotate(vec3(0.0, m0.station - m1.station, 0.0));
        self.bodies[i].state = State { position: next.position + shift, ..next };
        self.feel(i, felt, total);
    }

    /// Drag area of the parachutes that are out. The newest is still filling.
    fn canopy(&self, i: usize, speed: f64) -> f64 {
        let b = &self.bodies[i];
        let Some(newest) = b.released.checked_sub(1) else { return 0.0 };
        let all = &self.rocket.parachutes;
        let open = |count: usize| {
            let add = |sum, p: &Parachute| if p.replaces { p.drag_area() } else { sum + p.drag_area() };
            all[..count].iter().fold(0.0, add)
        };
        let fill = aero::parachute_fill(all[newest].diameter, speed, self.time() - b.released_at);
        open(newest) + (open(newest + 1) - open(newest)) * fill
    }

    fn feel(&mut self, i: usize, felt: f64, total: f64) {
        if i == 0 && !self.bodies[0].past_apogee {
            let s = &mut self.summary;
            s.max_felt_acceleration_m_s2 = s.max_felt_acceleration_m_s2.max(felt);
            s.max_acceleration_m_s2 = s.max_acceleration_m_s2.max(total);
        }
    }

    /// Notice events and records at the end of a step.
    fn watch(&mut self, i: usize) {
        let b = self.bodies[i].clone();
        let here = self.environment.at(b.state.position);
        let over_ground = b.state.velocity - here.ground_velocity;
        let climb = over_ground.dot(here.compass.up);
        let height = here.altitude_m - self.environment.ground_m;

        let region = self.environment.atmosphere.region(here.altitude_m);
        if region != b.region {
            self.bodies[i].region = region;
            self.emit(i, EventKind::Region { region });
        }
        if i == 0 {
            let through_air = b.state.velocity - here.air_velocity;
            let v = through_air.norm();
            let time = self.time() + DT;
            let s = &mut self.summary;
            if height > s.apogee_m {
                (s.apogee_m, s.apogee_time_s) = (height, time);
            }
            if !b.past_apogee {
                s.max_speed_m_s = s.max_speed_m_s.max(over_ground.norm());
                s.max_mach = s.max_mach.max(here.air.mach(v));
                s.max_dynamic_pressure_pa = s.max_dynamic_pressure_pa.max(here.air.dynamic_pressure(v));
                // Below this pressure the angle means nothing: the air no longer steers the rocket.
                if b.phase == Phase::Flying && here.air.dynamic_pressure(v) > 500.0 {
                    let angle = angle_of_attack(&b.state, through_air);
                    s.max_angle_of_attack_deg = s.max_angle_of_attack_deg.max(angle);
                }
            }
        }
        if b.phase != Phase::Flying {
            return;
        }
        if !b.past_apogee && climb <= 0.0 {
            self.bodies[i].past_apogee = true;
            self.emit(i, EventKind::Apogee { height_m: height });
        }
        if i == 0 && self.bodies[0].past_apogee {
            let due = self.rocket.parachutes.get(b.released).is_some_and(|p| match p.deploy {
                Deploy::Apogee => true,
                Deploy::DescentBelowAgl { altitude_m } => height < altitude_m,
            });
            if due {
                self.release(i);
            }
        }
        if climb < 0.0 && height < self.rocket.length && self.lowest_point(&b) <= 0.0 {
            let speed_m_s = over_ground.norm();
            let still = self.environment.planet_attitude(self.time() + DT).conj();
            self.bodies[i].rest = (still.rotate(self.tail(&b)), still * b.state.attitude);
            self.bodies[i].phase = Phase::Down;
            if i == 0 {
                self.summary.touchdown_speed_m_s = Some(speed_m_s);
            }
            self.emit(i, EventKind::Touchdown { speed_m_s });
        }
    }

    /// The point where the tail of the complete rocket would be. Part models are placed from here.
    fn tail(&self, b: &Body) -> Vec3 {
        let m = self.rocket.mass(b.stages.clone(), &self.left);
        b.state.position + b.state.attitude.rotate(vec3(0.0, m.station - self.rocket.length, 0.0))
    }

    /// Height of the lower end of a body above the ground.
    fn lowest_point(&self, b: &Body) -> f64 {
        let m = self.rocket.mass(b.stages.clone(), &self.left);
        let ends = [self.rocket.stages[b.stages.start].front, self.rocket.stages[b.stages.end - 1].back];
        ends.map(|station| {
            let p = b.state.position + b.state.attitude.rotate(vec3(0.0, m.station - station, 0.0));
            self.environment.planet.locate(p).0 - self.environment.ground_m
        })
        .into_iter()
        .fold(f64::INFINITY, f64::min)
    }

    // ---- reading ----

    /// Copy out what the host needs, and hand over the events since the last call.
    pub fn sync_out(&mut self) -> Snapshot {
        Snapshot {
            time_s: self.time(),
            bodies: (0..self.bodies.len()).map(|i| self.view(i)).collect(),
            events: std::mem::take(&mut self.events),
            summary: self.summary,
        }
    }

    fn view(&self, i: usize) -> BodyView {
        let b = &self.bodies[i];
        let still = self.environment.planet_attitude(self.time()).conj();
        let (tail, attitude) = if b.phase == Phase::Down {
            b.rest
        } else {
            (still.rotate(self.tail(b)), still * b.state.attitude)
        };
        let c = &self.pad_compass;
        // Scene axes at the pad: x east, y up, z south, as the models use.
        let to_scene = Quat::from_axes(c.east, c.up, -c.north).conj();
        let from_pad = tail - self.foot;
        let m = self.rocket.mass(b.stages.clone(), &self.left);
        let telemetry = (b.phase != Phase::Down).then(|| self.telemetry(b, &m));
        BodyView {
            stages: [b.stages.start, b.stages.end],
            position_planet_m: tail,
            position_scene_m: to_scene.rotate(from_pad),
            attitude_scene: (to_scene * attitude).unit(),
            parachute: b.released.checked_sub(1),
            down: b.phase == Phase::Down,
            engine_on: b.ignition == Ignition::Burning,
            mass_kg: m.mass,
            propellant_kg: self.left[b.stages.end - 1],
            telemetry,
        }
    }

    fn telemetry(&self, b: &Body, m: &MassProperties) -> Telemetry {
        let here: Surroundings = self.environment.at(b.state.position);
        let through_air = b.state.velocity - here.air_velocity;
        let over_ground = b.state.velocity - here.ground_velocity;
        let v = through_air.norm();
        let still = self.environment.planet_attitude(self.time()).conj();
        let (latitude_deg, longitude_deg) =
            self.environment.planet.latitude_longitude(still.rotate(b.state.position));
        let mach = here.air.mach(v);
        let (_, cp) = aero::centre_of_pressure(&self.rocket, b.stages.clone(), mach);
        let burn = Burn { share: 1.0, running: b.ignition == Ignition::Burning };
        Telemetry {
            latitude_deg,
            longitude_deg,
            altitude_m: here.altitude_m,
            height_m: here.altitude_m - self.environment.ground_m,
            speed_m_s: over_ground.norm(),
            climb_m_s: over_ground.dot(here.compass.up),
            mach,
            dynamic_pressure_pa: here.air.dynamic_pressure(v),
            angle_of_attack_deg: angle_of_attack(&b.state, through_air),
            thrust_n: self.thrust(0, &burn, 0.0, here.air.pressure_pa),
            static_margin_cal: (cp - m.station) / (2.0 * self.rocket.radius),
            region: b.region,
            flow: here.air.flow_regime(2.0 * self.rocket.radius),
        }
    }
}

fn angle_of_attack(s: &State, through_air: Vec3) -> f64 {
    let v = s.attitude.conj().rotate(through_air);
    libm::atan2(libm::sqrt(v.x * v.x + v.z * v.z), v.y).to_degrees()
}

#[derive(Clone, Debug, Serialize)]
pub struct Snapshot {
    pub time_s: f64,
    pub bodies: Vec<BodyView>,
    pub events: Vec<Event>,
    pub summary: Summary,
}

#[derive(Clone, Debug, Serialize)]
pub struct BodyView {
    /// First stage and one past the last, counted from the nose.
    pub stages: [usize; 2],
    /// Tail of the complete rocket, planet-fixed. Place part models from here with `base_y_m`.
    pub position_planet_m: Vec3,
    /// The same point from the pad: x east, y up, z south.
    pub position_scene_m: Vec3,
    pub attitude_scene: Quat,
    /// Newest parachute released.
    pub parachute: Option<usize>,
    pub down: bool,
    pub engine_on: bool,
    pub mass_kg: f64,
    pub propellant_kg: f64,
    pub telemetry: Option<Telemetry>,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Telemetry {
    pub latitude_deg: f64,
    pub longitude_deg: f64,
    /// Above sea level.
    pub altitude_m: f64,
    /// Above the launch pad.
    pub height_m: f64,
    /// Relative to the ground.
    pub speed_m_s: f64,
    pub climb_m_s: f64,
    pub mach: f64,
    pub dynamic_pressure_pa: f64,
    pub angle_of_attack_deg: f64,
    pub thrust_n: f64,
    pub static_margin_cal: f64,
    pub region: Region,
    pub flow: FlowRegime,
}
