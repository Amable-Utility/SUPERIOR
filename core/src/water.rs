//! Water: what pushes on parts that fall into it, float in it or sink.
//!
//! Three things push. Buoyancy: the weight of the water a part takes the place of (Archimedes). Drag: like that of
//! air, with water's density. And the blow of hitting the surface: water has to be set moving at once. How much of it
//! moves along is the "added mass" of what is wet, and the blow is the speed times its growth (von Karman, "The impact
//! on seaplane floats during landing", NACA TN 321, 1929). A barrel lying flat gets pi x density x radius x speed^2
//! per metre from that at first touch, and a disc in the end takes along 4/3 x density x radius^3.
//!
//! The surface is flat: there are no waves. Water does not crumple walls here, it only loads the joints.

use crate::math::{Vec3, vec3};
use libm::{asin, sqrt};
use std::f64::consts::PI;

/// Sea water, kg/m^3.
pub const DENSITY: f64 = 1025.0;
const G: f64 = 9.80665;
/// Drag factors: a long barrel across the flow, and a flat face with an air hole behind it (0.82 for a disc).
const ACROSS: f64 = 1.1;
const FACE: f64 = 0.82;
/// Flat ends and heat shields are never quite flat, and never hit quite level: they are wet all over after so
/// much of their radius. A shield curved like that of early capsules (2.4 radii) takes 0.21.
const ROUNDED: f64 = 0.2;
/// Share of critical damping for bobbing: it makes waves, which carry the energy away. Our estimate.
const WAVES: f64 = 0.1;
/// Rings of a part, and places on each.
const RINGS: usize = 6;

/// A round part as the water sees it, in the machine's axes.
#[derive(Clone, Copy, Debug)]
pub struct Float {
    /// Lower and upper end, m.
    pub ends: [f64; 2],
    /// Radius at those ends.
    pub radii: [f64; 2],
    /// Radius that something else covers at those ends.
    pub covered: [f64; 2],
    /// How much of its room is still full of air, 0 to 1.
    pub dry: f64,
}

/// Where a part is and how it moves. `up`, `spin` and `velocity` are in the machine's axes.
#[derive(Clone, Copy, Debug)]
pub struct Motion {
    pub up: Vec3,
    /// Height of the machine's balance point above the water, and where that point is.
    pub height: f64,
    pub balance: Vec3,
    pub velocity: Vec3,
    pub spin: Vec3,
    pub mass: f64,
    pub dt: f64,
}

impl Motion {
    fn height_of(&self, p: Vec3) -> f64 {
        self.height + (p - self.balance).dot(self.up)
    }
    fn speed_of(&self, p: Vec3) -> Vec3 {
        self.velocity + self.spin.cross(p - self.balance)
    }
}

/// Share of a disc below a level line, `h` radii above its middle.
fn under(h: f64) -> f64 {
    let h = h.clamp(-1.0, 1.0);
    0.5 + (h * sqrt(1.0 - h * h) + asin(h)) / PI
}

