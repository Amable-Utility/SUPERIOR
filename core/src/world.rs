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
use crate::breakup::{JointLoad, Lines, Wreck};
use crate::drag;
use crate::earth::Compass;
use crate::environment::{Environment, Surroundings};
use crate::fold::{Blow, Mark, Sheet};
use crate::guidance::{Guide, Sight, swivel};
use crate::math::{Quat, Vec3, vec3};
use crate::moon::NearMoon;
use crate::path::Path;
use crate::propulsion::{Class, Kind};
use crate::rocket::{Deploy, MassProperties, Parachute, Rocket};
use core::f64::consts::PI;
use libm::{cos, sin};
use serde::{Deserialize, Serialize};
use std::ops::Range;

mod beside;
mod brake;
pub mod glide;
use beside::{Dropped, SideBurn};
mod orbit;
pub use orbit::Heading;
mod program;
pub use program::{Program, Start};
mod home;
mod touchdown;
mod warm;

/// Length of one step. Fixed, so a flight always repeats exactly.
pub const DT: f64 = 1.0 / 240.0;
/// Below this the air is thick enough to pull a rocket down within one turn, however fast it goes.
/// A dropped stage waits this long before it lights its engine again, s.
const CLEAR_S: f64 = 2.0;
const LOWEST_ORBIT_M: f64 = 100e3;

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
    /// Open parachutes when they are due. Without it, only a command opens them.
    pub parachutes: bool,
    /// Wait between burnout and staging.
    pub staging_delay_s: f64,
    /// Shut the middle engine of an odd cluster, or throttle back, when the push exceeds this many g.
    pub limit_g: Option<f64>,
    /// Parachutes come out this long after they are due.
    pub parachute_late_s: f64,
}

impl Default for Autopilot {
    fn default() -> Self {
        Self { staging: true, parachutes: true, staging_delay_s: 0.5, limit_g: None, parachute_late_s: 0.0 }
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
    /// Take over in orbit. The flight then goes on until it comes down.
    FlyOn,
    /// In orbit: turn the nose this way and keep it there.
    Point {
        to: Heading,
    },
    /// In orbit: light the engine until the speed has changed by this much.
    Boost {
        by_m_s: f64,
    },
    /// Come down and land on the engine.
    Land,
    /// Swing the landing legs out. They stay out.
    Legs,
    /// Open the air brakes this far, 0 to 1.
    Brakes {
        level: f64,
    },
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
    /// A set of side boosters is empty.
    SideBurnout {
        set: usize,
    },
    /// They dropped off and carry on as these new bodies, from the first to one before the last.
    SidesAway {
        set: usize,
        dropped: [usize; 2],
    },
    /// Shut down on purpose, because the flight was fast enough.
    EngineStop {
        speed_m_s: f64,
    },
    /// The dropped stages carry on as this new body.
    Separation {
        dropped: usize,
    },
    /// The middle engine was stopped to spare the crew.
    EngineOut {
        left: u32,
    },
    EscapeTowerAway,
    /// Engines stopped in orbit. Heights above sea level of the lowest and highest points.
    Orbit {
        low_m: f64,
        high_m: f64,
        inclination_deg: f64,
    },
    /// A measured burn in orbit is over.
    BoostEnd,
    /// Out of orbit and into the air.
    Entry,
    LegsOut,
    /// This rocket cannot come down on its engine here and now.
    NoLanding,
    /// It touched the Moon, this fast.
    /// It ran into the Sun or another planet.
    HitBody {
        name: &'static str,
        speed_m_s: f64,
    },
    MoonLanding {
        speed_m_s: f64,
    },
    /// The air is fast enough to make fins of this stage shake themselves apart.
    Flutter {
        stage: usize,
        speed_m_s: f64,
    },
    /// The skin of a part is hotter than its material stands.
    TooHot {
        stage: usize,
        index: usize,
        surface: bool,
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
        /// Into water.
        water: bool,
    },
    /// One of the player's own rules acted.
    Rule {
        index: usize,
    },
    /// A joint gave way on the ground.
    Broke {
        joint: usize,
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
    /// Hardest deceleration on the way down.
    pub max_entry_g: f64,
    pub touchdown_speed_m_s: Option<f64>,
    /// Highest airspeed as a share of the speed at which a fin begins to flutter.
    pub max_flutter: f64,
    /// The skin that came closest to what it stands.
    pub skin: Option<crate::heat::Hottest>,
    /// How much of the heat shield has charred away, of how much, m.
    pub shield_m: Option<[f64; 2]>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// Held to the rail: distance moved along it, and speed.
    Rail {
        travel: f64,
        speed: f64,
    },
    Flying,
    /// On the ground, but still sliding, falling over or breaking up.
    Crashing,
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
    /// Engines of the cluster still running.
    engines: u32,
    /// How many parachutes have been released, and when the last was.
    released: usize,
    released_at: f64,
    past_apogee: bool,
    /// Since when the next parachute has been due.
    due_at: Option<f64>,
    region: Region,
    /// Sideways share of thrust, body x and z.
    swivel: [f64; 2],
    landing: Option<Box<Landing>>,
    /// A side booster by itself.
    dropped: Option<Dropped>,
    /// Coming down on Earth on the engine, and when a dropped stage begins with that.
    home: bool,
    back_at: Option<f64>,
    glide: glide::Glide,
}

/// A body since it touched the ground, in a flat world around that place.
#[derive(Clone, Debug)]
struct Landing {
    wreck: Wreck,
    /// Section and fin number of every piece.
    from: Vec<(usize, usize)>,
    /// The place on the ground, planet-fixed, and its axes: x east, y up, z south.
    origin: Vec3,
    axes: Quat,
    seen: usize,
    folds: Vec<Folds>,
    /// What the crew felt over the last step, m/s².
    felt: f64,
}

/// Folds in the wall of one piece.
#[derive(Clone, Debug, Default)]
struct Folds {
    marks: Vec<Mark>,
    /// Work that had crumpled it when they were worked out, and at the last step.
    known_j: f64,
    last_j: f64,
}

/// Cloth in the air: drag area, lift area and which way a wing banks.
struct Sail {
    drag: f64,
    lift: f64,
    bank: f64,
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
    /// False stops everything where it touches the ground, without working out what breaks.
    pub crashes: bool,
    rocket: Rocket,
    pad: LaunchPad,
    /// Rail foot, planet-fixed.
    foot: Vec3,
    pad_compass: Compass,
    rail: Vec3,
    rail_attitude: Quat,
    /// Propellant left in each stage, then in one booster of every set, kg.
    left: Vec<f64>,
    beside: Vec<SideBurn>,
    bodies: Vec<Body>,
    commands: Vec<Command>,
    events: Vec<Event>,
    summary: Summary,
    /// Of every section, once it has flown.
    warm: Vec<crate::heat::Warm>,
    guide: Option<Guide>,
    in_orbit: bool,
    flying_on: bool,
    heading: Option<Heading>,
    /// Speed still to gain in a measured burn.
    boost_left: Option<f64>,
    orders: program::Orders,
    /// A landing on the Moon that is under way.
    descent: Option<touchdown::Descent>,
    /// Dropped stages come down on their engines.
    returns: bool,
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
            engines: rocket.stages[rocket.stages.len() - 1].engine.count,
            released: 0,
            released_at: 0.0,
            past_apogee: false,
            due_at: None,
            region: environment.atmosphere.region(environment.ground_m),
            swivel: [0.0, 0.0],
            landing: None,
            dropped: None,
            home: false,
            back_at: None,
            glide: Default::default(),
        };
        let mut world = Self {
            left: rocket.full_tanks(),
            beside: vec![SideBurn::default(); rocket.sides.len()],
            rocket,
            environment,
            autopilot: Autopilot::default(),
            crashes: true,
            pad,
            foot,
            pad_compass: c,
            rail,
            rail_attitude,
            bodies: vec![body],
            commands: vec![],
            events: vec![],
            summary: Summary::default(),
            warm: vec![],
            guide: None,
            in_orbit: false,
            flying_on: false,
            heading: None,
            boost_left: None,
            orders: program::Orders::default(),
            descent: None,
            returns: false,
            tick: 0,
        };
        world.bodies[0].state = world.on_rail(0.0, 0.0, 0.0);
        world
    }

