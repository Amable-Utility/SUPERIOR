//! The shape of the land around a launch site. The picture asks for the same heights, so what looks like a hill is one.
//!
//! The land is level near the start, rises gently further out, and is level again where the painted planet takes over.
//! Florida's coast has no hills worth the name, so it stays level.

use crate::earth::{Compass, Planet};
use crate::math::{Vec3, smoothstep};
use libm::{floor, sqrt};

/// No hill is higher than this, m.
pub const HIGHEST: f64 = 400.0;

#[derive(Clone, Copy, Debug)]
struct Hills {
    high: f64,
    /// Level up to the first, full height from the second.
    from: [f64; 2],
    /// Full height up to the first, level from the second.
    to: [f64; 2],
    /// Length of the largest hills, m.
    wide: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Land {
    foot: Vec3,
    compass: Compass,
    seed: u32,
    hills: Hills,
}

fn smooth(from: f64, to: f64, x: f64) -> f64 {
    smoothstep(((x - from) / (to - from)).clamp(0.0, 1.0))
}

fn mix(mut h: u32) -> u32 {
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}

impl Land {
    /// `None` where the land is level. The seed follows from the place, so each has its own hills, the same every time.
    pub fn around(
        planet: &Planet,
        latitude_deg: f64,
        longitude_deg: f64,
        ground_m: f64,
        surface: &str,
    ) -> Option<Self> {
        let hills = match surface {
            "desert_soil" => {
                Hills { high: 170.0, from: [1500.0, 4200.0], to: [9000.0, 14_000.0], wide: 2900.0 }
            }
            // A dry lake is as level as a table, with mountains around it.
            "dry_lakebed" => {
                Hills { high: 380.0, from: [3300.0, 7000.0], to: [10_000.0, 15_000.0], wide: 3700.0 }
            }
            _ => return None,
        };
        let foot = planet.position(latitude_deg, longitude_deg, ground_m);
        let place = |deg: f64| floor(deg * 1000.0) as i64 as u32;
        let seed = mix(place(latitude_deg).wrapping_mul(0x9e37_79b9) ^ place(longitude_deg));
        Some(Self { foot, compass: planet.locate(foot).1, seed, hills })
    }

    fn corner(&self, x: i32, z: i32, layer: u32) -> f64 {
        let h =
            mix(self.seed
                ^ mix((x as u32).wrapping_mul(0x9e37_79b9) ^ mix((z as u32).wrapping_add(layer << 24))));
        f64::from(h) / f64::from(u32::MAX)
    }

    /// Smooth ups and downs between 0 and 1.
    fn wave(&self, x: f64, z: f64, layer: u32) -> f64 {
        let (i, k) = (floor(x), floor(z));
        let soft = |f: f64| f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        let (u, w, i, k) = (soft(x - i), soft(z - k), i as i32, k as i32);
        let row = |k: i32| {
            let a = self.corner(i, k, layer);
            a + (self.corner(i + 1, k, layer) - a) * u
        };
        let a = row(k);
        a + (row(k + 1) - a) * w
    }

    /// Height above the level of the site, m, this far east and south of it.
    pub fn rise(&self, east: f64, south: f64) -> f64 {
        let (h, d) = (&self.hills, sqrt(east * east + south * south));
        if d <= h.from[0] || d >= h.to[1] {
            return 0.0;
        }
        let (x, z) = (east / h.wide, south / h.wide);
        let much = 0.6 * self.wave(x, z, 1)
            + 0.27 * self.wave(x * 2.3 + 5.2, z * 2.3 + 1.7, 2)
            + 0.13 * self.wave(x * 5.1 + 2.9, z * 5.1 + 8.3, 3);
        let ring = smooth(h.from[0], h.from[1], d) * (1.0 - smooth(h.to[0], h.to[1], d));
        // Wide valleys, rounded tops.
        h.high * ring * smooth(0.28, 0.85, much)
    }

    /// The same, for a place in the planet-fixed frame.
    pub fn rise_at(&self, position: Vec3) -> f64 {
        let p = position - self.foot;
        // The other side of the planet has the same directions.
        if p.dot(self.compass.up) < -50_000.0 {
            return 0.0;
        }
        self.rise(p.dot(self.compass.east), -p.dot(self.compass.north))
    }
}
