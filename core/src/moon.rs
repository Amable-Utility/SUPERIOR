//! The Moon: where it is, how it pulls, and how high something is above it.
//!
//! It goes round the Earth on an exact ellipse that starts from where the real one was, and how fast it moved, on
//! 20 March 2025 at 9:01 UTC. That is the day the game's sky shows. The Sun's pull on it is left out: after
//! a week the place is some thousands of kilometres off, about a hundredth of the way to it.

use crate::earth::Planet;
use crate::math::{Vec3, vec3};
use libm::{cos, sin, sqrt};
use serde::Serialize;

/// Gravity times mass, m3/s2 (DE440).
pub const MU: f64 = 4.902_800_118e12;
/// Average radius, m.
pub const RADIUS: f64 = 1_737_400.0;
/// Within this distance its pull shapes a path more than the Earth's does (Laplace's sphere of influence).
pub const REACH: f64 = 66.1e6;
/// Earth's equator and spring point: x towards the Sun on that day, z north.
const START: Vec3 = vec3(-162_943_547.0, -322_020_301.0, -177_340_155.0);
const SPEED: Vec3 = vec3(902.374, -321.8473, -171.462);

#[derive(Clone, Debug)]
pub struct Moon {
    position: Vec3,
    velocity: Vec3,
    /// Size and shape of the ellipse, how fast it goes round, and where on it time zero is.
    axis: f64,
    rate: f64,
    e_sin: f64,
    e_cos: f64,
    /// Towards the Sun. It moves by a degree a day, which is left out.
    pub sun: Vec3,
}

/// Seen from something in flight.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct NearMoon {
    /// From it to the middle of the Moon. From the pad: x east, y up, z south, as at lift-off.
    pub to_m: Vec3,
    pub height_m: f64,
    /// Relative to the Moon.
    pub speed_m_s: f64,
    /// The Moon rules here: lowest and highest points of the path round it. The highest is negative on a flyby.
    pub orbit_m: Option<[f64; 2]>,
}

impl Moon {
    /// `sun_longitude_deg` is where on Earth the Sun stands highest at time zero. It decides how the sky is turned.
    pub fn new(planet: &Planet, sun_longitude_deg: f64) -> Self {
        let a = sun_longitude_deg.to_radians();
        let turn = |r: Vec3| vec3(r.x * cos(a) - r.y * sin(a), r.x * sin(a) + r.y * cos(a), r.z);
        let (position, velocity) = (turn(START), turn(SPEED));
        let mu = planet.mu() + MU;
        let r = position.norm();
        let axis = 1.0 / (2.0 / r - velocity.dot(velocity) / mu);
        let e_sin = position.dot(velocity) / sqrt(mu * axis);
        Self {
            position,
            velocity,
            axis,
            rate: sqrt(mu / (axis * axis * axis)),
            e_sin,
            e_cos: 1.0 - r / axis,
            sun: turn(vec3(1.0, 0.0, 0.0)),
        }
    }

    /// Place and velocity from the middle of the Earth, in the non-rotating frame. Kepler's equation for the
    /// change of angle since time zero, then Lagrange's f and g.
    pub fn at(&self, time_s: f64) -> (Vec3, Vec3) {
        let m = self.rate * time_s;
        let mut x = m;
        for _ in 0..6 {
            let miss = x - self.e_cos * sin(x) + self.e_sin * (1.0 - cos(x)) - m;
            x -= miss / (1.0 - self.e_cos * cos(x) + self.e_sin * sin(x));
        }
        let (s, c) = (sin(x), cos(x));
        let r0 = self.position.norm();
        let r = self.axis * (1.0 - self.e_cos * c + self.e_sin * s);
        let f = 1.0 - self.axis / r0 * (1.0 - c);
        let g = time_s - (x - s) / self.rate;
        let df = -self.axis * self.axis * self.rate / (r * r0) * s;
        let dg = 1.0 - self.axis / r * (1.0 - c);
        (self.position * f + self.velocity * g, self.position * df + self.velocity * dg)
    }