/// Push on a part and its twist about the machine's origin, and how much of the part is wet, 0 to 1.
pub fn push(f: &Float, m: &Motion) -> (Vec3, Vec3, f64) {
    let ([low, high], [r0, r1]) = (f.ends, f.radii);
    let (mut force, mut twist) = (Vec3::ZERO, Vec3::ZERO);
    let mut add = |at: Vec3, by: Vec3| {
        force += by;
        twist += at.cross(by);
    };
    let axis = vec3(0.0, 1.0, 0.0);
    let lean = m.up.y.abs().min(1.0);
    let flat = sqrt(1.0 - lean * lean);
    // Level line across the part, and the way up as seen across it.
    let across_up = m.up - axis * m.up.y;
    let out = if flat > 1e-6 { across_up * (1.0 / flat) } else { vec3(1.0, 0.0, 0.0) };
    let side = axis.cross(out);
    let step = (high - low) / RINGS as f64;
    let (mut wet, mut all) = (0.0, 0.0);
    // Places at the surface: there it makes waves.
    let (mut line, mut lines) = ([Vec3::ZERO; 4 * RINGS], 0);
    for k in 0..RINGS {
        let share = (k as f64 + 0.5) / RINGS as f64;
        let (r, middle) = (r0 + (r1 - r0) * share, axis * (low + (high - low) * share));
        let room = PI * r * r * step;
        all += room;
        // Four places stand for each ring: their mean square distance is that of a full disc.
        let far = r / sqrt(2.0);
        for way in [out, side, -out, -side] {
            let at = middle + way * far;
            let half = step / 2.0 * lean + 0.6 * r * flat + 1e-6;
            let deep = under(-m.height_of(at) / half);
            if deep <= 0.0 {
                continue;
            }
            wet += room / 4.0 * deep;
            if deep < 1.0 {
                (line[lines], lines) = (at, lines + 1);
            }
            add(at, m.up * (DENSITY * G * room / 4.0 * deep * f.dry));
            let v = m.speed_of(at);
            let v = v - axis * v.y;
            add(at, v * (-0.5 * DENSITY * ACROSS * 2.0 * r * step / 4.0 * deep * v.norm()));
        }
        // The blow on its side: the wet strip is 2c wide, c^2 = 2rh - h^2, and pi/2 x density x c^2 moves along.
        let bottom = middle - out * r;
        let (h, v) = (-m.height_of(bottom), m.speed_of(bottom));
        let into = -v.dot(out);
        if flat > 0.05 && h > 0.0 && h < r * flat && into > 0.0 {
            let h = h / flat;
            let along = DENSITY * PI / 2.0 * (2.0 * r * h - h * h) * step;
            let grows = DENSITY * PI * (r - h) * step;
            add(bottom, out * (grows * into * into * flat / (1.0 + along * RINGS as f64 / m.mass)));
        }
    }
    // Slanted sides and open faces, met along the axis.
    let slant = |a: f64, b: f64| (a * a - b * b).max(0.0) * PI;
    let steep = (r1 - r0).abs() / ((high - low).powi(2) + (r1 - r0).powi(2)).sqrt().max(1e-9);
    let faces = [
        (low, r0, -1.0, slant(r0, f.covered[0]), slant(r1, r0)),
        (high, r1, 1.0, slant(r1, f.covered[1]), slant(r0, r1)),
    ];
    for (y, r, way, face, sides) in faces {
        let at = axis * y;
        let into = m.speed_of(at).y * way;
        if into <= 0.0 {
            continue;
        }
        let h = -m.height_of(at);
        let half = r * flat + ROUNDED * r / 2.0;
        // First wet where it dips deepest. Level, it starts when its middle touches.
        let sunk = ((h + r * flat) / (2.0 * half)).clamp(0.0, 1.0);
        let drags = 0.5
            * DENSITY
            * FACE
            * (face * sunk
                + sides
                    * steep
                    * steep
                    * under(
                        -m.height_of(axis * ((low + high) / 2.0))
                            / ((high - low) / 2.0 * lean + r * flat + 1e-6),
                    ));
        let mut by = drags * into * into;
        if sunk > 0.0 && sunk < 1.0 && face > 0.0 {
            // What moves along grows as the cube of the wet width, and that as the root of the depth.
            let whole = 4.0 / 3.0 * DENSITY * (face / PI) * sqrt(face / PI);
            let grows = whole * 1.5 * sqrt(sunk) / (2.0 * half);
            let sinks = m.speed_of(at).dot(m.up).min(0.0).abs();
            by += grows * sinks * into / (1.0 + whole * sunk * sqrt(sunk) / m.mass);
        }
        add(at, axis * (-way * by));
    }
    let wet = wet / all.max(1e-12);
    if lines > 0 {
        let r = (r0 + r1) / 2.0;
        let area = PI * r * r * lean + 2.0 * r * (high - low) * flat;
        let c = 2.0 * WAVES * sqrt(DENSITY * G * area * DENSITY * all * wet) / lines as f64;
        for at in &line[..lines] {
            add(*at, m.up * (-c * m.speed_of(*at).dot(m.up)));
        }
    }
    // It cannot take away more speed than there is.
    let most = 0.25 * m.mass * m.velocity.norm() / m.dt + 4.0 * m.mass * G + DENSITY * G * all;
    let much = force.norm();
    if much > most {
        (force, twist) = (force * (most / much), twist * (most / much));
    }
    (force, twist, wet)
}
