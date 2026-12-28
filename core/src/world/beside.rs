//! Side boosters in flight: they light with the first stage, burn beside it and drop off when they are empty.

use super::{Body, DT, EventKind, Ignition, Phase, World};
use crate::math::{Vec3, vec3};
use crate::rocket::Rocket;

/// Small springs push each booster away from the rocket at this speed, m/s. Our choice, like the drop of a real one
/// it only has to clear the fins.
const SPRING_M_S: f64 = 1.0;

/// How a set of boosters burns.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct SideBurn {
    pub lit: bool,
    pub time: f64,
    pub spent_at: Option<f64>,
}

/// A booster that has been dropped is a rocket of its own.
#[derive(Clone, Debug)]
pub(super) struct Dropped {
    pub set: usize,
    pub number: u32,
    pub left: Vec<f64>,
}

impl World {
    /// The rocket this body is, or is a part of.
    pub(super) fn ship(&self, b: &Body) -> &Rocket {
        b.dropped.as_ref().map_or(&self.rocket, |d| &self.rocket.sides[d.set].rocket)
    }

    pub(super) fn tanks<'a>(&'a self, b: &'a Body) -> &'a [f64] {
        b.dropped.as_ref().map_or(&self.left, |d| &d.left)
    }

    pub(super) fn light_sides(&mut self) {
        for (b, s) in self.beside.iter_mut().zip(&self.rocket.sides) {
            b.lit = s.attached && s.pushes();
        }
    }

    pub(super) fn sides_lit(&self) -> bool {
        self.beside.iter().any(|b| b.lit)
    }

    /// Propellant in one booster of every set, part way through a step.
    pub(super) fn sides_left_at(&self, left: &mut [f64], share_of_step: f64) {
        let n = self.rocket.stages.len();
        for (k, (b, s)) in self.beside.iter().zip(&self.rocket.sides).enumerate() {
            if b.lit {
                left[n + k] = s.left_after(b.time + share_of_step * DT);
            }
        }
    }

    pub(super) fn side_thrust(&self, share_of_step: f64, ambient_pa: f64) -> f64 {
        let lit = self.beside.iter().zip(&self.rocket.sides).filter(|(b, _)| b.lit);
        lit.map(|(b, s)| s.thrust(b.time + share_of_step * DT, ambient_pa)).sum()
    }

    /// At the end of a step of the main body.
    pub(super) fn burn_sides(&mut self) {
        let mut left = std::mem::take(&mut self.left);
        self.sides_left_at(&mut left, 1.0);
        self.left = left;
        let now = self.time() + DT;
        for set in 0..self.beside.len() {
            let b = &mut self.beside[set];
            if !b.lit {
                continue;
            }
            b.time += DT;
            if b.time >= self.rocket.sides[set].burn_time() {
                (b.lit, b.spent_at) = (false, Some(now));
                self.emit(0, EventKind::SideBurnout { set });
            }
        }
    }

    /// Sets that have burned out and wait to be dropped.
    pub(super) fn spent_sides(&self, for_s: f64) -> Vec<usize> {
        let now = self.time();
        let due = |k: &usize| {
            self.rocket.sides[*k].attached && self.beside[*k].spent_at.is_some_and(|t| now - t >= for_s)
        };
        (0..self.beside.len()).filter(due).collect()
    }

    /// Let go of a set that is fixed to this body. Every booster carries on as a body of its own.
    pub(super) fn drop_side(&mut self, on: usize, set: usize) {
        let whole = self.bodies[on].clone();
        let old = self.rocket.mass(whole.stages.clone(), &self.left);
        self.rocket.sides[set].attached = false;
        self.beside[set].lit = false;
        let side = self.rocket.sides[set].clone();
        let left = vec![self.left[self.rocket.stages.len() + set]];
        let m = side.rocket.mass(0..1, &left);
        let s = whole.state;
        let moved = |arm: Vec3| {
            let position = s.position + s.attitude.rotate(arm);
            (position, s.velocity + s.attitude.rotate(s.spin.cross(arm)))
        };
        let first = self.bodies.len();
        for number in 0..side.count {
            let turn = side.turned(number);
            let out = side.out(number);
            let arm = out + vec3(0.0, old.station - side.front - m.station, 0.0);
            let (position, velocity) = moved(arm);
            let attitude = (s.attitude * turn).unit();
            let mut b = whole.clone();
            b.stages = 0..1;
            b.state.position = position;
            b.state.velocity = velocity + s.attitude.rotate(out.unit()) * SPRING_M_S;
            b.state.attitude = attitude;
            b.state.spin = turn.conj().rotate(s.spin);
            b.phase = Phase::Flying;
            b.ignition = Ignition::Spent;
            (b.burnout_at, b.burn_time, b.released, b.due_at) = (None, 0.0, 0, None);
            b.swivel = [0.0; 2];
            (b.home, b.back_at) = (false, None);
            if self.returns && side.keeps > 0.0 && left[0] > 0.0 && self.beside[set].spent_at.is_some() {
                let e = &side.rocket.stages[0].engine;
                (b.ignition, b.restarts) = (Ignition::Stopped, e.restarts);
                (b.engines, b.throttle) = (e.count, e.throttle[1]);
                b.back_at = Some(self.time() + super::CLEAR_S);
            }
            b.dropped = Some(Dropped { set, number, left: left.clone() });
            self.bodies.push(b);
        }
        // The balance point of what is left moves up the rocket.
        let rest = self.rocket.mass(whole.stages.clone(), &self.left);
        let (position, velocity) = moved(vec3(0.0, old.station - rest.station, 0.0));
        self.bodies[on].state.position = position;
        self.bodies[on].state.velocity = velocity;
        self.emit(on, EventKind::SidesAway { set, dropped: [first, self.bodies.len()] });
    }
}
