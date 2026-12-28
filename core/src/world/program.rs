//! A start in the air, the player's own rules, holding a speed, and thrusters that turn it about its long axis.

use super::*;
use crate::code::{Code, RATE, Wish};
use crate::rules::{Act, Rule, Rules, Seen};

/// How firmly a held speed is kept, 1/s.
const SPEED_PULL: f64 = 0.8;

/// Everything about a flight that is not the rocket, the place or the path.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Program {
    pub rules: Vec<Rule>,
    /// The player's own code, see `code`.
    pub code: String,
    pub start: Option<Start>,
    /// The rocket does not drop its stages, or open its parachutes, by itself.
    pub stages_by_rule: bool,
    pub parachutes_by_rule: bool,
    /// Stages that are dropped with propellant left come down on their engines.
    pub stages_return: bool,
    /// Side boosters that can come back stop with this share of their propellant left.
    pub sides_keep: f64,
}

/// Another beginning than on the pad.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "at", rename_all = "snake_case")]
pub enum Start {
    /// Let go in the air, from under an aircraft or a balloon. The speed is over the ground, the way it points.
    Air {
        height_m: f64,
        speed_m_s: f64,
    },
    /// In a round orbit, flying on by hand.
    EarthOrbit {
        height_m: f64,
    },
    MoonOrbit {
        height_m: f64,
    },
}

/// When things last happened to the body with the nose.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Since {
    burnout: Option<f64>,
    staging: Option<f64>,
    top: Option<f64>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Orders {
    rules: Rules,
    code: Option<Code>,
    since: Since,
    pub(super) hold_speed: Option<f64>,
    /// Spin wanted, rad/s, and how long each set of thrusters has pushed.
    spin: Option<f64>,
    pushed_s: Vec<f64>,
    /// How far the air brakes should be open, and the height to turn round at.
    pub(super) brakes: f64,
    pub(super) top_at_m: Option<f64>,
    pub(super) ended: bool,
}

impl World {
    pub fn program(&mut self, p: &Program) -> Result<(), String> {
        self.orders.rules = Rules::new(p.rules.clone())?;
        self.orders.code = if p.code.trim().is_empty() { None } else { Some(Code::read(&p.code)?) };
        self.returns = p.stages_return;
        for s in self.rocket.sides.iter_mut().filter(|s| p.stages_return && s.can_return()) {
            s.keeps = if p.sides_keep.is_finite() { p.sides_keep.clamp(0.0, 0.9) } else { 0.0 };
        }
        if p.stages_by_rule {
            self.autopilot.staging = false;
        }
        if p.parachutes_by_rule {
            self.autopilot.parachutes = false;
        }
        let (height_m, speed_m_s) = match p.start {
            None => return Ok(()),
            Some(Start::EarthOrbit { height_m }) => return self.begin_in_orbit(false, height_m),
            Some(Start::MoonOrbit { height_m }) => return self.begin_in_orbit(true, height_m),
            Some(Start::Air { height_m, speed_m_s }) => (height_m, speed_m_s),
        };
        if !(10.0..=60e3).contains(&height_m) || !(0.0..=1500.0).contains(&speed_m_s) {
            return Err("a start in the air can be from 10 m to 60 km high, at up to 1,500 m/s".into());
        }
        let c = self.pad_compass;
        let turn = self.environment.planet_attitude(self.time());
        let m = self.rocket.mass(0..self.rocket.stages.len(), &self.left);
        let position =
            turn.rotate(self.foot + c.up * height_m + self.rail * (self.rocket.length - m.station));
        let attitude = turn * self.rail_attitude;
        let w = self.environment.spin();
        self.bodies[0].state = State {
            position,
            velocity: turn.rotate(self.rail * speed_m_s) + w.cross(position),
            attitude,
            spin: attitude.conj().rotate(w),
        };
        self.bodies[0].phase = Phase::Flying;
        self.emit(0, EventKind::Liftoff);
        Ok(())
    }

    /// Remember what the rules count from.
    pub(super) fn remember(&mut self, kind: &EventKind) {
        let now = Some(self.time());
        let s = &mut self.orders.since;
        match kind {
            EventKind::Burnout { .. } | EventKind::EngineStop { .. } => s.burnout = now,
            EventKind::Separation { .. } => s.staging = now,
            EventKind::Apogee { .. } => s.top = now,
            _ => {}
        }
    }

    pub(super) fn may_light_again(&self) -> bool {
        self.orders.rules.may_light() || self.orders.code.as_ref().is_some_and(Code::may_light)
    }

