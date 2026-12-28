//! Coming down on the Moon on the engine: out of orbit, fall, brake as late as is safe, and set down softly.
//!
//! There is no formula for when to brake: the push grows as the tanks empty and the weight turns with the path. So
//! the braking is flown ahead as a point again and again, and the engine lit when it would only just stop in time.

use super::*;
use crate::moon::{MU, RADIUS, REACH};
use libm::sqrt;

/// The orbit is lowered until its lowest point would be this far below the ground: steep enough to come down
/// where it is wanted, flat enough to waste little.
const DIG_M: f64 = 40e3;
/// The braking ends at rest this high above the ground.
const HOVER_M: u8 = 2;
/// The first braking ends this high. Nearly all of it goes against the speed along the ground, with the nose close
/// to level, so there has to be time to stand up.
const STAND_UP_M: u8 = 50;
/// Speed of the last metres.
const SET_DOWN: f64 = 1.0;
/// Legs take a fall that ends at this speed.
const DROP: f64 = 3.0;
/// The braking is planned with this share of the full push, and keeps the rest for corrections.
const PLANNED: f64 = 0.85;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Descent {
    /// Slowing down to leave the orbit.
    Lower,
    /// Engine off, waiting for the moment to brake.
    Fall,
    /// To a stop this many metres above the ground.
    Brake(u8),
}

/// Seen from the middle of the Moon.
#[derive(Clone, Copy)]
struct Over {
    r: Vec3,
    v: Vec3,
}

impl World {
    /// The player asks for a landing. Only near the Moon, and with an engine that can be stopped.
    pub(super) fn begin_landing(&mut self) {
        if self.over_moon(0).is_none_or(|o| o.r.norm() > REACH) {
            return self.begin_home(0);
        }
        let b = &self.bodies[0];
        let e = &self.rocket.stages[b.stages.end - 1].engine;
        let usable = !matches!(e.kind, Kind::Solid { .. } | Kind::None);
        let Some(o) = self.over_moon(0).filter(|o| o.r.norm() < REACH && usable && self.flying_on) else {
            return;
        };
        self.boost_left = None;
        self.legs_out(0);
        self.descent = Some(if lowest(&o) < 0.0 { Descent::Fall } else { Descent::Lower });
    }

    pub fn landing(&self) -> bool {
        self.descent.is_some()
    }

    fn over_moon(&self, i: usize) -> Option<Over> {
        let (m, v) = self.environment.moon.as_ref()?.at(self.time());
        let s = &self.bodies[i].state;
        Some(Over { r: s.position - m, v: s.velocity - v })
    }

    /// Height of the lower end of a body above the Moon's ground.
    pub(super) fn gap(&self, i: usize, time: f64) -> Option<f64> {
        let centre = self.environment.moon.as_ref()?.at(time).0;
        let b = &self.bodies[i];
        let rocket = self.ship(b);
        let m = rocket.mass(b.stages.clone(), self.tanks(b));
        let ends = [rocket.stages[b.stages.start].front, rocket.stages[b.stages.end - 1].back];
        let high = ends.map(|station| {
            let p = b.state.position + b.state.attitude.rotate(vec3(0.0, m.station - station, 0.0));
            (p - centre).norm() - RADIUS
        });
        let feet = rocket.stages[b.stages.clone()].iter().flat_map(|s| &s.legs).flat_map(|l| l.feet());
        let low = feet.map(|(out, station)| {
            let arm = out + vec3(0.0, m.station - station, 0.0);
            (b.state.position + b.state.attitude.rotate(arm) - centre).norm() - RADIUS
        });
        Some(low.fold(high[0].min(high[1]), f64::min))
    }

    /// Against the way it moves, and upright for the last metres.
    pub(super) fn landing_nose(&self) -> Option<Vec3> {
        let phase = self.descent?;
        let o = self.over_moon(0)?;
        // In a hop or the last drop: upright, whatever is left of the speed along the ground.
        if phase == Descent::Fall && o.v.norm() < 100.0 {
            return Some(o.r.unit());
        }
        Some(brake_way(&o))
    }

