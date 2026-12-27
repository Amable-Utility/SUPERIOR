//! `atmosphere(h)`: the air at a given altitude, for use inside every physics step.
//!
//! - Below 86 km: US Standard Atmosphere 1976, solved exactly for each of its 7 bands.
//! - 86 to 1000 km: NRLMSISE-00 averages for the chosen solar activity.
//! - 1000 to 1500 km: the last slope is extended. Above that: vacuum.
//!
//! Pressure and density are continuous everywhere up to 1500 km.

use libm::{exp, log, pow, sqrt};
use serde::{Deserialize, Serialize};

/// Lowest altitude modelled; anything deeper is held at this value.
pub const FLOOR_M: f64 = -5000.0;

const EARTH_JSON: &str = include_str!("../../assets/environment/atmosphere.json");

/// Air at one altitude.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Air {
    pub temperature_k: f64,
    pub pressure_pa: f64,
    pub density_kg_m3: f64,
    pub speed_of_sound_m_s: f64,
    /// Average distance a molecule travels between collisions. Infinite in vacuum.
    pub mean_free_path_m: f64,
    /// Sutherland's law. Only meaningful while the flow is continuum.
    pub viscosity_pa_s: f64,
}

/// How the air behaves around a body, by Knudsen number.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FlowRegime {
    /// Below 0.01. Ordinary drag tables apply.
    Continuum,
    /// 0.01 to 0.1.
    Slip,
    /// 0.1 to 10.
    Transitional,
    /// Above 10. Molecules hit the body one by one; drag tables no longer apply.
    FreeMolecular,
}

impl Air {
    pub fn mach(&self, airspeed: f64) -> f64 {
        airspeed / self.speed_of_sound_m_s
    }

    /// q = rho v^2 / 2, in pascals.
    pub fn dynamic_pressure(&self, airspeed: f64) -> f64 {
        0.5 * self.density_kg_m3 * airspeed * airspeed
    }

    /// Mean free path over body size. Use the body's diameter or length.
    pub fn knudsen(&self, body_size_m: f64) -> f64 {
        self.mean_free_path_m / body_size_m
    }

    pub fn flow_regime(&self, body_size_m: f64) -> FlowRegime {
        match self.knudsen(body_size_m) {
            k if k < 0.01 => FlowRegime::Continuum,
            k if k < 0.1 => FlowRegime::Slip,
            k if k <= 10.0 => FlowRegime::Transitional,
            _ => FlowRegime::FreeMolecular,
        }
    }
}

/// Named layer, for display and events. The physics never branches on it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Region {
    Troposphere,
    Stratosphere,
    Mesosphere,
    Thermosphere,
    Exosphere,
}

/// Space weather. Matters only above about 100 km.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct SolarActivity {
    /// 10.7 cm radio flux: 70 is a quiet Sun, 150 average, 250 very active.
    pub f107: f64,
    /// Geomagnetic index: 4 is quiet, 15 average, 150 a storm.
    pub ap: f64,
}

/// One US76 band, with everything that does not depend on altitude worked out.
#[derive(Clone, Debug)]
struct Band {
    base_h: f64,
    base_t: f64,
    base_p: f64,
    lapse: f64,
}

#[derive(Clone, Copy, Debug)]
struct Node {
    z: f64,
    t: f64,
    ln_rho: f64,
    ln_n: f64,
    gamma: f64,
}

#[derive(Clone, Debug)]
pub struct Atmosphere {
    data: File,
    bands: Vec<Band>,
    upper: Vec<Node>,
    activity: SolarActivity,
}

impl Atmosphere {
    /// Earth with average solar activity.
    pub fn earth() -> Self {
        Self::from_json(EARTH_JSON).expect("bundled atmosphere data is valid")
    }

    pub fn from_json(text: &str) -> Result<Self, String> {
        let data: File = serde_json::from_str(text).map_err(|e| e.to_string())?;
        data.check()?;
        let activity = data.upper.default_activity;
        let mut air = Self { bands: data.bands(), upper: Vec::new(), activity, data };
        air.set_solar_activity(activity);
        Ok(air)
    }

    pub fn solar_activity(&self) -> SolarActivity {
        self.activity
    }

