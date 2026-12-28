//! Steady wind by height above ground, and gusts on top of it.

use crate::math::Vec3;
use core::f64::consts::PI;
use libm::{cos, exp, log, pow, sin, sqrt};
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

    /// Rows of height above the ground, speed, and where it blows from, lowest first. Below the first row the wind
    /// dies down towards the ground as it does under the bundled profiles.
    pub fn measured(rows: &[[f64; 3]]) -> Self {
        let file: File = serde_json::from_str(JSON).expect("bundled wind is valid");
        let towards = |r: &[f64; 3]| [-r[1] * sin(r[2].to_radians()), -r[1] * cos(r[2].to_radians())];
        Self {
            height_m: rows.iter().map(|r| r[0]).collect(),
            velocity: rows.iter().map(towards).collect(),
            // Wind is measured 10 m above the ground, even where a list says 0.
            boundary: BoundaryLayer { top_m: rows[0][0].max(10.0), ..file.boundary_layer },
        }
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

    /// Stronger or weaker by this share, and turned clockwise as seen from above.
    pub fn change(&mut self, share: f64, turn_deg: f64) {
        let (s, c) = (sin(turn_deg.to_radians()), cos(turn_deg.to_radians()));
        for [e, n] in &mut self.velocity {
            (*e, *n) = (share * (*e * c + *n * s), share * (*n * c - *e * s));
        }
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

const FOOT: f64 = 0.3048;
/// Where the low part of the model ends, and where the eddies have grown to full size, m.
const LOW_TOP: f64 = 1000.0 * FOOT;
const HIGH_FROM: f64 = 2000.0 * FOOT;
const HIGH_LENGTH: f64 = 1750.0 * FOOT;
/// Gusts keep their strength up to here and are gone at the second height. Estimated.
const FADE_M: [f64; 2] = [3_000.0, 15_000.0];
const WAVES: usize = 40;
/// Longest and shortest wave, as wave numbers, rad/m.
const NUMBERS: [f64; 2] = [5e-5, 1.0];

/// Gusts with the strength and size of the Dryden model (MIL-F-8785C): waves of many lengths standing in the air, which
/// drift past with the wind. A rocket meets them as it climbs through, a drone as they blow by. The same seed gives the
/// same gusts.
#[derive(Clone, Debug)]
pub struct Gusts {
    /// Wind 20 ft above the ground that sets how strong they are, m/s.
    wind_20ft: f64,
    /// Drift, m/s.
    drift: f64,
    /// Wave number, its share of the scale, and for each of three directions a phase and a way to run.
    waves: Vec<(f64, f64, [(f64, f64); 3])>,
    /// Along the ground with the wind, planet-fixed.
    pub along: Vec3,
    /// The same direction as (east, north).
    heading: [f64; 2],
}

impl Gusts {
    /// `none`, `light`, `moderate` or `severe`. None for no gusts.
    pub fn bundled(level: &str, seed: u32, wind: &Wind) -> Result<Option<Self>, String> {
        let file: File = serde_json::from_str(JSON).map_err(|e| e.to_string())?;
        let strong =
            *file.turbulence.wind_20ft_m_s.get(level).ok_or_else(|| format!("unknown gusts: {level}"))?;
        if strong <= 0.0 {
            return Ok(None);
        }
        let [e, n, _] = wind.at(300.0);
        let drift = sqrt(e * e + n * n);
        let heading = if drift > 0.1 { [e / drift, n / drift] } else { [1.0, 0.0] };
        // Splitmix64.
        let mut state = u64::from(seed).wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut random = || {
            state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = state;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
        };
        let step = log(NUMBERS[1] / NUMBERS[0]) / WAVES as f64;
        let waves = (0..WAVES)
            .map(|i| {
                let k = NUMBERS[0] * exp(step * (i as f64 + random()));
                let mut one = || (2.0 * PI * random(), if random() < 0.5 { 1.0 } else { -1.0 });
                (k, k * step, [one(), one(), one()])
            })
            .collect();
        Ok(Some(Self { wind_20ft: strong, drift, waves, along: Vec3::ZERO, heading }))
    }

    pub fn heading(&self) -> [f64; 2] {
        self.heading
    }

    /// Strength (along or across the wind, up and down) and eddy size of the same, m/s and m.
    pub fn scale(&self, height_m: f64) -> ([f64; 2], [f64; 2]) {
        let up = 0.1 * self.wind_20ft;
        let low = |h: f64| {
            let ft = h / FOOT;
            let k = 0.177 + 0.000_823 * ft;
            ([up / pow(k, 0.4), up], [h / pow(k, 1.2), h])
        };
        if height_m <= LOW_TOP {
            return low(height_m.max(3.0));
        }
        let u = ((height_m - LOW_TOP) / (HIGH_FROM - LOW_TOP)).min(1.0);
        let long = LOW_TOP + (HIGH_LENGTH - LOW_TOP) * u;
        let left = ((FADE_M[1] - height_m) / (FADE_M[1] - FADE_M[0])).clamp(0.0, 1.0);
        ([up * left, up * left], [long, long])
    }

    /// Air velocity [east, north, up] on top of the steady wind. `run` is the distance along the wind.
    pub fn at(&self, height_m: f64, run: f64, time_s: f64) -> [f64; 3] {
        if height_m >= FADE_M[1] {
            return [0.0; 3];
        }
        let ([level, upright], [long, tall]) = self.scale(height_m);
        let passed = run - self.drift * time_s;
        let mut v = [0.0; 3];
        for &(k, dk, ways) in &self.waves {
            for (c, (phase, sign)) in ways.into_iter().enumerate() {
                let (strong, size) = if c == 2 { (upright, tall) } else { (level, long) };
                let x = size * size * k * k;
                // Along the wind the eddies are twice as long as across it.
                let share = if c == 0 { 2.0 / (1.0 + x) } else { (1.0 + 3.0 * x) / ((1.0 + x) * (1.0 + x)) };
                let high = strong * sqrt(2.0 * share * size / PI * dk);
                v[c] += high * cos(k * (height_m + sign * passed) + phase);
            }
        }
        let [e, n] = self.heading;
        [e * v[0] + n * v[1], n * v[0] - e * v[1], v[2]]
    }
}

#[derive(Deserialize)]
struct Turbulence {
    wind_20ft_m_s: std::collections::BTreeMap<String, f64>,
}

#[derive(Deserialize)]
struct File {
    turbulence: Turbulence,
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