    /// Whether nothing has to be done for the next seconds, so that long steps are safe.
    pub(super) fn landing_can_wait(&self) -> bool {
        match self.descent {
            None => true,
            Some(Descent::Fall) => self.over_moon(0).is_some_and(|o| {
                let spare = self.stops_at(&o, self.planned());
                // Long steps take five seconds. How high it would stop falls about as fast as it does itself.
                spare > 500.0 + 15.0 * -o.v.dot(o.r.unit()).min(0.0)
            }),
            _ => false,
        }
    }

    /// So low and slow that it may simply drop.
    fn drops(&self, o: &Over) -> bool {
        let gap = self.gap(0, self.time()).unwrap_or(0.0);
        o.v.dot(o.v) + 2.0 * MU / o.r.dot(o.r) * gap < DROP * DROP
    }

    fn planned(&self) -> f64 {
        let e = &self.rocket.stages[self.bodies[0].stages.end - 1].engine;
        if e.throttle[0] < PLANNED { PLANNED * e.throttle[1] } else { e.throttle[1] }
    }

    /// Fly the braking ahead as a point: how high the lower end is when it stops. Below the ground if too late.
    fn stops_at(&self, o: &Over, level: f64) -> f64 {
        let b = &self.bodies[0];
        let e = &self.rocket.stages[b.stages.end - 1].engine;
        let m = self.rocket.mass(b.stages.clone(), &self.left);
        let engines = f64::from(b.engines);
        let push = e.thrust(b.burn_time.max(5.0), level, 0.0) * engines / m.mass;
        let burns = e.flow(level) * engines / m.mass;
        let feet = self.rocket.stages[b.stages.clone()].iter().flat_map(|s| &s.legs).flat_map(|l| l.feet());
        let back = feet.map(|f| f.1).fold(self.rocket.stages[b.stages.end - 1].back, f64::max);
        let below = back - m.station;
        let (mut s, mut t) = (*o, 0.0);
        for _ in 0..4000 {
            if s.v.dot(s.r) >= 0.0 || s.v.norm() < 0.3 {
                break;
            }
            let own = push / (1.0 - burns * t).max(0.05);
            let h = (0.02 * s.v.norm() / own).clamp(0.01, 2.0);
            let pull = |o: &Over, t: f64| {
                let own = push / (1.0 - burns * t).max(0.05);
                o.r * (-MU / o.r.norm().powi(3)) + brake_way(o) * own
            };
            // Midpoint rule.
            let a = pull(&s, t);
            let half = Over { r: s.r + s.v * (h / 2.0), v: s.v + a * (h / 2.0) };
            let a = pull(&half, t + h / 2.0);
            s = Over { r: s.r + half.v * h, v: s.v + a * h };
            t += h;
        }
        s.r.norm() - RADIUS - below
    }

    /// Every short step of a landing.
    pub(super) fn descend(&mut self) {
        let (Some(phase), Some(o)) = (self.descent, self.over_moon(0)) else { return };
        let b = &self.bodies[0];
        if b.phase != Phase::Flying {
            self.descent = None;
            return;
        }
        let burning = b.ignition == Ignition::Burning;
        let nose = b.state.attitude.rotate(vec3(0.0, 1.0, 0.0));
        let turned = nose.dot(brake_way(&o)) > 0.9995;
        let [low, high] = self.rocket.stages[b.stages.end - 1].engine.throttle;
        match phase {
            Descent::Lower => {
                if lowest(&o) < -DIG_M {
                    self.stop_burn();
                    self.descent = Some(Descent::Fall);
                } else if !burning && turned {
                    self.bodies[0].throttle = high;
                    self.ignite(0);
                }
            }
            Descent::Fall => {
                // A look ten times a second is enough: a late start is what the spare push is for.
                let drops = self.drops(&o);
                // Near the ground every moment counts. From high up ten looks a second are enough.
                let falls = -o.v.dot(o.r.unit()) > 0.5;
                let looks = falls && (o.v.norm() < 100.0 || self.tick.is_multiple_of(24));
                let stop = if o.v.norm() > 100.0 { STAND_UP_M } else { HOVER_M };
                if looks && !drops && self.stops_at(&o, self.planned()) < f64::from(stop) {
                    self.bodies[0].throttle = self.planned();
                    self.ignite(0);
                    self.descent = Some(Descent::Brake(stop));
                }
            }
            Descent::Brake(stop) => {
                let sink = -o.v.dot(o.r.unit());
                let weight = MU / o.r.dot(o.r);
                let down = SET_DOWN + 0.1 * self.gap(0, self.time()).unwrap_or(0.0);
                let still = sink < 0.2 && o.v.norm() < 1.0;
                if still || sink < -0.2 || self.drops(&o) {
                    // Going up again, as the least push is more than the weight, or so low that it may drop.
                    self.stop_burn();
                    self.descent = Some(Descent::Fall);
                } else if o.v.norm() < (2.0 * down).min(100.0) && low < high {
                    // Only for the last metres: high up, this rule would allow any speed.
                    let m = self.rocket.mass(b.stages.clone(), &self.left).mass;
                    let e = &self.rocket.stages[b.stages.end - 1].engine;
                    let full = e.thrust(b.burn_time.max(5.0), high, 0.0) * f64::from(b.engines);
                    let level = high * m * (weight + 1.5 * (sink - down)) / full;
                    self.bodies[0].throttle = level.clamp(low, high);
                } else if low < high && self.tick.is_multiple_of(24) {
                    let (mut a, mut z) = (low, high);
                    for _ in 0..9 {
                        let half = 0.5 * (a + z);
                        if self.stops_at(&o, half) < f64::from(stop) { a = half } else { z = half }
                    }
                    self.bodies[0].throttle = 0.5 * (a + z);
                }
                if !burning && self.bodies[0].ignition != Ignition::Burning {
                    self.descent = Some(Descent::Fall);
                }
            }
        }
    }