    /// Look at every rule that has not acted yet, and run the player's code.
    pub(super) fn follow_rules(&mut self) {
        let b = &self.bodies[0];
        let codes = self.orders.code.is_some() && self.tick.is_multiple_of(240 / RATE);
        if !(codes || self.orders.rules.waiting()) || !matches!(b.phase, Phase::Rail { .. } | Phase::Flying) {
            return;
        }
        let m = self.rocket.mass(b.stages.clone(), &self.left);
        let t = self.telemetry(0, &m);
        let stage = b.stages.end - 1;
        let (time, since) = (self.time(), self.orders.since);
        let ago = |at: Option<f64>| at.map(|at| time - at);
        let seen = Seen {
            time_s: time,
            height_m: t.height_m,
            climb_m_s: t.climb_m_s,
            speed_m_s: t.speed_m_s,
            mach: t.mach,
            pressure_pa: t.dynamic_pressure_pa,
            felt_g: t.felt_g,
            propellant: self.left[stage] / self.rocket.stages[stage].propellant().max(1e-9),
            since_burnout_s: ago(since.burnout),
            since_staging_s: ago(since.staging),
            since_top_s: ago(since.top),
        };
        for (index, act) in self.orders.rules.due(&seen) {
            self.emit(0, EventKind::Rule { index });
            match act {
                Act::Ignite => self.obey(Command::Ignite),
                Act::Shutdown => self.obey(Command::Shutdown),
                Act::Throttle { level } => {
                    self.orders.hold_speed = None;
                    self.obey(Command::Throttle { level });
                }
                Act::HoldSpeed { m_s } => self.orders.hold_speed = Some(m_s),
                Act::Stage => self.obey(Command::Stage),
                Act::DeployParachute => self.obey(Command::DeployParachute),
                Act::Spin { deg_s } => self.orders.spin = Some(deg_s.to_radians()),
                Act::Land => self.obey(Command::Land),
                Act::Legs => self.obey(Command::Legs),
                Act::Brakes { level } => self.obey(Command::Brakes { level }),
                Act::TopAt { m } => self.orders.top_at_m = Some(m),
                Act::End => self.orders.ended = true,
            }
        }
        if !codes {
            return;
        }
        let (throttle, brakes) = (self.bodies[0].throttle, self.orders.brakes);
        let wishes = self.orders.code.as_mut().map_or_else(Vec::new, |c| c.run(&seen, throttle, brakes));
        for w in wishes {
            match w {
                Wish::Throttle(level) => {
                    self.orders.hold_speed = None;
                    self.obey(Command::Throttle { level });
                }
                Wish::Brakes(level) => self.obey(Command::Brakes { level }),
                Wish::Spin(deg_s) => self.orders.spin = Some(deg_s.to_radians()),
                Wish::HoldSpeed(m_s) => self.orders.hold_speed = Some(m_s),
                Wish::TopAt(m) => self.orders.top_at_m = Some(m),
                Wish::Ignite => self.obey(Command::Ignite),
                Wish::Shutdown => self.obey(Command::Shutdown),
                Wish::Stage => self.obey(Command::Stage),
                Wish::Parachute => self.obey(Command::DeployParachute),
                Wish::Land => self.obey(Command::Land),
                Wish::Legs => self.obey(Command::Legs),
                Wish::End => self.orders.ended = true,
            }
        }
    }

    /// Throttle to the push that brings the speed to where it should be. `thrust` is what the engine gives now.
    pub(super) fn hold_the_speed(&mut self, here: &Surroundings, thrust: f64, mass: f64) {
        let Some(want) = self.orders.hold_speed else { return };
        let b = &self.bodies[0];
        let e = &self.rocket.stages[b.stages.end - 1].engine;
        let v = b.state.velocity - here.ground_velocity;
        let (speed, wind) = (v.norm(), b.state.attitude.conj().rotate(b.state.velocity - here.air_velocity));
        if thrust <= 0.0 || speed < 1.0 {
            return;
        }
        let station = self.rocket.mass(b.stages.clone(), &self.left).station;
        let drag =
            aero::air_load(&self.rocket, b.stages.clone(), station, &here.air, wind, b.state.spin).force.y
                + self.jets(0, true, &here.air, wind);
        let need = mass * (SPEED_PULL * (want - speed) - here.gravity.dot(v) / speed) - drag;
        let level = (b.throttle * need / thrust).clamp(e.throttle[0], e.throttle[1]);
        self.bodies[0].throttle = level;
    }

    /// Thrusters push it to the spin that was asked for, as hard as they can and as long as their gas lasts.
    pub(super) fn roll(&mut self) {
        let Some(want) = self.orders.spin else { return };
        let b = &self.bodies[0];
        if b.phase != Phase::Flying {
            return;
        }
        let axial = self.rocket.mass(b.stages.clone(), &self.left).axial;
        let mut miss = want - b.state.spin.y;
        self.orders.pushed_s.resize(self.rocket.rollers.len(), 0.0);
        for (r, pushed) in self.rocket.rollers.iter().zip(&mut self.orders.pushed_s) {
            let most = r.torque_n_m / axial * DT;
            if !b.stages.contains(&r.stage) || *pushed >= r.seconds || miss.abs() < 1e-9 {
                continue;
            }
            let share = (miss.abs() / most).min(1.0);
            *pushed += DT * share;
            miss -= miss.signum() * most * share;
        }
        self.bodies[0].state.spin.y = want - miss;
    }
}