    /// Fly this path. Only engines that can swivel can follow it.
    pub fn follow(&mut self, path: &Path) -> Result<(), String> {
        if self.flying_on {
            return Err("a rocket that starts in orbit has no path to follow".into());
        }
        let first = &self.rocket.stages[self.rocket.stages.len() - 1].engine;
        if first.gimbal_deg <= 0.0 {
            return Err(
                "this rocket cannot steer: its first engine is fixed, so only the launch rail aims it".into(),
            );
        }
        let c = self.pad_compass;
        self.guide = Some(Guide::new(path.curve()?, self.foot, c.east, c.north));
        Ok(())
    }

    /// Distance along the drawn path's ground line, height, and distance off to the side.
    pub fn place_on_path(&self) -> Option<[f64; 3]> {
        let still = self.environment.planet_attitude(self.time()).conj();
        let p = self.bodies[0].state.position;
        let height = self.environment.planet.locate(p).0 - self.environment.ground_m;
        self.guide.as_ref().map(|g| g.place(still.rotate(p), height))
    }

    /// Hand over the events since the last time.
    pub fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.events)
    }

    /// Where the tail of a body is from the pad: metres east and north.
    pub fn from_pad(&self, body: usize) -> [f64; 2] {
        let b = &self.bodies[body];
        let tail = if b.phase == Phase::Down {
            b.rest.0
        } else {
            self.environment.planet_attitude(self.time()).conj().rotate(self.tail(b))
        };
        let d = tail - self.foot;
        [d.dot(self.pad_compass.east), d.dot(self.pad_compass.north)]
    }

    pub fn rocket(&self) -> &Rocket {
        &self.rocket
    }

    pub fn in_orbit(&self) -> bool {
        self.in_orbit
    }

    pub fn time(&self) -> f64 {
        self.tick as f64 * DT
    }

    pub fn summary(&self) -> &Summary {
        &self.summary
    }

    /// Everything has come to rest.
    pub fn finished(&self) -> bool {
        self.orders.ended
            || self.in_orbit && !self.flying_on
            || self.bodies.iter().all(|b| b.phase == Phase::Down)
    }

    /// Queue commands. They take effect at the start of the next step, never during one.
    pub fn sync_in(&mut self, commands: &[Command]) {
        self.commands.extend_from_slice(commands);
    }

    /// Advance everything by `DT`.
    pub fn step(&mut self) {
        self.environment.clock_s = self.time();
        for c in std::mem::take(&mut self.commands) {
            self.obey(c);
        }
        self.follow_rules();
        self.roll();
        self.brake();
        if self.flying_on {
            self.descend();
            self.hold();
            self.notice_return();
        }
        if self.autopilot.staging && self.bodies[0].phase == Phase::Flying {
            for set in self.spent_sides(self.autopilot.staging_delay_s) {
                self.drop_side(0, set);
            }
        }
        if let (true, Some(t)) = (self.autopilot.staging && !self.flying_on, self.bodies[0].burnout_at)
            && self.bodies[0].stages.len() > 1
            && !self.sides_lit()
            && self.time() - t >= self.autopilot.staging_delay_s
        {
            self.separate();
        }
        self.bring_back();
        for i in 0..self.bodies.len() {
            self.advance(i);
        }
        self.warm_up();
        self.tick += 1;
    }

    // ---- commands ----

    fn obey(&mut self, c: Command) {
        let b = &self.bodies[0];
        let engine = &self.rocket.stages[b.stages.end - 1].engine;
        let solid = matches!(engine.kind, Kind::Solid { .. });
        match c {
            Command::Ignite => self.ignite(0),
            Command::Throttle { level } => {
                let [low, high] = engine.throttle;
                // NaN fails the comparison and is ignored.
                if level >= 0.0 {
                    self.bodies[0].throttle = level.clamp(low, high);
                }
            }
            Command::Shutdown if b.ignition == Ignition::Burning && !solid => {
                let speed_m_s = b.state.velocity.norm();
                self.bodies[0].ignition = Ignition::Stopped;
                self.emit(0, EventKind::EngineStop { speed_m_s });
            }
            Command::Shutdown => {}
            Command::Stage if b.phase == Phase::Flying && !self.spent_sides(0.0).is_empty() => {
                self.spent_sides(0.0).into_iter().for_each(|set| self.drop_side(0, set));
            }
            Command::Stage if b.stages.len() > 1 && b.phase == Phase::Flying && !self.sides_lit() => {
                self.separate();
            }
            Command::Stage => {}
            Command::DeployParachute if b.phase == Phase::Flying => self.release(0),
            Command::DeployParachute => {}
            Command::FlyOn => self.fly_on(),
            Command::Point { to } if self.flying_on => {
                self.heading = Some(to);
                self.descent = None;
            }
            Command::Point { .. } => {}
            Command::Boost { by_m_s } => {
                self.descent = None;
                self.boost(by_m_s);
            }
            Command::Land => self.begin_landing(),
            Command::Legs => self.legs_out(0),
            Command::Brakes { level } => {
                self.orders.top_at_m = None;
                self.orders.brakes = level.clamp(0.0, 1.0);
            }
        }
    }

    fn ignite(&mut self, i: usize) {
        let time_s = self.time();
        let stage = self.bodies[i].stages.end - 1;
        let whole = self.bodies[i].dropped.is_none();
        if matches!(self.ship(&self.bodies[i]).stages[stage].engine.kind, Kind::None) {
            return;
        }
        let b = &mut self.bodies[i];
        match b.ignition {
            Ignition::Ready => {}
            Ignition::Stopped if b.restarts > 0 => {
                b.restarts -= 1;
                // It has to come up again. Only engines fed from tanks can be lit twice.
                b.burn_time = 0.0;
            }
            _ => return,
        }
        if !matches!(b.phase, Phase::Down | Phase::Crashing) {
            let first = whole && b.ignition == Ignition::Ready && b.stages.end == self.rocket.stages.len();
            b.ignition = Ignition::Burning;
            let stage = b.stages.end - 1;
            self.events.push(Event { time_s, body: i, kind: EventKind::Ignition { stage } });
            if first {
                self.light_sides();
            }
        }
    }

    /// Drop the lowest stage of the main body and light the next.
    fn separate(&mut self) {
        self.spent_sides(0.0).into_iter().for_each(|set| self.drop_side(0, set));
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
        upper.engines = engine.count;
        lower.ignition = Ignition::Spent;
        if self.returns && self.left[split] > self.unusable(0, split) {
            lower.ignition = Ignition::Stopped;
            lower.back_at = Some(self.time() + CLEAR_S);
        }
        lower.released = 0;
        self.bodies[0] = upper;
        self.bodies.push(lower);
        let dropped = self.bodies.len() - 1;
        self.emit(0, EventKind::Separation { dropped });
        if !self.bodies[0].past_apogee && !self.flying_on {
            self.ignite(0);
        }
    }

    fn release(&mut self, i: usize) {
        let time = self.time();
        let count = self.ship(&self.bodies[i]).parachutes.len();
        let b = &mut self.bodies[i];
        if b.stages.start == 0 && b.released < count {
            b.released += 1;
            b.released_at = time;
            let index = b.released - 1;
            self.emit(i, EventKind::Parachute { index });
        }
    }

    fn emit(&mut self, body: usize, kind: EventKind) {
        if body == 0 {
            self.remember(&kind);
        }
        self.events.push(Event { time_s: self.time(), body, kind });
    }

    // ---- motion ----

    fn advance(&mut self, i: usize) {
        match self.bodies[i].phase {
            Phase::Down => return,
            Phase::Crashing => return self.crash(i),
            _ => {}
        }
        if i == 0 {
            self.steer();
        } else if self.bodies[i].home && self.bodies[i].ignition == Ignition::Burning {
            let here = self.environment.at(self.bodies[i].state.position);
            let b = &self.bodies[i];
            let m = self.ship(b).mass(b.stages.clone(), self.tanks(b));
            self.steer_home(i, &here, &m);
        }
        self.steer_glide(i);
        let stage = self.bodies[i].stages.end - 1;
        let burn = self.plan_burn(i);
        let before = self.tanks(&self.bodies[i])[stage];
        match self.bodies[i].phase {
            Phase::Rail { travel, speed } => self.slide(i, travel, speed, &burn),
            _ => self.fly(i, &burn),
        }
        if i == 0 {
            self.burn_sides();
        }
        if burn.running {
            let left = self.left_at(i, before, &burn, 1.0);
            match &mut self.bodies[i].dropped {
                Some(d) => d.left[stage] = left,
                None => self.left[stage] = left,
            }
            self.bodies[i].burn_time += DT;
            self.note_burnout(i, stage);
        }
        if i == 0 {
            self.note_stuck();
        }
        self.watch(i);
    }

    /// Point the engine, spare the crew, drop the escape tower and stop in orbit.
    fn steer(&mut self) {
        let b = &self.bodies[0];
        let stages = b.stages.clone();
        if b.phase != Phase::Flying {
            return;
        }
        let here = self.environment.at(b.state.position);
        let wind = b.state.velocity - here.air_velocity;
        let q = here.air.dynamic_pressure(wind.norm());
        let first_spent = stages.end < self.rocket.stages.len() || b.ignition == Ignition::Spent;
        if self.rocket.escape_tower.is_some() && first_spent && q < 100.0 {
            self.drop_tower();
        }
        self.bodies[0].swivel = [0.0, 0.0];
        let b = &self.bodies[0];
        if b.ignition != Ignition::Burning {
            return;
        }
        let m = self.rocket.mass(stages.clone(), &self.left);
        let burn = Burn { share: 1.0, running: true };
        let now = self.thrust(0, &burn, 0.0, here.air.pressure_pa);
        self.hold_the_speed(&here, now, m.mass);
        let (b, e) = (&self.bodies[0], &self.rocket.stages[stages.end - 1].engine);
        let own = self.thrust(0, &burn, 0.0, here.air.pressure_pa);
        let beside = self.side_thrust(0.0, here.air.pressure_pa);
        let thrust = own + beside;
        if let Some(limit) = self.autopilot.limit_g.map(|g| g * 9.80665)
            && thrust / m.mass > limit
        {
            if e.count > 1 && e.count % 2 == 1 && b.engines == e.count {
                self.bodies[0].engines -= 1;
                let left = self.bodies[0].engines;
                self.emit(0, EventKind::EngineOut { left });
                return;
            } else if e.throttle[0] < 1.0 {
                let level = b.throttle * (limit * m.mass - beside) / own;
                self.bodies[0].throttle = level.clamp(e.throttle[0], e.throttle[1]);
            }
        }
        if self.bodies[0].home {
            return self.steer_home(0, &here, &m);
        }
        let b = &self.bodies[0];
        let Some(mut guide) = self.guide.take() else { return };
        if guide.in_orbit(b.state.position, b.state.velocity, here.gravity.norm())
            && !matches!(e.kind, Kind::Solid { .. })
            && let (low_m, high_m, inclination_deg) = self.orbit(&self.bodies[0].state)
            && low_m > LOWEST_ORBIT_M
        {
            self.bodies[0].ignition = Ignition::Stopped;
            self.in_orbit = true;
            self.emit(0, EventKind::Orbit { low_m, high_m, inclination_deg });
            self.guide = Some(guide);
            return;
        }
        let speed_m_s = (b.state.velocity - here.ground_velocity).norm();
        if guide.stop_speed().is_some_and(|s| speed_m_s >= s) && !matches!(e.kind, Kind::Solid { .. }) {
            let time = self.time();
            self.bodies[0].ignition = Ignition::Spent;
            self.bodies[0].burnout_at = Some(time);
            self.emit(0, EventKind::EngineStop { speed_m_s });
            self.guide = Some(guide);
            return;
        }
        let (slope, _) = aero::centre_of_pressure(&self.rocket, stages.clone(), here.air.mach(wind.norm()));
        let aim = guide.aim(&Sight {
            here: &here,
            ground_m: self.environment.ground_m,
            position: b.state.position,
            velocity: b.state.velocity,
            spin_of_planet: self.environment.spin(),
            turn: self.environment.planet_attitude(self.time()),
            push: thrust / m.mass,
            lift: q * self.rocket.area * slope / m.mass,
        });
        self.guide = Some(guide);
        let arm = self.rocket.stages[stages.end - 1].back - m.station;
        let aim_body = b.state.attitude.conj().rotate(aim);
        self.bodies[0].swivel = swivel(aim_body, b.state.spin, e.gimbal_deg, own * arm, m.transverse);
    }

    /// A steered flight may dip on its way to orbit. It is only coming down once nothing is left to
    /// burn, and in orbit it never does.
    fn still_pushing(&self) -> bool {
        let b = &self.bodies[0];
        let more = self.rocket.stages[..b.stages.end - 1].iter().any(|s| s.engine.class() != Class::None);
        let engine = self.rocket.stages[b.stages.end - 1].engine.class() != Class::None;
        let lit = engine
            && (matches!(b.ignition, Ignition::Ready | Ignition::Burning)
                || b.ignition == Ignition::Stopped && b.restarts > 0 && self.may_light_again());
        self.in_orbit || self.sides_lit() || self.guide.is_some() && (lit || more && self.autopilot.staging)
    }

    fn drop_tower(&mut self) {
        let stages = self.bodies[0].stages.clone();
        let before = self.rocket.mass(stages.clone(), &self.left).station;
        self.rocket.escape_tower = None;
        let after = self.rocket.mass(stages, &self.left).station;
        let s = &mut self.bodies[0].state;
        let arm = vec3(0.0, before - after, 0.0);
        s.position += s.attitude.rotate(arm);
        s.velocity += s.attitude.rotate(s.spin.cross(arm));
        self.emit(0, EventKind::EscapeTowerAway);
    }

    /// Lowest and highest heights of the present orbit, and its tilt to the equator.
    fn orbit(&self, s: &State) -> (f64, f64, f64) {
        let r = s.position.norm();
        let mu = self.environment.planet.gravity(s.position).norm() * r * r;
        let h = s.position.cross(s.velocity);
        let a = 1.0 / (2.0 / r - s.velocity.dot(s.velocity) / mu);
        let e = libm::sqrt((1.0 - h.dot(h) / (mu * a)).max(0.0));
        let sea = r - self.environment.planet.locate(s.position).0;
        (a * (1.0 - e) - sea, a * (1.0 + e) - sea, libm::acos(h.z / h.norm()).to_degrees())
    }

    fn plan_burn(&self, i: usize) -> Burn {
        let b = &self.bodies[i];
        let stage = b.stages.end - 1;
        let e = &self.ship(&self.bodies[i]).stages[stage].engine;
        if b.ignition != Ignition::Burning {
            return Burn { share: 0.0, running: false };
        }
        let need = e.flow_at(b.burn_time + DT / 2.0, b.throttle) * f64::from(b.engines) * DT;
        let usable = self.tanks(b)[stage] - self.unusable(i, stage);
        let share = if need > 0.0 { (usable / need).clamp(0.0, 1.0) } else { 1.0 };
        Burn { share, running: true }
    }

    fn unusable(&self, i: usize, stage: usize) -> f64 {
        let s = &self.ship(&self.bodies[i]).stages[stage];
        s.propellant() * s.engine.residual
    }

    /// Propellant left in the burning stage part way through a step.
    fn left_at(&self, i: usize, before: f64, burn: &Burn, share_of_step: f64) -> f64 {
        let b = &self.bodies[i];
        let s = &self.ship(&self.bodies[i]).stages[b.stages.end - 1];
        if !burn.running {
            before
        } else if let Kind::Solid { .. } = s.engine.kind {
            s.propellant() * (1.0 - s.engine.burnt_share(b.burn_time + share_of_step * DT))
        } else {
            let flow = s.engine.flow_at(b.burn_time + DT / 2.0, b.throttle);
            before - flow * f64::from(b.engines) * DT * burn.share * share_of_step
        }
    }

    fn note_burnout(&mut self, i: usize, stage: usize) {
        let b = &self.bodies[i];
        let e = &self.ship(&self.bodies[i]).stages[stage].engine;
        let empty = match e.kind {
            Kind::Solid { .. } => b.burn_time >= e.burn_time(),
            _ => self.tanks(b)[stage] <= self.unusable(i, stage) + 1e-9,
        };
        if empty {
            let time = self.time() + DT;
            self.bodies[i].home = false;
            self.bodies[i].ignition = Ignition::Spent;
            self.bodies[i].burnout_at = Some(time);
            self.emit(i, EventKind::Burnout { stage });
        }
    }

    /// Everything has burned out and the rocket never moved.
    fn note_stuck(&mut self) {
        let b = &self.bodies[0];
        let still = matches!(b.phase, Phase::Rail { travel: 0.0, .. });
        if still && b.ignition == Ignition::Spent && !self.sides_lit() {
            self.bodies[0].phase = Phase::Down;
            self.emit(0, EventKind::NoLiftoff);
        }
    }

    fn mass_at(&self, i: usize, burn: &Burn, share_of_step: f64) -> MassProperties {
        let stages = self.bodies[i].stages.clone();
        let stage = stages.end - 1;
        let b = &self.bodies[i];
        let beside = i == 0 && self.sides_lit();
        if !burn.running && !beside {
            return self.ship(b).mass(stages, self.tanks(b));
        }
        let mut left = self.tanks(b).to_vec();
        left[stage] = self.left_at(i, left[stage], burn, share_of_step);
        if beside {
            self.sides_left_at(&mut left, share_of_step);
        }
        self.ship(b).mass(stages, &left)
    }

    fn thrust(&self, i: usize, burn: &Burn, share_of_step: f64, ambient_pa: f64) -> f64 {
        let b = &self.bodies[i];
        if !burn.running {
            return 0.0;
        }
        let e = &self.ship(&self.bodies[i]).stages[b.stages.end - 1].engine;
        e.thrust(b.burn_time + share_of_step * DT, b.throttle, ambient_pa) * f64::from(b.engines) * burn.share
    }

    /// Push along the body from suction that the jets of running engines take away, N.
    fn jets(&self, i: usize, running: bool, air: &crate::atmosphere::Air, through_air: Vec3) -> f64 {
        if through_air.y <= 0.0 || air.density_kg_m3 == 0.0 {
            return 0.0;
        }
        let b = &self.bodies[i];
        let speed = through_air.norm();
        let mach = air.mach(speed);
        let mut area = 0.0;
        if running {
            area += drag::filled(self.ship(b), &b.stages, f64::from(b.engines), mach);
        }
        if i == 0 {
            let lit = self.beside.iter().zip(&self.rocket.sides).filter(|(b, _)| b.lit);
            area += lit.map(|(_, s)| s.filled(mach)).sum::<f64>();
        }
        0.5 * air.density_kg_m3 * speed * through_air.y * area
    }

    /// On the rail: how fast it speeds up along it, and what the crew feels, m/s². The rail and its foot take the rest of
    /// the weight, so what is felt is that motion less the pull of the ground.
    fn held(&self, i: usize, burn: &Burn, travel: f64, speed: f64, share: f64) -> (f64, f64) {
        let s = self.on_rail(travel, speed, self.time() + share * DT);
        let here = self.environment.at(s.position);
        let m = self.mass_at(i, burn, share);
        let wind = s.attitude.conj().rotate(s.velocity - here.air_velocity);
        let stages = self.bodies[i].stages.clone();
        let drag = aero::air_load(&self.rocket, stages, m.station, &here.air, wind, Vec3::ZERO).force.y
            + self.jets(i, burn.running, &here.air, wind);
        let along = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
        let w = self.environment.spin();
        let weight = here.gravity - w.cross(w.cross(s.position));
        let push =
            self.thrust(i, burn, share, here.air.pressure_pa) + self.side_thrust(share, here.air.pressure_pa);
        let a = (push + drag) / m.mass + weight.dot(along);
        // The foot of the rail holds the rocket up.
        let a = if travel <= 0.0 { a.max(0.0) } else { a };
        (a, (along * a - weight).norm())
    }

    fn slide(&mut self, i: usize, travel: f64, speed: f64, burn: &Burn) {
        let start = self.time();
        let pull = |travel, speed, share| self.held(i, burn, travel, speed, share).0;
        let (a1, felt) = self.held(i, burn, travel, speed, 0.0);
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
        self.feel(i, felt, a1);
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
        let rocket = self.ship(b);
        let stages = b.stages.clone();
        let (m0, m1) = (self.mass_at(i, burn, 0.0), self.mass_at(i, burn, 1.0));
        let here = self.environment.at(b.state.position);
        let speed = (b.state.velocity - here.air_velocity).norm();

        // Gas leaving the nozzle carries spin away. It outweighs the inertia lost with it.
        let flow = (m0.mass - m1.mass) / DT;
        let nozzle = rocket.stages[stages.end - 1].back - m0.station;
        let jet_damping = (flow * nozzle * nozzle + (m1.transverse - m0.transverse) / DT).max(0.0);

        let mut settling = aero::settling_rate(rocket, stages.clone(), &m0, &here.air, speed);
        let sail = self.sail(i, speed);
        let line = m0.station - rocket.parachute_station;
        settling += here.air.density_kg_m3
            * speed
            * sail.drag.hypot(sail.lift)
            * (1.0 / m0.mass + line * line / m0.transverse);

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
            let mut air = self.pushes(i, burn, share, s, cg, &here, &sail);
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

    /// Engines, air and parachutes on a flying body, in its own axes: every push but gravity, so all that the crew feels.
    #[allow(clippy::too_many_arguments)]
    fn pushes(
        &self,
        i: usize,
        burn: &Burn,
        share: f64,
        s: &State,
        cg: f64,
        here: &Surroundings,
        sail: &Sail,
    ) -> aero::AirLoad {
        let b = &self.bodies[i];
        let rocket = self.ship(b);
        let (swivel, lean) = (b.swivel, rocket.engine_lean);
        let through_air = s.attitude.conj().rotate(s.velocity - here.air_velocity);
        let mut air = aero::air_load(rocket, b.stages.clone(), cg, &here.air, through_air, s.spin);
        let thrust = self.thrust(i, burn, share, here.air.pressure_pa);
        let [x, z] = [swivel[0] + lean[0], swivel[1] + lean[1]];
        let push = vec3(x, libm::sqrt(1.0 - x * x - z * z), z) * thrust;
        air.force += push;
        air.force.y += self.jets(i, burn.running, &here.air, through_air);
        if i == 0 {
            // The sets stand evenly around, so their push goes straight along the axis.
            air.force.y += self.side_thrust(share, here.air.pressure_pa);
        }
        air.torque += vec3(0.0, cg - rocket.stages[b.stages.end - 1].back, 0.0).cross(push);
        if sail.drag > 0.0 {
            let arm = vec3(0.0, cg - rocket.parachute_station, 0.0);
            let v = through_air + s.spin.cross(arm);
            let mut pull = v * (-0.5 * here.air.density_kg_m3 * v.norm() * sail.drag);
            if sail.lift > 0.0 && v.norm() > 0.1 {
                let up = s.attitude.conj().rotate(here.compass.up);
                pull += glide::lifts(v, up, sail.bank) * (0.5 * here.air.density_kg_m3 * v.dot(v) * sail.lift);
            }
            air.force += pull;
            air.torque += arm.cross(pull);
        }
        air
    }

    /// The parachutes and the wing that are out, at this speed through the air.
    fn sail(&self, i: usize, speed: f64) -> Sail {
        let [lift, more] = self.lift(i, speed);
        Sail { drag: self.canopy(i, speed) + more, lift, bank: self.bodies[i].glide.bank }
    }

    /// What the crew feels, m/s²: every push but gravity, over the mass. A scale under them would read this.
    /// At rest that is what holds them up: about one g on the Earth.
    fn felt(&self, i: usize, m: &MassProperties, here: &Surroundings) -> f64 {
        let b = &self.bodies[i];
        let burn = Burn { share: 1.0, running: b.ignition == Ignition::Burning };
        match b.phase {
            Phase::Rail { travel, speed } => self.held(i, &burn, travel, speed, 0.0).1,
            Phase::Flying => {
                let sail = self.sail(i, (b.state.velocity - here.air_velocity).norm());
                self.pushes(i, &burn, 0.0, &b.state, m.station, here, &sail).force.norm() / m.mass
            }
            Phase::Crashing | Phase::Down => b.landing.as_ref().map_or(0.0, |l| l.felt),
        }
    }

    /// Drag area of the parachutes that are out. The newest is still filling.
    fn canopy(&self, i: usize, speed: f64) -> f64 {
        let b = &self.bodies[i];
        let Some(newest) = b.released.checked_sub(1) else { return 0.0 };
        let all = &self.ship(b).parachutes;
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
        } else if i == 0 {
            self.summary.max_entry_g = self.summary.max_entry_g.max(felt / 9.80665);
        }
    }

    /// The Moon is taken as a smooth ball, and what touches it stays there.
    fn on_moon(&mut self, i: usize) -> bool {
        let b = &self.bodies[i];
        let Some(moon) = self.environment.moon.as_ref().filter(|_| b.phase == Phase::Flying) else {
            return false;
        };
        let time = self.time() + DT;
        let m = moon.seen(b.state.position, b.state.velocity, time);
        let near = m.height_m < self.ship(b).length + 20.0 && self.gap(i, time).is_some_and(|g| g <= 0.0);
        if !near {
            return false;
        }
        let still = self.environment.planet_attitude(time).conj();
        let rest = (still.rotate(self.tail(b)), still * b.state.attitude);
        let b = &mut self.bodies[i];
        (b.rest, b.phase, b.ignition) = (rest, Phase::Down, Ignition::Spent);
        self.emit(i, EventKind::MoonLanding { speed_m_s: m.speed_m_s });
        true
    }

    /// Other planets and the Sun are solid balls without air. What touches them is gone.
    fn on_planet(&mut self, i: usize) -> bool {
        let (b, time) = (&self.bodies[i], self.time() + DT);
        let far = self.environment.moon.as_ref().filter(|_| b.phase == Phase::Flying);
        let Some((name, speed_m_s)) = far.and_then(|m| m.struck(b.state.position, b.state.velocity, time)) else {
            return false;
        };
        let still = self.environment.planet_attitude(time).conj();
        let rest = (still.rotate(self.tail(b)), still * b.state.attitude);
        let b = &mut self.bodies[i];
        (b.rest, b.phase, b.ignition) = (rest, Phase::Down, Ignition::Spent);
        self.emit(i, EventKind::HitBody { name, speed_m_s });
        true
    }

    /// Notice events and records at the end of a step.
    fn watch(&mut self, i: usize) {
        if self.on_moon(i) || self.on_planet(i) {
            return;
        }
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
            if !b.past_apogee && !self.flying_on {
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
        if i == 0 {
            let v = (b.state.velocity - here.air_velocity).norm();
            let last = self.rocket.stages.len() - 1;
            for stage in b.stages.clone() {
                let beside = self.rocket.sides_on(&b.stages).filter(|_| stage == last);
                let onset = self.rocket.stages[stage]
                    .fins
                    .iter()
                    .chain(beside.flat_map(|(_, s)| &s.rocket.stages[0].fins))
                    .filter_map(|f| f.flutter_speed(&here.air))
                    .fold(f64::INFINITY, f64::min);
                let first = self.summary.max_flutter < 1.0;
                self.summary.max_flutter = self.summary.max_flutter.max(v / onset);
                if first && v >= onset {
                    self.emit(i, EventKind::Flutter { stage, speed_m_s: v });
                }
            }
        }
        if !b.past_apogee && climb <= 0.0 && !(i == 0 && self.still_pushing()) {
            self.bodies[i].past_apogee = true;
            self.emit(i, EventKind::Apogee { height_m: height });
        }
        if (i == 0 || b.dropped.is_some())
            && self.autopilot.parachutes
            && self.bodies[i].past_apogee
            && !self.bodies[i].home
        {
            let due = self.ship(&b).parachutes.get(b.released).is_some_and(|p| match p.deploy {
                // From orbit there is no top of the flight. It waits until the fall is slower than sound.
                Deploy::Apogee => {
                    !self.flying_on || here.air.mach((b.state.velocity - here.air_velocity).norm()) < 1.0
                }
                Deploy::DescentBelowAgl { altitude_m } => height < altitude_m,
            });
            if due {
                let time = self.time();
                let since = *self.bodies[i].due_at.get_or_insert(time);
                if time - since >= self.autopilot.parachute_late_s {
                    self.bodies[i].due_at = None;
                    self.release(i);
                }
            }
        }
        let hills = self.environment.land.map_or(0.0, |l| l.highest());
        if height > self.ship(&b).length + hills {
            return;
        }
        let still = self.environment.planet_attitude(self.time() + DT).conj();
        let rise = self.environment.rise(still.rotate(b.state.position));
        // On the way up only a mountain can be in the way.
        if climb >= 0.0 && rise < 5.0 {
            return;
        }
        if height - rise < self.ship(&b).length && self.lowest_point(&b) - rise <= 0.0 {
            let speed_m_s = over_ground.norm();
            // Boosters that are still fixed to it part from it here: every one meets the ground by itself.
            if self.crashes && b.dropped.is_none() {
                let on: Vec<usize> = self.rocket.sides_on(&b.stages).map(|(k, _)| k).collect();
                on.into_iter().for_each(|set| self.drop_side(i, set));
            }
            let b = self.bodies[i].clone();
            self.bodies[i].rest = (still.rotate(self.tail(&b)), still * b.state.attitude);
            if self.crashes && !self.ship(&b).sections.is_empty() {
                self.land(i, still);
            } else {
                self.bodies[i].phase = Phase::Down;
            }
            if i == 0 {
                self.summary.touchdown_speed_m_s = Some(speed_m_s);
            }
            let water = self.environment.over_sea(self.bodies[i].rest.0);
            self.emit(i, EventKind::Touchdown { speed_m_s, water });
        }
    }

    /// From here on the ground pushes on every part, and the joints have to stand it.
    fn land(&mut self, i: usize, still: Quat) {
        let b = &self.bodies[i];
        let rocket = self.ship(b);
        let (position, turned) = b.rest;
        let (height, c) = self.environment.planet.locate(position);
        let axes = Quat::from_axes(c.east, c.up, -c.north);
        // Hills are gentle: level ground at the height of the place it hits.
        let ground = self.environment.ground_m + self.environment.rise(position);
        let origin = position - c.up * (height - ground);
        let to_flat = axes.conj();
        let m = rocket.mass(b.stages.clone(), self.tanks(b));
        // The planet's own turning is not part of the crash.
        let spin = b.state.spin - b.state.attitude.conj().rotate(self.environment.spin());
        let tail = vec3(0.0, m.station - rocket.length, 0.0);
        let here = self.environment.at(b.state.position);
        let velocity =
            still.rotate(b.state.velocity - here.ground_velocity) + turned.rotate(spin.cross(tail));
        let r = rocket.rig(b.stages.clone(), self.tanks(b));
        let mut wreck = Wreck::new(
            r.rig,
            to_flat.rotate(position - origin),
            to_flat.rotate(velocity),
            to_flat * turned,
            spin,
        );
        wreck.clear_ground();
        if self.environment.over_sea(position) {
            wreck.over_water();
        }
        let felt = self.felt(i, &m, &here);
        let canopy = self.canopy(i, velocity.norm());
        let holds = |&(s, _): &(usize, usize)| {
            let c = &rocket.sections[s];
            let at = rocket.parachute_station;
            !c.surface && at >= c.front && at < c.front + c.length
        };
        if let Some(piece) = r.from.iter().position(holds).filter(|_| canopy > 0.0) {
            let at = vec3(0.0, rocket.length - rocket.parachute_station, 0.0);
            wreck.hang_from(Lines { piece, at, drag_area: canopy });
        }
        self.bodies[i].landing = {
            let folds = vec![Folds::default(); r.from.len()];
            Some(Box::new(Landing { wreck, from: r.from, origin, axes, seen: 0, folds, felt }))
        };
        self.bodies[i].phase = Phase::Crashing;
        self.bodies[i].ignition = Ignition::Spent;
    }

    fn crash(&mut self, i: usize) {
        let Some(mut l) = self.bodies[i].landing.take() else { return };
        let turn = self.environment.planet_attitude(self.time() + DT);
        let here = self.environment.at(turn.rotate(l.origin));
        let wind = l.axes.conj().rotate(turn.conj().rotate(here.air_velocity - here.ground_velocity));
        l.wreck.tick(DT, &[], wind, here.air.density_kg_m3, &[]);
        // The body goes where its first part goes.
        let p = l.wreck.pose(0);
        let (tail, attitude) = (l.origin + l.axes.rotate(p.position), l.axes * p.attitude);
        let b = &self.bodies[i];
        let m = self.ship(b).mass(b.stages.clone(), self.tanks(b));
        let arm = vec3(0.0, self.ship(b).length - m.station, 0.0);
        let spin = l.wreck.spin(0);
        let b = &mut self.bodies[i];
        let before = b.state.velocity;
        b.rest = (tail, attitude);
        let position = turn.rotate(tail + attitude.rotate(arm));
        let velocity = turn.rotate(l.axes.rotate(p.velocity + p.attitude.rotate(spin.cross(arm))));
        b.state = State {
            position,
            velocity: velocity + self.environment.spin().cross(position),
            attitude: turn * attitude,
            spin: spin + (turn * attitude).conj().rotate(self.environment.spin()),
        };
        l.felt = ((b.state.velocity - before) * (1.0 / DT) - here.gravity).norm();
        if l.wreck.at_rest() {
            b.phase = Phase::Down;
        }
        let new: Vec<usize> = l.wreck.breaks()[l.seen..].iter().map(|x| x.joint).collect();
        l.seen += new.len();
        self.fold_walls(i, &mut l);
        self.bodies[i].landing = Some(l);
        new.into_iter().for_each(|joint| self.emit(i, EventKind::Broke { joint }));
    }

    /// Once a blow to a part is over, find out where its wall has folded in.
    fn fold_walls(&self, i: usize, l: &mut Landing) {
        let rocket = self.ship(&self.bodies[i]);
        for (k, f) in l.folds.iter_mut().enumerate() {
            let c = &rocket.sections[l.from[k].0];
            let work: f64 = l.wreck.blows(k).map(|b| b.2).sum();
            let over = work == std::mem::replace(&mut f.last_j, work) || l.wreck.at_rest();
            if c.fins.is_some() || !over || work < f.known_j * 1.02 + 1.0 {
                continue;
            }
            f.known_j = work;
            let high_m = rocket.length - c.front;
            let sheet = Sheet {
                low_m: high_m - c.length,
                high_m,
                radius_m: c.radius,
                thick_m: c.wall.area_m2 / (2.0 * PI * c.radius),
                strength_pa: c.wall.tears_n / c.wall.area_m2.max(1e-12),
            };
            let blows: Vec<Blow> = l
                .wreck
                .blows(k)
                .map(|(at, push, _)| {
                    let angle = libm::atan2(at.z, at.x);
                    let out = vec3(cos(angle), 0.0, sin(angle));
                    let round = vec3(-out.z, 0.0, out.x);
                    Blow {
                        angle,
                        y_m: at.y,
                        along_n: push.y,
                        round_n: push.dot(round),
                        into_n: -push.dot(out),
                    }
                })
                .collect();
            f.marks = sheet.fold(&blows, work);
        }
    }

    /// The point where the tail of the complete rocket would be, or of a booster by itself. Part models are placed
    /// from here.
    fn tail(&self, b: &Body) -> Vec3 {
        let rocket = self.ship(b);
        let m = rocket.mass(b.stages.clone(), self.tanks(b));
        b.state.position + b.state.attitude.rotate(vec3(0.0, m.station - rocket.length, 0.0))
    }

    /// Height of the lower end of a body above the launch site.
    fn lowest_point(&self, b: &Body) -> f64 {
        let rocket = self.ship(b);
        let m = rocket.mass(b.stages.clone(), self.tanks(b));
        let ends = [rocket.stages[b.stages.start].front, rocket.stages[b.stages.end - 1].back];
        let sides = rocket.sides_on(&b.stages).flat_map(|(_, s)| {
            (0..s.count).flat_map(|n| [s.front, s.front + s.rocket.length].map(|x| (s.out(n), x)))
        });
        let feet = rocket.stages[b.stages.clone()].iter().flat_map(|s| &s.legs).flat_map(|l| l.feet());
        ends.map(|station| (Vec3::ZERO, station))
            .into_iter()
            .chain(sides)
            .chain(feet)
            .map(|(out, station)| {
                let arm = out + vec3(0.0, m.station - station, 0.0);
                let p = b.state.position + b.state.attitude.rotate(arm);
                self.environment.planet.locate(p).0 - self.environment.ground_m
            })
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
        let rocket = self.ship(b);
        let left = self.tanks(b);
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
        let m = rocket.mass(b.stages.clone(), left);
        let telemetry = (b.phase != Phase::Down).then(|| self.telemetry(i, &m));
        // Boosters count as further stages after the real ones, so that every body has numbers of its own.
        let first = b.dropped.as_ref().map_or(0, |d| {
            let before: u32 = self.rocket.sides[..d.set].iter().map(|s| s.count).sum();
            self.rocket.stages.len() + (before + d.number) as usize
        });
        let place = |l: &Landing| {
            let pieces = l.from.iter().enumerate().map(|(k, &(s, fin))| {
                let (p, c) = (l.wreck.pose(k), &rocket.sections[s]);
                let at = l.origin + l.axes.rotate(p.position);
                PieceView {
                    stage: first + c.stage,
                    index: c.index,
                    surface: c.surface,
                    fin,
                    position: to_scene.rotate(at - self.foot),
                    attitude: (to_scene * l.axes * p.attitude).unit(),
                    crushed_m: l.wreck.crushed(k),
                    folds: l.folds[k].marks.iter().map(fold_view).collect(),
                }
            });
            LandingView {
                ground: to_scene.rotate(l.origin - self.foot),
                pieces: pieces.collect(),
                joints: l.wreck.loads(),
                water: l.wreck.on_water().then(|| if l.wreck.sunk(0) { "sunk" } else { "afloat" }),
            }
        };
        BodyView {
            landing: b.landing.as_deref().map(place),
            stages: [first + b.stages.start, first + b.stages.end],
            position_planet_m: tail,
            position_scene_m: to_scene.rotate(from_pad),
            attitude_scene: (to_scene * attitude).unit(),
            parachute: b.released.checked_sub(1),
            bank: b.glide.bank,
            down: b.phase == Phase::Down,
            engine_on: b.ignition == Ignition::Burning,
            engines: b.engines,
            throttle: b.throttle,
            swivel: b.swivel,
            legs_out: rocket.stages[b.stages.clone()].iter().any(|s| s.legs.iter().any(|l| l.out)),
            brakes: rocket.stages[b.stages.clone()]
                .iter()
                .flat_map(|s| &s.brakes)
                .map(|x| x.open)
                .fold(0.0, f64::max),
            escape_tower: b.stages.start == 0 && rocket.escape_tower.is_some(),
            mass_kg: m.mass,
            propellant_kg: left[b.stages.end - 1],
            can_light: match b.ignition {
                Ignition::Ready => rocket.stages[b.stages.end - 1].engine.class() != Class::None,
                Ignition::Stopped => b.restarts > 0,
                _ => false,
            },
            telemetry,
            booster: b.dropped.as_ref().map(|d| [d.set, d.number as usize]),
            sides: if b.dropped.is_some() { vec![] } else { self.view_sides(b) },
        }
    }

    fn view_sides(&self, b: &Body) -> Vec<SideView> {
        let n = self.rocket.stages.len();
        let one = |(set, _)| SideView { set, on: self.beside[set].lit, propellant_kg: self.left[n + set] };
        self.rocket.sides_on(&b.stages).map(one).collect()
    }

    fn telemetry(&self, i: usize, m: &MassProperties) -> Telemetry {
        let b = &self.bodies[i];
        let rocket = self.ship(b);
        let here: Surroundings = self.environment.at(b.state.position);
        let through_air = b.state.velocity - here.air_velocity;
        let over_ground = b.state.velocity - here.ground_velocity;
        let v = through_air.norm();
        let still = self.environment.planet_attitude(self.time()).conj();
        let (latitude_deg, longitude_deg) =
            self.environment.planet.latitude_longitude(still.rotate(b.state.position));
        let mach = here.air.mach(v);
        let (_, cp) = aero::centre_of_pressure(rocket, b.stages.clone(), mach);
        let burn = Burn { share: 1.0, running: b.ignition == Ignition::Burning };
        let mut thrust = self.thrust(i, &burn, 0.0, here.air.pressure_pa);
        if i == 0 {
            thrust += self.side_thrust(0.0, here.air.pressure_pa);
        }
        let wind = b.state.attitude.conj().rotate(through_air);
        let drag_n =
            -aero::air_load(rocket, b.stages.clone(), m.station, &here.air, wind, b.state.spin).force.y
                - self.jets(i, burn.running, &here.air, wind);
        let (low, high, _) = self.orbit(&b.state);
        Telemetry {
            latitude_deg,
            longitude_deg,
            altitude_m: here.altitude_m,
            height_m: here.altitude_m - self.environment.ground_m,
            speed_m_s: over_ground.norm(),
            space_speed_m_s: b.state.velocity.norm(),
            climb_m_s: over_ground.dot(here.compass.up),
            mach,
            dynamic_pressure_pa: here.air.dynamic_pressure(v),
            angle_of_attack_deg: angle_of_attack(&b.state, through_air),
            thrust_n: thrust,
            felt_g: self.felt(i, m, &here) / 9.80665,
            orbit_m: [low, high],
            static_margin_cal: (cp - m.station) / (2.0 * rocket.radius),
            balance_m: m.station,
            pressure_m: cp,
            drag_n,
            spin_hz: b.state.spin.y / core::f64::consts::TAU,
            region: b.region,
            flow: here.air.flow_regime(2.0 * rocket.radius),
            skin_k: std::ptr::eq(b, &self.bodies[0]).then(|| self.skin_now()).flatten(),
            moon: self.environment.moon.as_ref().map(|m| {
                let seen = m.seen(b.state.position, b.state.velocity, self.time());
                let c = &self.pad_compass;
                let to = seen.to_m;
                NearMoon { to_m: vec3(to.dot(c.east), to.dot(c.up), -to.dot(c.north)), ..seen }
            }),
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
    /// How far a cloth wing leans into a turn, rad, positive to the right.
    pub bank: f64,
    /// First stage and one past the last, counted from the nose. Every side booster counts as one more after them.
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
    pub engines: u32,
    pub throttle: f64,
    /// Sideways share of thrust in body x and z: tilt the exhaust by this.
    pub swivel: [f64; 2],
    pub legs_out: bool,
    /// How far its air brakes are open, 0 to 1.
    pub brakes: f64,
    pub escape_tower: bool,
    pub mass_kg: f64,
    pub propellant_kg: f64,
    /// The engine is off and can be lit.
    pub can_light: bool,
    pub telemetry: Option<Telemetry>,
    /// Side booster by itself: number of its set, and which one of the set.
    pub booster: Option<[usize; 2]>,
    /// Sets of side boosters still fixed to it.
    pub sides: Vec<SideView>,
    /// From the first touch of the ground on.
    pub landing: Option<LandingView>,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct SideView {
    pub set: usize,
    pub on: bool,
    /// In one booster.
    pub propellant_kg: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct LandingView {
    /// Where it first touched, on the ground, from the pad.
    pub ground: Vec3,
    pub pieces: Vec<PieceView>,
    /// Broken ones first, in the order they went. Then the rest, hardest pressed first.
    pub joints: Vec<JointLoad>,
    /// In water: `afloat` or `sunk`. That goes for the first part.
    pub water: Option<&'static str>,
}

/// One part, or one fin of a set.
#[derive(Clone, Debug, Serialize)]
pub struct PieceView {
    pub stage: usize,
    pub index: usize,
    pub surface: bool,
    pub fin: usize,
    /// Where the tail of the complete rocket would be if the part were still in its place on it, from the pad.
    pub position: Vec3,
    pub attitude: Quat,
    /// Length crushed away at its lower and upper end.
    pub crushed_m: [f64; 2],
    /// Where its wall has folded in: height above the tail of the complete rocket, angle round it from x towards z,
    /// depth and width.
    pub folds: Vec<[f32; 4]>,
}

fn fold_view(m: &Mark) -> [f32; 4] {
    // Tenths of a millimetre are plenty for a picture, and keep the answer short.
    [m.y_m, m.angle, m.depth_m, m.width_m].map(|x| ((x * 1e4).round() / 1e4) as f32)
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
    /// Relative to the middle of the Earth, which does not turn.
    pub space_speed_m_s: f64,
    pub climb_m_s: f64,
    pub mach: f64,
    pub dynamic_pressure_pa: f64,
    pub angle_of_attack_deg: f64,
    pub thrust_n: f64,
    /// What the crew feels, in g: everything that pushes on them but gravity, so 1 at rest on the ground.
    pub felt_g: f64,
    /// Lowest and highest points of the path if everything stopped now, above sea level.
    pub orbit_m: [f64; 2],
    pub static_margin_cal: f64,
    /// Balance point and centre of pressure, from the nose tip of the complete rocket.
    pub balance_m: f64,
    pub pressure_m: f64,
    /// Air force along the body, towards the tail.
    pub drag_n: f64,
    /// Turns per second about the long axis.
    pub spin_hz: f64,
    pub region: Region,
    pub flow: FlowRegime,
    pub moon: Option<NearMoon>,
    /// Hottest skin, K.
    pub skin_k: Option<f64>,
}
