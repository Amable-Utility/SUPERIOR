//! The flight path a player draws: how high the rocket should be at each distance from the pad.
//!
//! `estimate` works out a sensible first path for a given rocket. The player then drags its points.
//! `Curve` turns the points into the smooth line that the screen shows and the rocket follows.

use crate::environment::Environment;
use crate::math::interp;
use crate::propulsion::{Class, Engine, Kind};
use crate::rocket::Rocket;
use crate::sides::Side;
use crate::world::LaunchPad;
use core::f64::consts::PI;
use libm::{asin, atan, cos, exp, log, sin, sqrt, tan};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Path {
    /// Compass direction to fly in. 90 is east.
    pub azimuth_deg: f64,
    /// (distance along the ground, height above the pad), m. Starts at the pad.
    pub points: Vec<[f64; 2]>,
    #[serde(default)]
    pub end: End,
    /// Stop the engines at this speed over the ground, m/s, even with propellant left.
    #[serde(default)]
    pub stop_speed_m_s: Option<f64>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum End {
    /// Burn everything, then coast.
    #[default]
    Coast,
    /// Level off at the last point and stop the engines once fast enough to stay in orbit.
    Orbit,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct CurvePoint {
    pub at: [f64; 2],
    /// Direction of travel, unit length.
    pub along: [f64; 2],
    /// Turn rate per metre, positive when bending upwards.
    pub bend: f64,
}

#[derive(Clone, Debug)]
pub struct Curve {
    pub points: Vec<CurvePoint>,
    pub azimuth_deg: f64,
    pub end: End,
    pub stop_speed: Option<f64>,
}

const STEPS: usize = 40;

impl Path {
    /// Problems in plain words. Empty means it can be flown.
    pub fn check(&self) -> Vec<String> {
        let p = &self.points;
        let mut out = vec![];
        if !self.azimuth_deg.is_finite() || p.iter().flatten().any(|v| !v.is_finite()) {
            return vec!["the path has a number that is not a number".into()];
        }
        if p.len() < 2 {
            return vec!["the path needs at least two points".into()];
        }
        if p.len() > 200 {
            return vec!["the path has too many points".into()];
        }
        if p[0] != [0.0, 0.0] {
            out.push("the path must start at the pad".into());
        }
        if p.windows(2).any(|w| dist(w[0], w[1]) < 1.0) {
            out.push("two points of the path are in the same place".into());
        }
        if p[1..].iter().any(|a| a[1] <= 0.0) {
            out.push("the path goes below the ground".into());
        }
        if self.stop_speed_m_s.is_some_and(|v| v.is_nan() || v <= 0.0) {
            out.push("the engine stop speed must be above zero".into());
        }
        out
    }

    /// Smooth line through every point (Catmull-Rom, spaced by distance so it never loops).
    pub fn curve(&self) -> Result<Curve, String> {
        if let Some(e) = self.check().into_iter().next() {
            return Err(e);
        }
        let p = &self.points;
        let n = p.len();
        // Knots by the square root of distance: the "centripetal" form.
        let mut knot = vec![0.0];
        for w in p.windows(2) {
            knot.push(knot[knot.len() - 1] + sqrt(dist(w[0], w[1])));
        }
        let slope = |i: usize| -> [f64; 2] {
            let gap = |a: usize, b: usize| {
                let k = 1.0 / (knot[b] - knot[a]);
                [(p[b][0] - p[a][0]) * k, (p[b][1] - p[a][1]) * k]
            };
            if i == 0 {
                // A rocket leaves the pad straight up.
                let g = gap(0, 1);
                return [0.0, norm(g)];
            }
            if i == n - 1 {
                let g = gap(n - 2, n - 1);
                return if self.end == End::Orbit { [norm(g), 0.0] } else { g };
            }
            let (a, b, c) = (gap(i - 1, i), gap(i, i + 1), gap(i - 1, i + 1));
            [a[0] + b[0] - c[0], a[1] + b[1] - c[1]]
        };
        let mut points: Vec<CurvePoint> = vec![];
        for i in 0..n - 1 {
            let h = knot[i + 1] - knot[i];
            let (m0, m1) = (slope(i), slope(i + 1));
            let last = if i == n - 2 { STEPS } else { STEPS - 1 };
            for j in 0..=last {
                let u = j as f64 / STEPS as f64;
                let (u2, u3) = (u * u, u * u * u);
                let mix = |a: f64, b: f64, c: f64, d: f64, k: usize| {
                    a * p[i][k] + b * h * m0[k] + c * p[i + 1][k] + d * h * m1[k]
                };
                let at =
                    |k| mix(2.0 * u3 - 3.0 * u2 + 1.0, u3 - 2.0 * u2 + u, 3.0 * u2 - 2.0 * u3, u3 - u2, k);
                let d1 = |k| {
                    mix(
                        6.0 * u2 - 6.0 * u,
                        3.0 * u2 - 4.0 * u + 1.0,
                        6.0 * u - 6.0 * u2,
                        3.0 * u2 - 2.0 * u,
                        k,
                    )
                };
                let d2 = |k| mix(12.0 * u - 6.0, 6.0 * u - 4.0, 6.0 - 12.0 * u, 6.0 * u - 2.0, k);
                let (v, a) = ([d1(0), d1(1)], [d2(0), d2(1)]);
                let speed = norm(v).max(1e-9);
                points.push(CurvePoint {
                    at: [at(0), at(1)],
                    along: [v[0] / speed, v[1] / speed],
                    bend: (v[0] * a[1] - v[1] * a[0]) / (speed * speed * speed),
                });
            }
        }
        Ok(Curve { points, azimuth_deg: self.azimuth_deg, end: self.end, stop_speed: self.stop_speed_m_s })
    }
}

impl Curve {
    /// Nearest place on the curve, never going back. `from` remembers how far along it is.
    pub fn nearest(&self, from: &mut usize, at: [f64; 2]) -> CurvePoint {
        let p = &self.points;
        while *from + 1 < p.len() && dist(p[*from + 1].at, at) <= dist(p[*from].at, at) {
            *from += 1;
        }
        let here = p[*from];
        let ahead = (at[0] - here.at[0]) * here.along[0] + (at[1] - here.at[1]) * here.along[1];
        if *from + 1 == p.len() {
            // Past the end: carry on in a straight line.
            let on = [here.at[0] + ahead * here.along[0], here.at[1] + ahead * here.along[1]];
            return CurvePoint { at: on, along: here.along, bend: 0.0 };
        }
        // Slide between samples, so steering does not step from one to the next.
        let next = if ahead >= 0.0 || *from == 0 { p[*from + 1] } else { p[*from - 1] };
        let gap = dist(next.at, here.at);
        let k = (ahead.abs() / gap.max(1e-9)).min(1.0);
        let mix = |a: f64, b: f64| a + (b - a) * k;
        let along = [mix(here.along[0], next.along[0]), mix(here.along[1], next.along[1])];
        let l = norm(along);
        CurvePoint {
            at: [mix(here.at[0], next.at[0]), mix(here.at[1], next.at[1])],
            along: [along[0] / l, along[1] / l],
            bend: mix(here.bend, next.bend),
        }
    }
}

fn norm(a: [f64; 2]) -> f64 {
    sqrt(a[0] * a[0] + a[1] * a[1])
}

fn dist(a: [f64; 2], b: [f64; 2]) -> f64 {
    norm([a[0] - b[0], a[1] - b[1]])
}

// ---- the estimate ----

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "aim", rename_all = "snake_case")]
pub enum Goal {
    /// Circular orbit this high.
    Orbit { height_m: f64 },
    /// Coast up to this height and fall back. With a stop speed the engines cut off there.
    Height {
        height_m: f64,
        #[serde(default)]
        stop_speed_m_s: Option<f64>,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct Estimate {
    pub path: Path,
    /// False when the rocket cannot get there. The path is then the best it can do.
    pub reaches: bool,
    pub apogee_m: f64,
    /// Horizontal distance flown by the time it falls back to pad height. 0 in orbit.
    pub range_m: f64,
    pub engine_stop_s: f64,
    /// Speed still in the tanks at the end, m/s.
    pub spare_delta_v_m_s: f64,
    /// (time, height, speed over the ground, felt g) along the powered flight.
    pub track: Vec<[f64; 4]>,
}

/// One state of the simple planar flight: angle around the planet, radius and inertial speeds.
#[derive(Clone, Copy)]
struct Flat {
    turn: f64,
    radius: f64,
    across: f64,
    up: f64,
}

struct Planner<'a> {
    rocket: &'a Rocket,
    env: &'a Environment,
    ground_r: f64,
    /// Speed of the ground in the direction of flight.
    ground_speed: f64,
    mu: f64,
    limit_g: Option<f64>,
    staging_delay: f64,
    stop_speed: Option<f64>,
}

struct Flown {
    points: Vec<[f64; 2]>,
    track: Vec<[f64; 4]>,
    end: Flat,
    time: f64,
    /// Propellant left in the last stage used, and how many stages remain.
    spare: f64,
    arrived: bool,
}

enum Steer {
    /// Point along the airflow all the way.
    Follow,
    /// After the first stage: tan(pitch) = a - b t.
    Tangent { a: f64, b: f64 },
}

const STEP: f64 = 0.25;
/// The turn starts once it climbs this fast, m/s.
const TILT_SPEED: f64 = 50.0;

impl Planner<'_> {
    fn circular(&self, r: f64) -> f64 {
        sqrt(self.mu / r)
    }

