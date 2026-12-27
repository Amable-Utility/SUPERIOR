//! Vectors and quaternions. Only exact operations and `libm`, so every platform agrees.

use core::ops::{Add, AddAssign, Mul, Neg, Sub};
use libm::sqrt;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub const fn vec3(x: f64, y: f64, z: f64) -> Vec3 {
    Vec3 { x, y, z }
}

impl Vec3 {
    pub const ZERO: Self = vec3(0.0, 0.0, 0.0);

    pub fn dot(self, o: Self) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn cross(self, o: Self) -> Self {
        vec3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    }

    pub fn norm(self) -> f64 {
        sqrt(self.dot(self))
    }

    /// Unit vector, or zero if this is zero.
    pub fn unit(self) -> Self {
        let n = self.norm();
        if n > 0.0 { self * (1.0 / n) } else { Self::ZERO }
    }
}

impl Add for Vec3 {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        vec3(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl AddAssign for Vec3 {
    fn add_assign(&mut self, o: Self) {
        *self = *self + o;
    }
}

impl Sub for Vec3 {
    type Output = Self;
    fn sub(self, o: Self) -> Self {
        vec3(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

impl Neg for Vec3 {
    type Output = Self;
    fn neg(self) -> Self {
        self * -1.0
    }
}

impl Mul<f64> for Vec3 {
    type Output = Self;
    fn mul(self, k: f64) -> Self {
        vec3(self.x * k, self.y * k, self.z * k)
    }
}

/// Rotation from one frame to another. `a * b` applies `b` first.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Quat {
    pub w: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Quat {
    pub const IDENTITY: Self = Self { w: 1.0, x: 0.0, y: 0.0, z: 0.0 };

    /// The rotation that carries the x, y and z axes onto three perpendicular unit vectors.
    pub fn from_axes(a: Vec3, b: Vec3, c: Vec3) -> Self {
        let trace = a.x + b.y + c.z;
        let q = if trace > 0.0 {
            Self { w: trace + 1.0, x: b.z - c.y, y: c.x - a.z, z: a.y - b.x }
        } else if a.x >= b.y && a.x >= c.z {
            Self { w: b.z - c.y, x: 1.0 + a.x - b.y - c.z, y: a.y + b.x, z: c.x + a.z }
        } else if b.y >= c.z {
            Self { w: c.x - a.z, x: a.y + b.x, y: 1.0 + b.y - a.x - c.z, z: b.z + c.y }
        } else {
            Self { w: a.y - b.x, x: c.x + a.z, y: b.z + c.y, z: 1.0 + c.z - a.x - b.y }
        };
        q.unit()
    }

    pub fn about_z(angle: f64) -> Self {
        Self { w: libm::cos(angle / 2.0), x: 0.0, y: 0.0, z: libm::sin(angle / 2.0) }
    }

    /// `axis` must have length 1.
    pub fn about(axis: Vec3, angle: f64) -> Self {
        let s = libm::sin(angle / 2.0);
        Self { w: libm::cos(angle / 2.0), x: axis.x * s, y: axis.y * s, z: axis.z * s }
    }

    pub fn conj(self) -> Self {
        Self { w: self.w, x: -self.x, y: -self.y, z: -self.z }
    }

    pub fn unit(self) -> Self {
        let n = sqrt(self.w * self.w + self.x * self.x + self.y * self.y + self.z * self.z);
        self.scale(1.0 / n)
    }

    pub fn rotate(self, v: Vec3) -> Vec3 {
        let u = vec3(self.x, self.y, self.z);
        let t = u.cross(v) * 2.0;
        v + t * self.w + u.cross(t)
    }

    /// Rate of change of this attitude for a spin given in the body frame.
    pub fn rate(self, w: Vec3) -> Self {
        (self * Self { w: 0.0, x: w.x, y: w.y, z: w.z }).scale(0.5)
    }

    pub fn scale(self, k: f64) -> Self {
        Self { w: self.w * k, x: self.x * k, y: self.y * k, z: self.z * k }
    }
}

impl Add for Quat {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        Self { w: self.w + o.w, x: self.x + o.x, y: self.y + o.y, z: self.z + o.z }
    }
}

impl Mul for Quat {
    type Output = Self;
    fn mul(self, o: Self) -> Self {
        Self {
            w: self.w * o.w - self.x * o.x - self.y * o.y - self.z * o.z,
            x: self.w * o.x + self.x * o.w + self.y * o.z - self.z * o.y,
            y: self.w * o.y - self.x * o.z + self.y * o.w + self.z * o.x,
            z: self.w * o.z + self.x * o.y - self.y * o.x + self.z * o.w,
        }
    }
}

/// Straight-line lookup in a sorted table, holding the end values outside it.
pub fn interp(table: &[(f64, f64)], x: f64) -> f64 {
    let i = table.partition_point(|p| p.0 <= x);
    if i == 0 {
        return table[0].1;
    }
    if i == table.len() {
        return table[i - 1].1;
    }
    let (a, b) = (table[i - 1], table[i]);
    a.1 + (b.1 - a.1) * (x - a.0) / (b.0 - a.0)
}

pub fn smoothstep(x: f64) -> f64 {
    let s = x.clamp(0.0, 1.0);
    s * s * (3.0 - 2.0 * s)
}