    /// What its pull adds, seen from the Earth, which falls towards the Moon as well.
    pub fn pull(&self, position: Vec3, time_s: f64) -> Vec3 {
        let moon = self.at(time_s).0;
        let (to, far) = (moon - position, moon.norm());
        let near = to.norm().max(RADIUS * 0.5);
        to * (MU / (near * near * near)) - moon * (MU / (far * far * far))
    }

    pub fn height(&self, position: Vec3, time_s: f64) -> f64 {
        (position - self.at(time_s).0).norm() - RADIUS
    }

    /// In the non-rotating frame.
    pub fn seen(&self, position: Vec3, velocity: Vec3, time_s: f64) -> NearMoon {
        let (moon, moves) = self.at(time_s);
        let (r, v) = (position - moon, velocity - moves);
        let far = r.norm();
        let orbit_m = (far < REACH).then(|| {
            let h = r.cross(v);
            let a = 1.0 / (2.0 / far - v.dot(v) / MU);
            let e = sqrt((1.0 - h.dot(h) / (MU * a)).max(0.0));
            [a * (1.0 - e) - RADIUS, if a > 0.0 { a * (1.0 + e) - RADIUS } else { -1.0 }]
        });
        NearMoon { to_m: -r, height_m: far - RADIUS, speed_m_s: v.norm(), orbit_m }
    }
}

/// A burn that leads from an orbit round the Earth to the Moon.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Trip {
    /// From now to lighting the engine.
    pub wait_s: f64,
    pub by_m_s: f64,
    /// From now to the closest point, and its height above the Moon.
    pub arrive_s: f64,
    pub pass_m: f64,
}

/// How hard an engine pushes now, and which share of the present mass it burns each second.
#[derive(Clone, Copy, Debug)]
pub struct Push {
    pub m_s2: f64,
    pub burn_share: f64,
}

/// Usual length of the way there.
const DAYS: f64 = 3.0 * 86400.0;
/// High enough above the Moon that small errors on the way never end in its ground.
const PASS: f64 = 1500e3;

impl Moon {
    /// Launch direction, degrees from north, whose orbit passes through the Moon's place on arrival.
    pub fn azimuth_deg(&self, site: Vec3, compass: &crate::earth::Compass) -> f64 {
        let to = self.at(DAYS).0;
        let along = (to - site.unit() * to.dot(site.unit())).unit();
        // Both ways round lead there. Take the one that goes with the Earth's turning.
        let (e, n) = (along.dot(compass.east), along.dot(compass.north));
        let (e, n) = if e < 0.0 { (-e, -n) } else { (e, n) };
        libm::atan2(e, n).to_degrees()
    }

    /// Find when to burn along the path, and how much, to pass close by the Moon. Tried out by flying each
    /// candidate as a point: first all round one orbit, then finer about the best.
    pub fn trip(&self, planet: &Planet, r: Vec3, v: Vec3, time_s: f64, push: Push) -> Option<Trip> {
        let a = 1.0 / (2.0 / r.norm() - v.dot(v) / planet.mu());
        if !(a > 0.0 && a < 5e7 && push.m_s2 > 0.0) {
            return None;
        }
        let round = core::f64::consts::TAU * sqrt(a * a * a / planet.mu());
        let fastest = sqrt(2.0 * planet.mu() / r.norm()) - v.norm();
        let miss = |t: &Trip| (t.pass_m - PASS).abs();
        let mut best: Option<Trip> = None;
        let look = |best: &mut Option<Trip>, wait: f64, by: f64| {
            if wait >= 0.0 && by > 0.0 {
                let t = self.fly(planet, r, v, time_s, push, wait, by);
                if best.is_none_or(|b| miss(&t) < miss(&b)) {
                    *best = Some(t);
                }
            }
        };
        for k in 0..60 {
            for j in 0..4 {
                look(&mut best, round * f64::from(k) / 60.0, fastest - 30.0 + 20.0 * f64::from(j));
            }
        }
        let (mut dw, mut db) = (round / 60.0, 10.0);
        for _ in 0..28 {
            let b = best?;
            for (w, s) in [(-1.0, 0.0), (1.0, 0.0), (0.0, -1.0), (0.0, 1.0)] {
                look(&mut best, b.wait_s + w * dw, b.by_m_s + s * db);
            }
            if best?.pass_m == b.pass_m {
                (dw, db) = (dw * 0.5, db * 0.5);
            }
        }
        best.filter(|t| t.pass_m < REACH)
    }