    /// Fly a point mass: straight up, a small tilt, then follow the wind of its own motion.
    fn fly(&self, tilt: f64, steer: &Steer, orbit: bool, record: bool) -> Flown {
        let k = self.rocket;
        let full = k.full_tanks();
        let mut left = full.clone();
        let mut s = Flat { turn: 0.0, radius: self.ground_r, across: self.ground_speed, up: 0.0 };
        let (mut t, mut tilted) = (0.0, false);
        let mut out =
            Flown { points: vec![[0.0, 0.0]], track: vec![], end: s, time: 0.0, spare: 0.0, arrived: false };
        let count = k.stages.len();
        let mut upper_start = None;
        for i in (0..count).rev() {
            let e: &Engine = &k.stages[i].engine;
            if e.class() == Class::None || (e.class() == Class::Electric) {
                break;
            }
            let mut rocket_mass = k.mass(0..i + 1, &left).mass;
            if i + 1 < count {
                rocket_mass -= k.escape_tower.map_or(0.0, |l| l.mass);
                upper_start.get_or_insert(t);
            }
            let area = k.frontal_area(0..i + 1);
            // Boosters light with the first stage, run beside it and drop off when they are empty.
            let mut beside: Vec<&Side> = if i + 1 == count { k.sides.iter().collect() } else { vec![] };
            let pods: f64 = beside.iter().filter(|s| !s.pushes()).map(|s| s.set_mass(0.0)).sum();
            let boosters: f64 = beside.iter().filter(|s| s.pushes()).map(|s| s.set_mass(0.0)).sum();
            let dry = rocket_mass - full[i] - boosters - pods;
            let reserve = full[i] * e.residual;
            let (mut burn, mut engines) = (0.0, f64::from(e.count));
            let coast = if i + 1 < count { self.staging_delay } else { 0.0 };
            let mut waited = 0.0;
            loop {
                let solid = matches!(e.kind, Kind::Solid { .. });
                let empty = if solid { burn >= e.burn_time() } else { left[i] <= reserve };
                beside.retain(|s| !s.pushes() || burn < s.burn_time());
                if waited >= coast && empty && !beside.iter().any(|s| s.pushes()) {
                    break;
                }
                let lit = waited >= coast && !empty;
                let pushing: f64 = beside.iter().map(|s| s.set_mass(burn)).sum();
                // Direction of flight through the air decides where the nose points.
                let air_speed = s.across - self.ground_speed * s.radius / self.ground_r;
                let v = sqrt(air_speed * air_speed + s.up * s.up);
                let height = s.radius - self.ground_r;
                if !tilted && height > 1.5 * k.length && v > TILT_SPEED {
                    tilted = true;
                    s.across = self.ground_speed * s.radius / self.ground_r + s.up * tan(tilt);
                }
                let mass = dry + left[i] + pushing;
                let direction = |s: &Flat, time: f64| -> [f64; 2] {
                    let a = s.across - self.ground_speed * s.radius / self.ground_r;
                    match (steer, upper_start) {
                        (Steer::Tangent { a, b }, Some(t0)) => {
                            let p = atan(a - b * (time - t0));
                            [cos(p), sin(p)]
                        }
                        _ if !tilted => [0.0, 1.0],
                        _ => {
                            let n = sqrt(a * a + s.up * s.up).max(1e-9);
                            [a / n, s.up / n]
                        }
                    }
                };
                let mut felt = 0.0;
                let mut pull = |s: &Flat, time: f64| -> [f64; 2] {
                    let air = self.env.air(s.radius - self.ground_r + self.env.ground_m);
                    let a = s.across - self.ground_speed * s.radius / self.ground_r;
                    let speed = sqrt(a * a + s.up * s.up);
                    let push = if lit { engines * e.thrust(burn, 1.0, air.pressure_pa) } else { 0.0 }
                        + beside.iter().map(|s| s.thrust(burn, air.pressure_pa)).sum::<f64>();
                    let mach = air.mach(speed);
                    let jets = if lit { crate::drag::filled(&k, &(0..i + 1), engines, mach) } else { 0.0 };
                    let drag = 0.5
                        * air.density_kg_m3
                        * speed
                        * (area * k.drag_coefficient(&(0..i + 1), mach) - jets
                            + beside.iter().map(|s| s.drag_area(mach) - s.filled(mach)).sum::<f64>());
                    let d = direction(s, time);
                    felt = (push - drag * speed).abs() / mass;
                    let mut up = (push * d[1] - drag * s.up) / mass - self.mu / (s.radius * s.radius)
                        + s.across * s.across / s.radius;
                    if s.radius <= self.ground_r && up < 0.0 {
                        up = 0.0;
                    }
                    [(push * d[0] - drag * a) / mass - s.across * s.up / s.radius, up]
                };
                let before = (s, left[i]);
                let a1 = pull(&s, t);
                let half = STEP / 2.0;
                let mid = Flat {
                    turn: s.turn + s.across / s.radius * half,
                    radius: s.radius + s.up * half,
                    across: s.across + a1[0] * half,
                    up: s.up + a1[1] * half,
                };
                let a2 = pull(&mid, t + half);
                s = Flat {
                    turn: s.turn + mid.across / mid.radius * STEP,
                    radius: s.radius + mid.up * STEP,
                    across: s.across + a2[0] * STEP,
                    up: s.up + a2[1] * STEP,
                };
                if s.radius < self.ground_r - 1.0 {
                    out.end = s;
                    out.time = t;
                    return out;
                }
                t += STEP;
                if lit {
                    burn += STEP;
                    left[i] = if solid {
                        full[i] * (1.0 - e.burnt_share(burn))
                    } else {
                        left[i] - engines * e.flow_at(burn - STEP / 2.0, 1.0) * STEP
                    };
                    if e.count % 2 == 1
                        && e.count > 1
                        && engines == f64::from(e.count)
                        && self.limit_g.is_some_and(|g| felt > g * 9.80665)
                    {
                        engines -= 1.0;
                    }
                } else if waited >= coast {
                    burn += STEP;
                } else {
                    waited += STEP;
                }
                if record {
                    // The ground turns underneath, so the path is drawn relative to it.
                    let x = s.turn * self.ground_r - self.ground_speed * t;
                    let v = s.across - self.ground_speed * s.radius / self.ground_r;
                    out.points.push([x, s.radius - self.ground_r]);
                    out.track.push([t, s.radius - self.ground_r, sqrt(v * v + s.up * s.up), felt / 9.80665]);
                }
                let v = s.across - self.ground_speed * s.radius / self.ground_r;
                if !solid && self.stop_speed.is_some_and(|x| v * v + s.up * s.up >= x * x) {
                    out.end = s;
                    out.time = t;
                    return out;
                }
                let over = s.across - self.circular(s.radius);
                if orbit && upper_start.is_some() && over >= 0.0 {
                    // Go back to the exact moment within this step. Without this the end jumps about as the
                    // steering changes, and the search for the right steering loses its way.
                    let short = self.circular(before.0.radius) - before.0.across;
                    let k = (short / (short + over).max(1e-9)).clamp(0.0, 1.0);
                    let mix = |a: f64, b: f64| a + (b - a) * k;
                    s = Flat {
                        turn: mix(before.0.turn, s.turn),
                        radius: mix(before.0.radius, s.radius),
                        across: mix(before.0.across, s.across),
                        up: mix(before.0.up, s.up),
                    };
                    t -= STEP * (1.0 - k);
                    let m = dry + mix(before.1, left[i]);
                    out.spare = e.exhaust_speed() * log(m / (dry + reserve));
                    out.arrived = true;
                    out.end = s;
                    out.time = t;
                    return out;
                }
            }
        }
        out.end = s;
        out.time = t;
        out
    }

