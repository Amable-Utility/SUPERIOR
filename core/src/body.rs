//! Rigid-body motion. The body's long axis is y, nose at +y, and it is symmetric about y.

use crate::math::{Quat, Vec3, vec3};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct State {
    /// Centre of gravity, non-rotating frame.
    pub position: Vec3,
    pub velocity: Vec3,
    /// Body frame to non-rotating frame.
    pub attitude: Quat,
    /// Spin in the body frame, rad/s.
    pub spin: Vec3,
}

#[derive(Clone, Copy, Debug)]
pub struct Inertia {
    pub mass: f64,
    /// About any axis across the body, through the centre of gravity.
    pub transverse: f64,
    /// About the long axis.
    pub axial: f64,
}

/// What acts on a body at one instant.
#[derive(Clone, Copy, Debug)]
pub struct Load {
    /// Everything except gravity, body frame, newtons.
    pub force: Vec3,
    /// About the centre of gravity, body frame.
    pub torque: Vec3,
    /// Non-rotating frame, m/s^2.
    pub gravity: Vec3,
    pub inertia: Inertia,
}

#[derive(Clone, Copy)]
struct Rate {
    velocity: Vec3,
    acceleration: Vec3,
    attitude: Quat,
    spin: Vec3,
}

fn rate(s: &State, l: &Load) -> Rate {
    let i = |v: Vec3| vec3(v.x * l.inertia.transverse, v.y * l.inertia.axial, v.z * l.inertia.transverse);
    let t = l.torque - s.spin.cross(i(s.spin));
    Rate {
        velocity: s.velocity,
        acceleration: s.attitude.rotate(l.force) * (1.0 / l.inertia.mass) + l.gravity,
        attitude: s.attitude.rate(s.spin),
        spin: vec3(t.x / l.inertia.transverse, t.y / l.inertia.axial, t.z / l.inertia.transverse),
    }
}

fn advance(s: &State, r: &Rate, dt: f64) -> State {
    State {
        position: s.position + r.velocity * dt,
        velocity: s.velocity + r.acceleration * dt,
        attitude: s.attitude + r.attitude.scale(dt),
        spin: s.spin + r.spin * dt,
    }
}

/// Most that anything may turn or settle within one Runge-Kutta step, in radians or time constants.
/// Larger steps make a fast spin lose its wobble, which real bodies do not.
const FASTEST: f64 = 0.05;
const MAX_SPLITS: f64 = 200.0;

/// Move a body forward by `dt`, splitting the step when it spins fast.
///
/// `load` gives the forces at a trial state and at a fraction (0 to 1) of the way through `dt`.
/// `settling` is the fastest rate, per second, at which those forces damp motion; 0 if gentle.
pub fn step(s: &State, dt: f64, settling: f64, mut load: impl FnMut(&State, f64) -> Load) -> State {
    // Damping stays accurate at larger steps than spin does.
    let need = (s.spin.norm() * dt / FASTEST).max(settling * dt / 0.5);
    let n = libm::ceil(need).clamp(1.0, MAX_SPLITS);
    let mut out = *s;
    let mut k = 0.0;
    while k < n {
        out = runge_kutta(&out, dt / n, |s, c| load(s, (k + c) / n));
        k += 1.0;
    }
    out
}

fn runge_kutta(s: &State, dt: f64, mut load: impl FnMut(&State, f64) -> Load) -> State {
    let a = rate(s, &load(s, 0.0));
    let s2 = advance(s, &a, dt / 2.0);
    let b = rate(&s2, &load(&s2, 0.5));
    let s3 = advance(s, &b, dt / 2.0);
    let c = rate(&s3, &load(&s3, 0.5));
    let s4 = advance(s, &c, dt);
    let d = rate(&s4, &load(&s4, 1.0));
    let mix = |f: &dyn Fn(&Rate) -> Vec3| (f(&a) + (f(&b) + f(&c)) * 2.0 + f(&d)) * (1.0 / 6.0);
    let mean = Rate {
        velocity: mix(&|r| r.velocity),
        acceleration: mix(&|r| r.acceleration),
        attitude: (a.attitude + (b.attitude + c.attitude).scale(2.0) + d.attitude).scale(1.0 / 6.0),
        spin: mix(&|r| r.spin),
    };
    let mut out = advance(s, &mean, dt);
    out.attitude = out.attitude.unit();
    out
}