    #[allow(clippy::too_many_arguments)]
    fn fly(&self, planet: &Planet, r: Vec3, v: Vec3, start: f64, push: Push, wait: f64, by: f64) -> Trip {
        let (mut r, mut v, mut t, mut gained, mut burned) = (r, v, 0.0, 0.0, 0.0);
        let mut best = Trip { wait_s: wait, by_m_s: by, arrive_s: 0.0, pass_m: f64::INFINITY };
        while t < wait + 6.0 * 86400.0 {
            let to_moon = self.height(r, start + t) + RADIUS;
            if t > wait && to_moon - RADIUS < best.pass_m {
                (best.pass_m, best.arrive_s) = (to_moon - RADIUS, t);
            } else if best.pass_m < REACH && to_moon > 1.5 * (best.pass_m + RADIUS) || best.pass_m < 0.0 {
                break;
            }
            // Short steps where things turn quickly.
            let quick = |d: f64, mu: f64| 0.03 * sqrt(d * d * d / mu);
            let mut h = quick(r.norm(), planet.mu()).min(quick(to_moon, MU)).min(3600.0);
            let burning = t >= wait && gained < by;
            if t < wait {
                h = h.min(wait - t).max(1e-6);
            }
            let force = push.m_s2 / (1.0 - push.burn_share * burned).max(0.02);
            if burning {
                h = h.min(5.0).min((by - gained) / force).max(1e-4);
            }
            let g = |p: Vec3, w: Vec3, s: f64| {
                let own = push.m_s2 / (1.0 - push.burn_share * (burned + s * h)).max(0.02);
                let e = planet.gravity(p) + self.pull(p, start + t + s * h);
                if burning { e + w.unit() * own } else { e }
            };
            let a1 = g(r, v, 0.0);
            let (r2, v2) = (r + v * (h / 2.0), v + a1 * (h / 2.0));
            let a2 = g(r2, v2, 0.5);
            let (r3, v3) = (r + v2 * (h / 2.0), v + a2 * (h / 2.0));
            let a3 = g(r3, v3, 0.5);
            let (r4, v4) = (r + v3 * h, v + a3 * h);
            let a4 = g(r4, v4, 1.0);
            r += (v + (v2 + v3) * 2.0 + v4) * (h / 6.0);
            v += (a1 + (a2 + a3) * 2.0 + a4) * (h / 6.0);
            if burning {
                // Simpson over the step, as the engine pushes harder the lighter it gets.
                let at = |x: f64| push.m_s2 / (1.0 - push.burn_share * (burned + x * h)).max(0.02);
                gained += h * (at(0.0) + 4.0 * at(0.5) + at(1.0)) / 6.0;
                burned += h;
            }
            t += h;
        }
        best
    }

    /// One long step without an engine.
    fn drift(&self, planet: &Planet, r: Vec3, v: Vec3, time_s: f64, h: f64) -> (Vec3, Vec3) {
        let g = |p: Vec3, t: f64| planet.gravity(p) + self.pull(p, t);
        let a1 = g(r, time_s);
        let (r2, v2) = (r + v * (h / 2.0), v + a1 * (h / 2.0));
        let a2 = g(r2, time_s + h / 2.0);
        let (r3, v3) = (r + v2 * (h / 2.0), v + a2 * (h / 2.0));
        let a3 = g(r3, time_s + h / 2.0);
        let (r4, v4) = (r + v3 * h, v + a3 * h);
        let a4 = g(r4, time_s + h);
        (r + (v + (v2 + v3) * 2.0 + v4) * (h / 6.0), v + (a1 + (a2 + a3) * 2.0 + a4) * (h / 6.0))
    }