    /// Highest point of the coast after the engines stop, and where it comes down.
    fn coast(&self, f: &Flown) -> (f64, f64) {
        let s = f.end;
        let energy = (s.across * s.across + s.up * s.up) / 2.0 - self.mu / s.radius;
        let h = s.across * s.radius;
        if energy >= 0.0 {
            return (f64::INFINITY, 0.0);
        }
        let a = -self.mu / (2.0 * energy);
        let e = sqrt((1.0 - h * h / (self.mu * a)).max(0.0));
        let top = a * (1.0 + e) - self.ground_r;
        if s.up <= 0.0 {
            return (s.radius - self.ground_r, 0.0);
        }
        // Angle flown from here to the ground on the far side of the top.
        let p = h * h / self.mu;
        let angle = |r: f64| libm::acos(((p / r - 1.0) / e).clamp(-1.0, 1.0));
        let turn = 2.0 * PI - angle(s.radius) - angle(self.ground_r);
        let time = |r: f64| {
            let big_e = libm::acos(((1.0 - r / a) / e).clamp(-1.0, 1.0));
            (big_e - e * sin(big_e)) * sqrt(a * a * a / self.mu)
        };
        let whole = 2.0 * PI * sqrt(a * a * a / self.mu);
        let lasted = whole - time(s.radius) - time(self.ground_r);
        let range = (s.turn + turn) * self.ground_r - self.ground_speed * (f.time + lasted);
        (top, range)
    }