    /// Rebuild the profile above 86 km. Set this before a flight, not every step.
    /// Values outside the table are held at its edge.
    pub fn set_solar_activity(&mut self, a: SolarActivity) {
        let up = &self.data.upper;
        let (i, u) = bracket(&up.f107, a.f107);
        let (j, v) = bracket(&up.ap, a.ap);
        let corners = [
            (i, j, (1.0 - u) * (1.0 - v)),
            (i, j + 1, (1.0 - u) * v),
            (i + 1, j, u * (1.0 - v)),
            (i + 1, j + 1, u * v),
        ]
        .map(|(i, j, w)| (&up.profiles[i * up.ap.len() + j], w));
        let mix = |f: &dyn Fn(&Profile) -> f64| corners.iter().map(|(p, w)| w * f(p)).sum::<f64>();

        let mut nodes: Vec<Node> = (0..up.altitude_km.len())
            .map(|k| Node {
                z: up.altitude_km[k] * 1000.0,
                t: mix(&|p| p.temperature_k[k]),
                ln_rho: mix(&|p| log(p.density_kg_m3[k])),
                ln_n: mix(&|p| log(p.number_density_m3[k])),
                gamma: mix(&|p| p.gamma[k]),
            })
            .collect();

        // Shift the model to meet US76 at the join, then fade the shift out.
        let base = self.lower(up.join_m);
        let first = nodes[0];
        let shift = Node {
            z: 0.0,
            t: base.temperature_k - first.t,
            ln_rho: log(base.density_kg_m3) - first.ln_rho,
            ln_n: log(base.pressure_pa / (up.boltzmann * base.temperature_k)) - first.ln_n,
            gamma: self.data.gas.gamma - first.gamma,
        };
        for n in &mut nodes {
            let s = ((n.z - up.join_m) / (up.blend_top_m - up.join_m)).min(1.0);
            let fade = 1.0 - s * s * (3.0 - 2.0 * s);
            n.t += fade * shift.t;
            n.ln_rho += fade * shift.ln_rho;
            n.ln_n += fade * shift.ln_n;
            n.gamma += fade * shift.gamma;
        }
        self.upper = nodes;
        self.activity = a;
    }

    /// Air at a geometric altitude above mean sea level, in metres.
    pub fn at(&self, altitude_m: f64) -> Air {
        if altitude_m < self.data.upper.join_m {
            self.lower(altitude_m.max(FLOOR_M))
        } else {
            self.upper(altitude_m)
        }
    }

    pub fn region(&self, altitude_m: f64) -> Region {
        let r = &self.data.regions;
        r[r.partition_point(|x| x.from_m <= altitude_m).max(1) - 1].id
    }

    fn lower(&self, z: f64) -> Air {
        let eq = &self.data.equations;
        // Geopotential height folds the weakening of gravity into the closed-form solution.
        let h = eq.geopotential_radius_m * z / (eq.geopotential_radius_m + z);
        let b = &self.bands[self.bands.partition_point(|b| b.base_h <= h).max(1) - 1];
        let t = b.base_t + b.lapse * (h - b.base_h);
        let p = self.data.band_pressure(b, h);
        let r = self.data.gas.r_specific;
        self.air(t, p, p / (r * t), self.data.gas.gamma)
    }

    fn upper(&self, z: f64) -> Air {
        let i = (self.upper.partition_point(|n| n.z <= z).max(1) - 1).min(self.upper.len() - 2);
        let (a, b) = (self.upper[i], self.upper[i + 1]);
        let vacuum = z >= self.data.upper.vacuum_above_m;
        let u = if vacuum { 1.0 } else { (z - a.z) / (b.z - a.z) };
        let held = u.min(1.0);
        let t = a.t + held * (b.t - a.t);
        let gamma = a.gamma + held * (b.gamma - a.gamma);
        let rho = exp(a.ln_rho + u * (b.ln_rho - a.ln_rho));
        let p = exp(a.ln_n + u * (b.ln_n - a.ln_n)) * self.data.upper.boltzmann * t;
        let air = self.air(t, p, rho, gamma);
        if vacuum {
            Air { pressure_pa: 0.0, density_kg_m3: 0.0, mean_free_path_m: f64::INFINITY, ..air }
        } else {
            air
        }
    }

