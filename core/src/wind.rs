//! Steady wind by height above ground. Turbulence is not modelled yet.

use libm::{cos, pow, sin};
use serde::Deserialize;

const JSON: &str = include_str!("../../assets/environment/wind.json");

#[derive(Clone, Debug)]
pub struct Wind {
    height_m: Vec<f64>,
    /// Air velocity (east, north), m/s.
    velocity: Vec<[f64; 2]>,
    boundary: BoundaryLayer,
}

impl Wind {
    /// One of the bundled profiles: `calm`, `light` or `jet_stream`.
    pub fn bundled(id: &str) -> Result<Self, String> {
        Self::from_json(JSON, id)
    }

    pub fn from_json(text: &str, id: &str) -> Result<Self, String> {
        let file: File = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let p = file.profiles.into_iter().find(|p| p.id == id);
        let p = p.ok_or_else(|| format!("unknown wind profile: {id}"))?;
        let n = p.altitude_m.len();
        if n == 0
            || p.speed_m_s.len() != n
            || p.direction_deg.len() != n
            || !p.altitude_m.windows(2).all(|w| w[0] < w[1])
        {
            return Err(format!("wind profile {id} has mismatched or unsorted columns"));
        }
        let velocity = p
            .speed_m_s
            .iter()
            .zip(&p.direction_deg)
            // The direction is where the wind comes from, so the air moves the other way.
            .map(|(s, d)| [-s * sin(d.to_radians()), -s * cos(d.to_radians())])
            .collect();
        Ok(Self { height_m: p.altitude_m, velocity, boundary: file.boundary_layer })
    }

    /// Air velocity [east, north, up] in m/s, relative to the ground. Subtract it from the
    /// rocket's ground-relative velocity to get airspeed.
    pub fn at(&self, height_above_ground_m: f64) -> [f64; 3] {
        let h = height_above_ground_m.max(0.0);
        let top = self.boundary.top_m;
        if h >= top {
            let [e, n] = self.profile(h);
            return [e, n, 0.0];
        }
        // Friction slows the wind to zero at the ground.
        let k = pow(h / top, self.boundary.alpha);
        let [e, n] = self.profile(top);
        [k * e, k * n, 0.0]
    }

    fn profile(&self, h: f64) -> [f64; 2] {
        let i = self.height_m.partition_point(|x| *x <= h);
        if i == 0 {
            return self.velocity[0];
        }
        if i == self.height_m.len() {
            return self.velocity[i - 1];
        }
        let u = (h - self.height_m[i - 1]) / (self.height_m[i] - self.height_m[i - 1]);
        let (a, b) = (self.velocity[i - 1], self.velocity[i]);
        [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])]
    }
}

#[derive(Deserialize)]
struct File {
    boundary_layer: BoundaryLayer,
    profiles: Vec<Profile>,
}

#[derive(Clone, Debug, Deserialize)]
struct BoundaryLayer {
    alpha: f64,
    top_m: f64,
}

#[derive(Deserialize)]
struct Profile {
    id: String,
    altitude_m: Vec<f64>,
    speed_m_s: Vec<f64>,
    direction_deg: Vec<f64>,
}