    /// Find the upper stages' pitch law that arrives level at the right height.
    fn aim(&self, tilt: f64, height: f64, guess: (f64, f64)) -> Option<(Flown, (f64, f64))> {
        let miss = |a: f64, b: f64| {
            let f = self.fly(tilt, &Steer::Tangent { a, b }, true, false);
            (f.end.radius - self.ground_r - height, f.end.up, f)
        };
        let (mut a, mut b) = guess;
        for _ in 0..24 {
            let (h, v, f) = miss(a, b);
            if h.abs() < 60.0 && v.abs() < 1.0 {
                return f.arrived.then_some((f, (a, b)));
            }
            let (da, db) = (1e-4, 1e-7);
            let (ha, va, _) = miss(a + da, b);
            let (hb, vb, _) = miss(a, b + db);
            let (j11, j12, j21, j22) = ((ha - h) / da, (hb - h) / db, (va - v) / da, (vb - v) / db);
            let det = j11 * j22 - j12 * j21;
            if det.abs() < 1e-12 || !det.is_finite() {
                return None;
            }
            // Long jumps overshoot: this is a strongly curved problem.
            let step_a = ((j22 * h - j12 * v) / det).clamp(-0.25, 0.25);
            let step_b = ((j11 * v - j21 * h) / det).clamp(-8e-4, 8e-4);
            a = (a - step_a).clamp(-3.0, 5.0);
            b = (b - step_b).clamp(-0.02, 0.03);
        }
        None
    }
}

