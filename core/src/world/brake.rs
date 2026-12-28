//! Air brakes in flight: how far they are open, and how far they have to be to turn round at a chosen height.

use super::*;
use crate::brakes::{Brakes, PER_S};

/// Ticks between two looks at how high it will go.
const LOOK: u64 = 24;
/// Step of the flight ahead, s.
const AHEAD_S: f64 = 0.25;

impl World {
    pub(super) fn brake(&mut self) {
        let stages = self.bodies[0].stages.clone();
        if self.rocket.stages[stages.clone()].iter().all(|s| s.brakes.is_empty()) {
            return;
        }
        if let Some(m) = self.orders.top_at_m
            && self.tick.is_multiple_of(LOOK)
        {
            self.orders.brakes = self.open_for(m);
        }
        let most = PER_S * DT;
        let want = self.orders.brakes;
        for b in self.rocket.stages[stages].iter_mut().flat_map(|s| &mut s.brakes) {
            b.open += (want - b.open).clamp(-most, most);
        }
    }

    /// Shut while an engine burns and on the way down. In between, halve the range until the top fits.
    fn open_for(&self, top_m: f64) -> f64 {
        let b = &self.bodies[0];
        if b.phase != Phase::Flying || b.ignition == Ignition::Burning || self.sides_lit() || b.past_apogee {
            return 0.0;
        }
        if self.top_with(0.0) <= top_m {
            return 0.0;
        }
        if self.top_with(1.0) >= top_m {
            return 1.0;
        }
        let (mut low, mut high) = (0.0, 1.0);
        for _ in 0..9 {
            let half = 0.5 * (low + high);
            if self.top_with(half) > top_m { low = half } else { high = half }
        }
        0.5 * (low + high)
    }

    /// Height above the pad where it turns round with the brakes this far open. It flies ahead as a point, nose into
    /// the wind.
    fn top_with(&self, open: f64) -> f64 {
        let b = &self.bodies[0];
        let mass = self.rocket.mass(b.stages.clone(), &self.left).mass;
        let front = self.rocket.frontal_area(b.stages.clone());
        let plates: Vec<Brakes> =
            self.rocket.stages[b.stages.clone()].iter().flat_map(|s| s.brakes.iter().copied()).collect();
        let pull = |p: Vec3, v: Vec3| {
            let here = self.environment.at(p);
            let wind = v - here.air_velocity;
            let mach = here.air.mach(wind.norm());
            let area = front * self.rocket.drag_coefficient(&b.stages, mach)
                + plates.iter().map(|x| x.drag_m2(open, mach)).sum::<f64>();
            let a = here.gravity - wind * (0.5 * here.air.density_kg_m3 * wind.norm() * area / mass);
            (a, (v - here.ground_velocity).dot(here.compass.up), here.altitude_m)
        };
        let (mut p, mut v, mut high) = (b.state.position, b.state.velocity, f64::MIN);
        for _ in 0..2400 {
            let (a, climb, altitude) = pull(p, v);
            if climb <= 0.0 {
                break;
            }
            // Short steps near the top, where the last one ends.
            let h = AHEAD_S.min(climb / 9.0 + 1e-3);
            let (half, _, _) = pull(p + v * (h / 2.0), v + a * (h / 2.0));
            p += (v + a * (h / 2.0)) * h;
            v += half * h;
            high = altitude + climb * h / 2.0;
        }
        high.max(self.environment.planet.locate(p).0) - self.environment.ground_m
    }
}
