//! Rigid-body motion. A rocket's long axis is y, nose at +y, and it is symmetric about y.
//! Other bodies give their full `Tensor`.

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

/// How a body's mass is spread out. All in the body frame, about the centre of gravity.
pub trait Mass {
    fn mass(&self) -> f64;
    /// Turning momentum at this spin.
    fn momentum(&self, spin: Vec3) -> Vec3;
    /// How fast the spin changes under this torque.
    fn yields(&self, torque: Vec3) -> Vec3;
}

impl Mass for Inertia {
    fn mass(&self) -> f64 {
        self.mass
    }
    fn momentum(&self, v: Vec3) -> Vec3 {
        vec3(v.x * self.transverse, v.y * self.axial, v.z * self.transverse)
    }
    fn yields(&self, t: Vec3) -> Vec3 {
        vec3(t.x / self.transverse, t.y / self.axial, t.z / self.transverse)
    }
}

/// A body of any shape, such as a drone with its battery off to one side.
#[derive(Clone, Copy, Debug)]
pub struct Tensor {
    mass: f64,
    /// Symmetric, by rows.
    rows: [Vec3; 3],
    inverse: [Vec3; 3],
}

impl Tensor {
    /// `rows` must belong to a real body, so that it can be inverted.
    pub fn new(mass: f64, rows: [Vec3; 3]) -> Self {
        let [a, b, c] = rows;
        let k = 1.0 / a.dot(b.cross(c));
        // The matrix is symmetric, so its inverse is too, and rows and columns are the same.
        Self { mass, rows, inverse: [b.cross(c) * k, c.cross(a) * k, a.cross(b) * k] }
    }
    /// Turning inertia about x, y and z.
    pub fn diagonal(&self) -> Vec3 {
        vec3(self.rows[0].x, self.rows[1].y, self.rows[2].z)
    }
}

impl Mass for Tensor {
    fn mass(&self) -> f64 {
        self.mass
    }
    fn momentum(&self, v: Vec3) -> Vec3 {
        vec3(self.rows[0].dot(v), self.rows[1].dot(v), self.rows[2].dot(v))
    }
    fn yields(&self, t: Vec3) -> Vec3 {
        vec3(self.inverse[0].dot(t), self.inverse[1].dot(t), self.inverse[2].dot(t))
    }
}

/// What acts on a body at one instant.
#[derive(Clone, Copy, Debug)]
pub struct Load<M = Inertia> {
    /// Everything except gravity, body frame, newtons.
    pub force: Vec3,
    /// About the centre of gravity, body frame.
    pub torque: Vec3,
    /// Non-rotating frame, m/s^2.
    pub gravity: Vec3,
    pub inertia: M,
}

#[derive(Clone, Copy)]
struct Rate {
    velocity: Vec3,
    acceleration: Vec3,
    attitude: Quat,
    spin: Vec3,
}

fn rate<M: Mass>(s: &State, l: &Load<M>) -> Rate {
    let t = l.torque - s.spin.cross(l.inertia.momentum(s.spin));
    Rate {
        velocity: s.velocity,
        acceleration: s.attitude.rotate(l.force) * (1.0 / l.inertia.mass()) + l.gravity,
        attitude: s.attitude.rate(s.spin),
        spin: l.inertia.yields(t),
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
pub fn step<M: Mass>(
    s: &State,
    dt: f64,
    settling: f64,
    mut load: impl FnMut(&State, f64) -> Load<M>,
) -> State {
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

fn runge_kutta<M: Mass>(s: &State, dt: f64, mut load: impl FnMut(&State, f64) -> Load<M>) -> State {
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