type Found = (f64, Flown, (f64, f64));

impl Planner<'_> {
    /// Walk from one path that arrives to the best one near it. The first find can be a wild one, far up and
    /// back down again. Small steps matter: the right pitch law changes quickly with the tilt, and each
    /// step starts from the last one's.
    fn climb(&self, start: Found, height: f64) -> Found {
        let mut best = start;
        let mut step = 0.1;
        // How the law changed over the last step, per unit of log tilt.
        let mut trend = (0.0, 0.0);
        for _ in 0..60 {
            let (tilt, now, law) = &best;
            let next = [step, -step].into_iter().find_map(|d: f64| {
                let guess = (law.0 + trend.0 * d, law.1 + trend.1 * d);
                let to = tilt * exp(d);
                let (f, l) = self.aim(to, height, guess).or_else(|| self.aim(to, height, *law))?;
                (f.spare > now.spare).then_some((d, (to, f, l)))
            });
            if let Some((d, better)) = next {
                trend = ((better.2.0 - law.0) / d, (better.2.1 - law.1) / d);
                // Keep going the same way first.
                step = d;
                best = better;
            } else if step.abs() > 0.01 {
                step /= 2.0;
            } else {
                break;
            }
        }
        best
    }
}

/// Work out a first flight path. It ignores wind and the small out-of-plane effects.
pub fn estimate(
    rocket: &Rocket,
    env: &Environment,
    pad: &LaunchPad,
    azimuth_deg: f64,
    goal: Goal,
    limit_g: Option<f64>,
) -> Result<Estimate, String> {
    let foot = env.planet.position(pad.latitude_deg, pad.longitude_deg, env.ground_m);
    let compass = env.planet.locate(foot).1;
    let r = foot.norm();
    let az = azimuth_deg.to_radians();
    let heading = compass.to_planet([sin(az), cos(az), 0.0]);
    let first = &rocket.stages[rocket.stages.len() - 1].engine;
    let push = f64::from(first.count) * first.settled(env.at(foot).air.pressure_pa)
        + rocket.sides.iter().map(|s| s.settled(env.at(foot).air.pressure_pa)).sum::<f64>();
    let twr = push / (rocket.mass(0..rocket.stages.len(), &rocket.full_tanks()).mass * 9.80665);
    if twr <= 1.0 {
        return Err(format!("it is too heavy to lift off: thrust is only {:.0}% of its weight", twr * 100.0));
    }
    let plan = Planner {
        rocket,
        env,
        ground_r: r,
        ground_speed: env.spin().cross(foot).dot(heading),
        mu: env.planet.gravity(foot).norm() * r * r,
        limit_g,
        staging_delay: 0.5,
        stop_speed: if let Goal::Height { stop_speed_m_s, .. } = goal { stop_speed_m_s } else { None },
    };
    match goal {
        Goal::Orbit { height_m } => {
            // Try many tilts until one gets there at all, then move to the one that leaves most in the tanks.
            let first = (0..56).find_map(|i| {
                let tilt = (0.1 * exp(f64::from(i) * 0.1)).to_radians();
                plan.aim(tilt, height_m, (0.35, 6e-4)).map(|(f, law)| (tilt, f, law))
            });
            let best = first.map(|start| plan.climb(start, height_m));
            match best {
                Some((tilt, _, (a, b))) => {
                    let f = plan.fly(tilt, &Steer::Tangent { a, b }, true, true);
                    let mut path = thin(&f.points, azimuth_deg, End::Orbit, None);
                    if let Some(p) = path.points.last_mut() {
                        p[1] = height_m;
                    }
                    Ok(Estimate {
                        path,
                        reaches: true,
                        apogee_m: height_m,
                        range_m: 0.0,
                        engine_stop_s: f.time,
                        spare_delta_v_m_s: f.spare,
                        track: every(&f.track),
                    })
                }
                None => {
                    let mut e = to_height(&plan, azimuth_deg, height_m);
                    e.reaches = false;
                    Ok(e)
                }
            }
        }
        Goal::Height { height_m, .. } => Ok(to_height(&plan, azimuth_deg, height_m)),
    }
}