    fn air(&self, t: f64, p: f64, rho: f64, gamma: f64) -> Air {
        let up = &self.data.upper;
        let s = &self.data.gas.sutherland;
        let d = up.molecule_diameter_m;
        Air {
            temperature_k: t,
            pressure_pa: p,
            density_kg_m3: rho,
            speed_of_sound_m_s: sqrt(gamma * p / rho),
            mean_free_path_m: up.boltzmann * t
                / (core::f64::consts::SQRT_2 * core::f64::consts::PI * d * d * p),
            viscosity_pa_s: s.beta * t * sqrt(t) / (t + s.s),
        }
    }
}

/// Grid cell holding `x` and the fraction across it, clamped to the grid.
fn bracket(grid: &[f64], x: f64) -> (usize, f64) {
    let last = grid.len() - 1;
    let x = x.clamp(grid[0], grid[last]);
    let i = (grid.partition_point(|g| *g <= x).max(1) - 1).min(last - 1);
    (i, (x - grid[i]) / (grid[i + 1] - grid[i]))
}

// ---- file format: assets/environment/atmosphere.json ----

#[derive(Clone, Debug, Deserialize)]
struct File {
    gas: Gas,
    #[serde(rename = "us76_equations")]
    equations: Equations,
    regions: Vec<RegionStart>,
    upper: Upper,
}

#[derive(Clone, Debug, Deserialize)]
struct Gas {
    #[serde(rename = "R_specific")]
    r_specific: f64,
    gamma: f64,
    sutherland: Sutherland,
}

#[derive(Clone, Debug, Deserialize)]
struct Sutherland {
    beta: f64,
    #[serde(rename = "S")]
    s: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Equations {
    geopotential_radius_m: f64,
    g0: f64,
    p0_pa: f64,
    layers: Vec<LapseLayer>,
}

#[derive(Clone, Debug, Deserialize)]
struct LapseLayer {
    h_m: f64,
    #[serde(rename = "T_K")]
    t_k: f64,
    #[serde(rename = "lapse_K_per_m")]
    lapse: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct RegionStart {
    id: Region,
    from_m: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Upper {
    join_m: f64,
    blend_top_m: f64,
    vacuum_above_m: f64,
    boltzmann: f64,
    molecule_diameter_m: f64,
    default_activity: SolarActivity,
    altitude_km: Vec<f64>,
    f107: Vec<f64>,
    ap: Vec<f64>,
    profiles: Vec<Profile>,
}

#[derive(Clone, Debug, Deserialize)]
struct Profile {
    #[serde(rename = "temperature_K")]
    temperature_k: Vec<f64>,
    density_kg_m3: Vec<f64>,
    number_density_m3: Vec<f64>,
    gamma: Vec<f64>,
}

impl File {
    /// Pressure within a band: a power law where temperature changes, else an exponential.
    fn band_pressure(&self, b: &Band, h: f64) -> f64 {
        let (g0, r) = (self.equations.g0, self.gas.r_specific);
        let dh = h - b.base_h;
        if b.lapse == 0.0 {
            b.base_p * exp(-g0 * dh / (r * b.base_t))
        } else {
            b.base_p * pow(b.base_t / (b.base_t + b.lapse * dh), g0 / (r * b.lapse))
        }
    }

    fn bands(&self) -> Vec<Band> {
        let mut out: Vec<Band> = Vec::new();
        for l in &self.equations.layers {
            let base_p = out.last().map_or(self.equations.p0_pa, |b| self.band_pressure(b, l.h_m));
            out.push(Band { base_h: l.h_m, base_t: l.t_k, base_p, lapse: l.lapse });
        }
        out
    }

    fn check(&self) -> Result<(), String> {
        let up = &self.upper;
        let rising = |v: &[f64]| v.len() >= 2 && v.windows(2).all(|w| w[0] < w[1]);
        if self.equations.layers.is_empty() || self.regions.is_empty() {
            return Err("atmosphere has no layers".into());
        }
        if !(rising(&up.altitude_km) && rising(&up.f107) && rising(&up.ap)) {
            return Err("atmosphere grids must have at least two rising values".into());
        }
        if up.altitude_km[0] * 1000.0 != up.join_m {
            return Err("the upper profile must start at join_m".into());
        }
        let n = up.altitude_km.len();
        let full = |p: &Profile| {
            [&p.temperature_k, &p.density_kg_m3, &p.number_density_m3, &p.gamma].iter().all(|c| c.len() == n)
        };
        if up.profiles.len() != up.f107.len() * up.ap.len() || !up.profiles.iter().all(full) {
            return Err("atmosphere profiles do not match their grid".into());
        }
        Ok(())
    }
}
