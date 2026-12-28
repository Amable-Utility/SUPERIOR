//! Planet shape, spin and gravity. Positions are planet-fixed (ECEF) unless named otherwise.

use crate::math::{Vec3, vec3};
use libm::{atan2, cos, sin, sqrt};
use serde::Deserialize;

const EARTH_JSON: &str = include_str!("../../assets/environment/earth.json");

#[derive(Clone, Debug)]
pub struct Planet {
    mu: f64,
    radius: f64,
    /// 1 - flattening.
    squash: f64,
    e2: f64,
    /// J2 to J6.
    j: [f64; 5],
    pub spin_rad_s: f64,
}

/// Local directions on the ground.
#[derive(Clone, Copy, Debug)]
pub struct Compass {
    pub east: Vec3,
    pub north: Vec3,
    pub up: Vec3,
}

impl Compass {
    pub fn to_planet(&self, enu: [f64; 3]) -> Vec3 {
        self.east * enu[0] + self.north * enu[1] + self.up * enu[2]
    }
}

impl Planet {
    pub fn earth() -> Self {
        Self::from_json(EARTH_JSON).expect("bundled planet data is valid")
    }

    pub fn from_json(text: &str) -> Result<Self, String> {
        let f: File = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let squash = 1.0 - 1.0 / f.inverse_flattening;
        let j = &f.zonal_harmonics;
        Ok(Self {
            mu: f.mu_m3_s2,
            radius: f.equatorial_radius_m,
            squash,
            e2: 1.0 - squash * squash,
            j: [j.j2, j.j3, j.j4, j.j5, j.j6],
            spin_rad_s: f.rotation_rad_s,
        })
    }

    /// Gravity times mass.
    pub fn mu(&self) -> f64 {
        self.mu
    }

    pub fn position(&self, latitude_deg: f64, longitude_deg: f64, altitude_m: f64) -> Vec3 {
        let (lat, lon) = (latitude_deg.to_radians(), longitude_deg.to_radians());
        let n = self.radius / sqrt(1.0 - self.e2 * sin(lat) * sin(lat));
        let ring = (n + altitude_m) * cos(lat);
        vec3(ring * cos(lon), ring * sin(lon), (n * (1.0 - self.e2) + altitude_m) * sin(lat))
    }

    /// Height above the ellipsoid and the local directions. Bowring's method, no trigonometry.
    pub fn locate(&self, r: Vec3) -> (f64, Compass) {
        let a = self.radius;
        let b = a * self.squash;
        let p = sqrt(r.x * r.x + r.y * r.y);
        let unit = |s: f64, c: f64| {
            let n = sqrt(s * s + c * c);
            (s / n, c / n)
        };
        let (mut sb, mut cb) = unit(r.z * a, p * b);
        let (mut s, mut c) = (0.0, 1.0);
        for _ in 0..2 {
            let ep2_b = self.e2 / (self.squash * self.squash) * b;
            (s, c) = unit(r.z + ep2_b * sb * sb * sb, p - self.e2 * a * cb * cb * cb);
            (sb, cb) = unit(self.squash * s, c);
        }
        let height = p * c + r.z * s - a * sqrt(1.0 - self.e2 * s * s);
        let (cl, sl) = if p > 0.0 { (r.x / p, r.y / p) } else { (1.0, 0.0) };
        let up = vec3(c * cl, c * sl, s);
        let east = vec3(-sl, cl, 0.0);
        (height, Compass { east, north: up.cross(east), up })
    }

    /// Latitude and longitude in degrees, for display.
    pub fn latitude_longitude(&self, r: Vec3) -> (f64, f64) {
        let up = self.locate(r).1.up;
        let flat = sqrt(up.x * up.x + up.y * up.y);
        (atan2(up.z, flat).to_degrees(), atan2(r.y, r.x).to_degrees())
    }

    /// Gravity from mass alone. The spin of the planet is not included.
    pub fn gravity(&self, r: Vec3) -> Vec3 {
        let d = r.norm();
        let up = r * (1.0 / d);
        let s = up.z;
        let k = self.radius / d;
        // Legendre polynomials and their slopes by recurrence.
        let (mut p0, mut p1, mut d0, mut d1) = (1.0, s, 0.0, 1.0);
        let (mut radial, mut polar, mut power) = (1.0, 0.0, k);
        for (i, j) in self.j.iter().enumerate() {
            let n = (i + 2) as f64;
            let p2 = ((2.0 * n - 1.0) * s * p1 - (n - 1.0) * p0) / n;
            let d2 = d0 + (2.0 * n - 1.0) * p1;
            power *= k;
            radial -= (n + 1.0) * j * power * p2;
            polar += j * power * d2;
            (p0, p1, d0, d1) = (p1, p2, d1, d2);
        }
        let toward_pole = vec3(0.0, 0.0, 1.0) - up * s;
        (up * -radial - toward_pole * polar) * (self.mu / (d * d))
    }

    /// Twisting effect of gravity falling off along a long body: 3 mu / r^3.
    pub fn gravity_gradient(&self, r: Vec3) -> f64 {
        let d = r.norm();
        3.0 * self.mu / (d * d * d)
    }
}

#[derive(Deserialize)]
struct File {
    mu_m3_s2: f64,
    equatorial_radius_m: f64,
    inverse_flattening: f64,
    rotation_rad_s: f64,
    zonal_harmonics: Harmonics,
}

#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
struct Harmonics {
    j2: f64,
    j3: f64,
    j4: f64,
    j5: f64,
    j6: f64,
}