fn to_height(plan: &Planner, azimuth_deg: f64, height: f64) -> Estimate {
    let top = |tilt: f64| plan.coast(&plan.fly(tilt, &Steer::Follow, false, false)).0;
    // More tilt means less height.
    let (mut low, mut high) = (0.02_f64.to_radians(), 40.0_f64.to_radians());
    let reaches = top(low) >= height;
    if reaches {
        for _ in 0..40 {
            let mid = (low + high) / 2.0;
            if top(mid) >= height { low = mid } else { high = mid }
        }
    }
    let f = plan.fly(low, &Steer::Follow, false, true);
    let (apogee_m, range_m) = plan.coast(&f);
    Estimate {
        path: thin(&f.points, azimuth_deg, End::Coast, plan.stop_speed),
        reaches,
        apogee_m,
        range_m,
        engine_stop_s: f.time,
        spare_delta_v_m_s: 0.0,
        track: every(&f.track),
    }
}

/// At most 240 samples, for drawing.
fn every(track: &[[f64; 4]]) -> Vec<[f64; 4]> {
    let n = track.len().div_ceil(240).max(1);
    let mut out: Vec<_> = track.iter().step_by(n).copied().collect();
    out.extend(track.last());
    out
}

/// Keep the few points that matter, so a person can drag them, while the curve still fits.
fn thin(all: &[[f64; 2]], azimuth_deg: f64, end: End, stop_speed_m_s: Option<f64>) -> Path {
    let high = all.iter().map(|p| p[1]).fold(1.0, f64::max);
    let start = all.iter().position(|p| p[1] > 0.004 * high).unwrap_or(1).max(1);
    let mut keep = vec![0, start, all.len() - 1];
    let path = |keep: &[usize]| Path {
        azimuth_deg,
        points: keep.iter().map(|&i| all[i]).collect(),
        end,
        stop_speed_m_s,
    };
    while keep.len() < 14 {
        let Ok(curve) = path(&keep).curve() else { break };
        let mut table: Vec<(f64, f64)> = vec![];
        for p in &curve.points {
            if table.last().is_none_or(|l| p.at[0] > l.0) {
                table.push((p.at[0], p.at[1]));
            }
        }
        // Add the point that the smooth curve misses by most.
        let miss = |i: usize| (interp(&table, all[i][0]) - all[i][1]).abs();
        let worst = (start..all.len()).max_by(|&a, &b| miss(a).total_cmp(&miss(b)));
        let Some(w) = worst.filter(|&w| miss(w) > 0.0008 * high && !keep.contains(&w)) else { break };
        keep.push(w);
        keep.sort_unstable();
    }
    path(&keep)
}

/// Compass direction to launch in for an orbit of this tilt, and the least tilt the site allows.
pub fn azimuth_for(inclination_deg: f64, latitude_deg: f64) -> f64 {
    let c = cos(inclination_deg.to_radians()) / cos(latitude_deg.to_radians());
    asin(c.clamp(-1.0, 1.0)).to_degrees()
}
