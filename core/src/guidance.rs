//! Steering: which way to point to stay on the drawn path, and how far to swivel the engine.
//!
//! Two loops. The outer one compares place and speed with the curve and asks for a nose direction.
//! The inner one swings the engine to turn the nose there. A rocket with a fixed engine cannot do this.

use crate::environment::Surroundings;
use crate::math::{Quat, Vec3, vec3};
use crate::path::{Curve, End};
use libm::{asin, atan2, cos, sin, sqrt};

/// How firmly it returns to the path, 1/s.
const PULL_IN: f64 = 0.16;
/// Never aim further than this from the path's own direction.
const MAX_LEAN: f64 = 0.45;
/// Limit on pressure times angle to the airflow, Pa rad. Real launchers stay near this to survive.
const AIR_LOAD: f64 = 2500.0;

#[derive(Clone, Debug)]
pub struct Guide {
    pub curve: Curve,
    progress: usize,
    /// Planet-fixed axes at the pad: straight up from the planet's centre, forwards, and to the side.
    up: Vec3,
    forward: Vec3,
    side: Vec3,
    radius: f64,
}

/// What the guide sees each step. Vectors are in the non-rotating frame.
pub struct Sight<'a> {
    pub here: &'a Surroundings,
    pub ground_m: f64,
    pub position: Vec3,
    pub velocity: Vec3,
    pub spin_of_planet: Vec3,
    /// Planet-fixed to non-rotating.
    pub turn: Quat,
    /// Thrust over mass.
    pub push: f64,
    /// Sideways lift per radian of angle to the airflow, over mass.
    pub lift: f64,
}

impl Guide {
    pub fn new(curve: Curve, foot: Vec3, east: Vec3, north: Vec3) -> Self {
        let az = curve.azimuth_deg.to_radians();
        let up = foot.unit();
        let heading = east * sin(az) + north * cos(az);
        let forward = (heading - up * heading.dot(up)).unit();
        Self { curve, progress: 0, up, forward, side: forward.cross(up), radius: foot.norm() }
    }

    /// Distance along the ground, height, and distance off to the side.
    pub fn place(&self, planet_fixed: Vec3, height: f64) -> [f64; 3] {
        let p = planet_fixed.unit();
        [
            atan2(p.dot(self.forward), p.dot(self.up)) * self.radius,
            height,
            asin(p.dot(self.side).clamp(-1.0, 1.0)) * self.radius,
        ]
    }

    /// Where the nose should point.
    pub fn aim(&mut self, s: &Sight) -> Vec3 {
        let up = s.here.compass.up;
        let side = s.turn.rotate(self.side);
        let forward = up.cross(side).unit();
        let height = s.here.altitude_m - s.ground_m;
        let [x, y, z] = self.place(s.turn.conj().rotate(s.position), height);
        let c = self.curve.nearest(&mut self.progress, [x, y]);
        let along = forward * c.along[0] + up * c.along[1];
        let normal = up * c.along[0] - forward * c.along[1];
        let miss = (y - c.at[1]) * c.along[0] - (x - c.at[0]) * c.along[1];

        let v = s.velocity - s.here.ground_velocity;
        let speed = v.dot(along);
        let level = v - up * v.dot(up);
        // Everything that bends the flight except the engine, seen from the turning ground.
        let w = s.spin_of_planet;
        let pull = s.here.gravity - w.cross(w.cross(s.position)) - w.cross(v) * 2.0
            + up * (level.dot(level) / s.position.norm());

        let closing =
            |miss: f64| (-0.35 * PULL_IN * miss).clamp(-0.2 * speed.abs() - 1.0, 0.2 * speed.abs() + 1.0);
        let want_n = c.bend * speed * speed + PULL_IN * (closing(miss) - v.dot(normal)) - pull.dot(normal);
        let want_s = PULL_IN * (closing(z) - v.dot(side)) - pull.dot(side);
        let power = (s.push + s.lift).max(0.1);
        let (mut n, mut k) = (want_n / power, want_s / power);
        let lean = sqrt(n * n + k * k);
        if lean > MAX_LEAN {
            (n, k) = (n / lean * MAX_LEAN, k / lean * MAX_LEAN);
        }
        let wish = along * sqrt(1.0 - n * n - k * k) + normal * n + side * k;

        // In thick air stay close to the airflow, or the rocket would break.
        let wind = s.velocity - s.here.air_velocity;
        let q = 0.5 * s.here.air.density_kg_m3 * wind.dot(wind);
        let limit = AIR_LOAD / q.max(1.0);
        let flow = wind.unit();
        let angle = libm::acos(wish.dot(flow).clamp(-1.0, 1.0));
        if wind.norm() > 30.0 && angle > limit {
            let off = (wish - flow * wish.dot(flow)).unit();
            return flow * cos(limit) + off * sin(limit);
        }
        wish
    }

    pub fn stop_speed(&self) -> Option<f64> {
        self.curve.stop_speed
    }

    /// Orbit wanted, near the end of the path, and as fast as a circular orbit there. The caller also
    /// checks that the whole orbit is clear of the air.
    pub fn in_orbit(&self, position: Vec3, velocity: Vec3, gravity: f64) -> bool {
        let r = position.norm();
        self.curve.end == End::Orbit
            && self.progress * 10 > self.curve.points.len() * 8
            && velocity.dot(velocity) >= gravity * r
    }
}

/// How the engine must swivel, as sideways shares of thrust in body x and z.
pub fn swivel(aim_body: Vec3, spin: Vec3, limit_deg: f64, torque_per_share: f64, inertia: f64) -> [f64; 2] {
    let limit = sin(limit_deg.to_radians());
    if torque_per_share <= 0.0 || limit <= 0.0 {
        return [0.0, 0.0];
    }
    // Turn as briskly as the engine can manage without banging against its stops.
    let authority = torque_per_share * limit / inertia;
    let w = sqrt(authority / 0.12).clamp(0.3, 2.5);
    let error = vec3(aim_body.z, 0.0, -aim_body.x);
    let size = error.norm().max(1e-12);
    let angle = atan2(size, aim_body.y);
    // Slow, steady turns: ask for at most about 6 degrees a second.
    let ask = error * (angle.min(0.16 / w) / size);
    let twist = (ask * (w * w) - spin * (1.6 * w)) * (inertia / torque_per_share);
    let (x, z) = (twist.z, -twist.x);
    let n = sqrt(x * x + z * z);
    let k = if n > limit { limit / n } else { 1.0 };
    [x * k, z * k]
}