    /// Where the path leads with the engine off: once round, or to the ground, or this long at most.
    pub fn ahead(&self, planet: &Planet, r: Vec3, v: Vec3, time_s: f64, longest_s: f64) -> Ahead {
        let (mut r, mut v, mut t) = (r, v, 0.0);
        let near = |r: Vec3, t: f64| (r - self.at(time_s + t).0).norm();
        // Round whichever of the two rules at the start.
        let home = near(r, 0.0) > REACH;
        let from = |r: Vec3, t: f64| if home { r } else { r - self.at(time_s + t).0 };
        let mut out = Ahead { track: vec![(0.0, r, self.at(time_s).0)], closest: None, hits: None };
        let (mut swept, mut last) = (0.0, from(r, 0.0).unit());
        while t < longest_s && out.track.len() < 1500 && swept < core::f64::consts::TAU {
            let quick = |d: f64, mu: f64| 0.05 * sqrt(d * d * d / mu);
            let h = quick(r.norm(), planet.mu()).min(quick(near(r, t), MU)).min(3600.0).max(1.0);
            (r, v) = self.drift(planet, r, v, time_s + t, h);
            t += h;
            let moon = self.at(time_s + t).0;
            out.track.push((t, r, moon));
            let high = (r - moon).norm() - RADIUS;
            if high < REACH && out.closest.is_none_or(|c| high < c.1) {
                out.closest = Some((t, high));
            }
            let now = from(r, t).unit();
            swept += libm::acos(now.dot(last).clamp(-1.0, 1.0));
            last = now;
            // On its way out again: its path round the Moon ends here.
            if !home && high > 1.02 * REACH {
                break;
            }
            if high < 0.0 || planet.locate(r).0 < 0.0 {
                out.hits = Some(if high < 0.0 { "moon" } else { "earth" });
                break;
            }
        }
        out
    }

    /// The burn at the lowest point of a path past the Moon that makes it a circle round it.
    pub fn stay(&self, planet: &Planet, r: Vec3, v: Vec3, time_s: f64, push: Push) -> Option<Trip> {
        let (mut r, mut v, mut t) = (r, v, 0.0);
        let rel = |r: Vec3, v: Vec3, t: f64| {
            let (m, w) = self.at(time_s + t);
            (r - m, v - w)
        };
        let (d, w) = rel(r, v, 0.0);
        if d.norm() > REACH || d.dot(w) > 0.0 {
            return None;
        }
        loop {
            let (d, w) = rel(r, v, t);
            if d.norm() < RADIUS || t > 5.0 * 86400.0 {
                return None;
            }
            if d.dot(w) >= 0.0 {
                let by = w.norm() - sqrt(MU / d.norm());
                if by <= 0.0 {
                    return None;
                }
                // The engine gets lighter to push as it burns. Half of the change comes before the lowest point.
                let burn = |by: f64| {
                    let f = push.burn_share / push.m_s2;
                    if f > 0.0 { (1.0 - libm::exp(-by * f)) / push.burn_share } else { by / push.m_s2 }
                };
                return Some(Trip {
                    wait_s: (t - burn(by / 2.0)).max(0.0),
                    by_m_s: by,
                    arrive_s: t,
                    pass_m: d.norm() - RADIUS,
                });
            }
            let h = (0.01 * sqrt(d.norm().powi(3) / MU)).clamp(0.5, 600.0);
            (r, v) = self.drift(planet, r, v, time_s + t, h);
            t += h;
        }
    }
}

/// The path to come: seconds from now, the rocket and the Moon, in the frame that does not turn.
#[derive(Clone, Debug, Serialize)]
pub struct Ahead {
    pub track: Vec<(f64, Vec3, Vec3)>,
    /// Closest to the Moon: seconds from now, and height, m.
    pub closest: Option<(f64, f64)>,
    pub hits: Option<&'static str>,
}