    fn stop_burn(&mut self) {
        if self.bodies[0].ignition == Ignition::Burning {
            self.bodies[0].ignition = Ignition::Stopped;
        }
    }

    /// Put the whole rocket into a round orbit instead of on the pad.
    pub(super) fn begin_in_orbit(&mut self, moon: bool, height_m: f64) -> Result<(), String> {
        let time = self.time();
        let turn = self.environment.planet_attitude(time);
        let c = self.pad_compass;
        let (centre, moves, out, along, mu, radius) = if moon {
            let m = self.environment.moon.as_ref().ok_or("there is no Moon in this sky")?;
            let (centre, moves) = m.at(time);
            // Over the line between day and night, on its way to where the Sun stands highest.
            let sun = m.sun;
            let out = sun.cross(vec3(0.0, 0.0, 1.0)).unit();
            (centre, moves, out, sun, MU, RADIUS)
        } else {
            let out = turn.rotate(self.foot.unit());
            let az = self.pad.azimuth_deg.to_radians();
            let level = turn.rotate(c.east * sin(az) + c.north * cos(az));
            let along = (level - out * level.dot(out)).unit();
            (Vec3::ZERO, Vec3::ZERO, out, along, self.environment.planet.mu(), self.foot.norm())
        };
        let lowest = if moon { 10e3 } else { LOWEST_ORBIT_M + 50e3 };
        if !(lowest..=20_000e3).contains(&height_m) {
            return Err(format!("an orbit there needs {} to 20,000 km", lowest / 1e3));
        }
        let r = radius + height_m;
        let side = along.cross(out).unit();
        self.rocket.escape_tower = None;
        self.guide = None;
        self.bodies[0].state = State {
            position: centre + out * r,
            velocity: moves + along * sqrt(mu / r),
            attitude: Quat::from_axes(side, along, side.cross(along)),
            spin: Vec3::ZERO,
        };
        self.bodies[0].phase = Phase::Flying;
        self.bodies[0].past_apogee = true;
        self.in_orbit = true;
        self.flying_on = true;
        self.heading = Some(Heading::Forward);
        let (low_m, high_m, inclination_deg) = self.orbit(&self.bodies[0].state);
        if !moon {
            self.emit(0, EventKind::Orbit { low_m, high_m, inclination_deg });
        }
        Ok(())
    }
}

/// Where the nose has to point to brake. The slower it is, the more upright.
fn brake_way(o: &Over) -> Vec3 {
    (o.r.unit() * 3.0 - o.v).unit()
}

/// Lowest point of the path, above the ground.
fn lowest(o: &Over) -> f64 {
    let a = 1.0 / (2.0 / o.r.norm() - o.v.dot(o.v) / MU);
    let h = o.r.cross(o.v);
    a * (1.0 - sqrt((1.0 - h.dot(h) / (MU * a)).max(0.0))) - RADIUS
}
