//! Boosters and pods on the sides of the lowest stage. Each is a small rocket of its own, so weight, drag, lift and
//! thrust follow from the same rules as for the main one. They stand evenly around it, two or more to a set.
//!
//! Left out: what the air does between neighbours, fins in each other's shadow, and how strong the fixings are.

use crate::aero;
use crate::atmosphere::Air;
use crate::math::{Quat, Vec3, vec3};
use crate::propulsion::Class;
use crate::rocket::{BuildStage, MassProperties, Rocket};
use core::f64::consts::{PI, TAU};
use serde::Deserialize;
use std::ops::Range;

pub const MOST_IN_A_SET: u32 = 8;

#[derive(Clone, Debug, Deserialize)]
pub struct SideBuild {
    #[serde(flatten)]
    pub stage: BuildStage,
    pub count: u32,
    /// Height of their lower end above that of the rocket.
    #[serde(default)]
    pub up_m: f64,
    /// Where around the rocket the first one stands.
    #[serde(default)]
    pub turn_deg: f64,
    /// Room between their skin and that of the rocket.
    #[serde(default)]
    pub gap_m: f64,
}

/// A set of equal boosters or pods.
#[derive(Clone, Debug)]
pub struct Side {
    pub rocket: Box<Rocket>,
    pub count: u32,
    /// Station of their nose tips on the main rocket.
    pub front: f64,
    /// Distance from the main axis to theirs.
    pub off: f64,
    pub turn: f64,
    /// They stop with this share of their propellant left, for the way home.
    pub keeps: f64,
    /// False once they have been dropped.
    pub attached: bool,
}

impl Side {
    /// Turn about the long axis that brings the main x axis to where booster `n` stands.
    pub fn turned(&self, n: u32) -> Quat {
        let angle = self.turn + TAU * f64::from(n) / f64::from(self.count);
        Quat::about(vec3(0.0, 1.0, 0.0), angle)
    }

    /// From the main axis to that of booster `n`.
    pub fn out(&self, n: u32) -> Vec3 {
        self.turned(n).rotate(vec3(self.off, 0.0, 0.0))
    }

    /// Whether their engine can set them down: it swivels and can be stopped.
    pub fn can_return(&self) -> bool {
        let e = &self.rocket.stages[0].engine;
        e.gimbal_deg > 0.0 && !matches!(e.class(), Class::None | Class::Solid) && e.restarts > 0
    }

    /// Boosters push. Pods only come along.
    pub fn pushes(&self) -> bool {
        self.rocket.stages[0].engine.class() != Class::None
    }

    pub fn propellant(&self) -> f64 {
        self.rocket.stages[0].propellant()
    }

    /// How long they push at full thrust.
    pub fn burn_time(&self) -> f64 {
        let s = &self.rocket.stages[0];
        match s.engine.class() {
            Class::None => 0.0,
            Class::Solid => s.engine.burn_time(),
            _ => {
                let used = s.propellant() * (1.0 - s.engine.residual.max(self.keeps));
                s.engine.lasts(used / f64::from(s.engine.count))
            }
        }
    }

    /// Propellant left in one of them, so long after ignition.
    pub fn left_after(&self, time: f64) -> f64 {
        let s = &self.rocket.stages[0];
        let used = match s.engine.class() {
            Class::None => 0.0,
            Class::Solid => s.engine.burnt_share(time),
            _ => {
                let part = s.engine.at_full_flow(time) / s.engine.at_full_flow(self.burn_time());
                (1.0 - s.engine.residual.max(self.keeps)) * part.clamp(0.0, 1.0)
            }
        };
        s.propellant() * (1.0 - used)
    }

    /// Weight of the whole set, so long after ignition.
    pub fn set_mass(&self, time: f64) -> f64 {
        f64::from(self.count) * self.rocket.mass(0..1, &[self.left_after(time)]).mass
    }

    /// Drag area of the whole set, flying straight.
    pub fn drag_area(&self, mach: f64) -> f64 {
        f64::from(self.count) * self.rocket.frontal_area(0..1) * self.rocket.drag_coefficient(&(0..1), mach)
    }

    /// What their jets take off that, see `drag::filled`.
    pub fn filled(&self, mach: f64) -> f64 {
        let engines = f64::from(self.rocket.stages[0].engine.count);
        f64::from(self.count) * crate::drag::filled(&self.rocket, &(0..1), engines, mach)
    }

    /// Thrust of the whole set once it is up.
    pub fn settled(&self, ambient_pa: f64) -> f64 {
        let e = &self.rocket.stages[0].engine;
        if self.pushes() { f64::from(self.count * e.count) * e.settled(ambient_pa) } else { 0.0 }
    }

    /// Thrust of the whole set.
    pub fn thrust(&self, time: f64, ambient_pa: f64) -> f64 {
        let e = &self.rocket.stages[0].engine;
        if !self.pushes() || time >= self.burn_time() {
            return 0.0;
        }
        f64::from(self.count * e.count) * e.thrust(time, 1.0, ambient_pa)
    }
}

impl Rocket {
    /// The sets still fixed to this run of stages, with their number. They stand beside the lowest stage.
    pub fn sides_on(&self, stages: &Range<usize>) -> impl Iterator<Item = (usize, &Side)> + Clone + use<'_> {
        let low = stages.end == self.stages.len();
        self.sides.iter().enumerate().filter(move |(_, s)| low && s.attached)
    }

    /// Mass properties with the sides added. `left` lists what is in each stage, then in one booster of each set.
    pub(crate) fn with_sides(
        &self,
        core: MassProperties,
        stages: &Range<usize>,
        left: &[f64],
    ) -> MassProperties {
        let n = self.stages.len();
        let all = self.sides_on(stages).map(|(k, s)| (s, s.rocket.mass(0..1, &left[n + k..=n + k])));
        let mut mass = core.mass;
        let mut moment = core.mass * core.station;
        for (s, m) in all.clone() {
            let together = f64::from(s.count) * m.mass;
            mass += together;
            moment += together * (s.front + m.station);
        }
        let station = moment / mass;
        let arm = core.station - station;
        let (mut transverse, mut axial) = (core.transverse + core.mass * arm * arm, core.axial);
        for (s, m) in all {
            let count = f64::from(s.count);
            let arm = s.front + m.station - station;
            // Three or more are equal in every direction. For two this is the average of both.
            transverse += count * (m.transverse + m.mass * (arm * arm + s.off * s.off / 2.0));
            axial += count * (m.axial + m.mass * s.off * s.off);
        }
        MassProperties { mass, station, transverse, axial }
    }

    /// Their widest cross-sections together.
    pub fn side_area(&self) -> f64 {
        let area = |s: &Side| f64::from(s.count) * PI * s.rocket.radius * s.rocket.radius;
        self.sides.iter().filter(|s| s.attached).map(area).sum()
    }
}

/// Air forces on the sets, each booster in the wind of its own place.
pub(crate) fn air_load(
    r: &Rocket,
    stages: &Range<usize>,
    cg: f64,
    air: &Air,
    through_air: Vec3,
    spin: Vec3,
    out: &mut aero::AirLoad,
) {
    for (_, s) in r.sides_on(stages) {
        for n in 0..s.count {
            let (turn, off) = (s.turned(n), s.out(n));
            let own = turn.conj();
            let wind = own.rotate(through_air + spin.cross(off));
            let one = aero::air_load(&s.rocket, 0..1, cg - s.front, air, wind, own.rotate(spin));
            let force = turn.rotate(one.force);
            out.force += force;
            out.torque += turn.rotate(one.torque) + off.cross(force);
        }
    }
}
