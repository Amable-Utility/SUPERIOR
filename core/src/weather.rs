//! The weather of a real day in place of the average one: wind and temperature by height, and what a thermometer and
//! a barometer say at the pad.
//!
//! Air keeps its own weight up, so a warmer column is also a taller one: pressure follows from the temperature below
//! it (the hydrostatic equation). Density and the speed of sound follow from both. Moisture is left out: on a hot,
//! wet day the air is up to about 1 % thinner than this says.

use crate::atmosphere::{Air, Atmosphere};
use crate::math::interp;
use crate::wind::Wind;
use libm::{exp, log, pow, sqrt};
use serde::Deserialize;

const GAS: f64 = 287.052_874;
const G0: f64 = 9.80665;
const EARTH_M: f64 = 6_356_766.0;
/// What is measured fades back to the average day over this height above the last measurement, m.
const FADES_M: f64 = 10_000.0;
/// Steps of the table, and how far up it goes, m.
const STEP_M: f64 = 100.0;
const TOP_M: f64 = 60_000.0;

/// What was measured. Heights above sea level.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Measured {
    /// Height, m; speed, m/s; where it blows from, degrees clockwise from north.
    #[serde(default)]
    pub winds: Vec<[f64; 3]>,
    /// Height, m; degrees Celsius.
    #[serde(default)]
    pub temperatures: Vec<[f64; 2]>,
    /// At the pad.
    #[serde(default)]
    pub ground_c: Option<f64>,
    /// At the pad, not brought down to sea level.
    #[serde(default)]
    pub ground_hpa: Option<f64>,
}

/// How the air of the day differs from the average one, against height above sea level.
#[derive(Clone, Debug)]
pub struct Weather {
    /// Warmer by so many degrees.
    warmer: Vec<(f64, f64)>,
    /// Logarithm of the pressure over the average one.
    pressed: Vec<(f64, f64)>,
}

fn rising(heights: impl Iterator<Item = f64> + Clone) -> bool {
    heights.clone().zip(heights.skip(1)).all(|(a, b)| a < b)
}

impl Measured {
    pub fn check(&self) -> Result<(), String> {
        let heights = self.winds.iter().map(|r| r[0]).chain(self.temperatures.iter().map(|r| r[0]));
        if !heights.clone().all(|h| (-500.0..=100_000.0).contains(&h)) {
            return Err("weather heights must lie between 500 m below sea level and 100 km".into());
        }
        if !rising(self.winds.iter().map(|r| r[0])) || !rising(self.temperatures.iter().map(|r| r[0])) {
            return Err("weather heights must rise from row to row".into());
        }
        if self.winds.len() > 5000 || self.temperatures.len() > 5000 {
            return Err("that is too much weather: 5,000 rows at most".into());
        }
        if !self.winds.iter().all(|r| (0.0..=200.0).contains(&r[1]) && (-360.0..=720.0).contains(&r[2])) {
            return Err("wind must be between 0 and 200 m/s, from 0 to 360 degrees".into());
        }
        let warm = self.temperatures.iter().map(|r| r[1]).chain(self.ground_c);
        if !warm.clone().all(|t| (-120.0..=70.0).contains(&t)) {
            return Err("air temperatures must be between -120 and 70 degrees Celsius".into());
        }
        if self.ground_hpa.is_some_and(|p| !(300.0..=1100.0).contains(&p)) {
            return Err("air pressure at the pad must be between 300 and 1,100 hPa".into());
        }
        Ok(())
    }

    /// The measured wind, for a pad this high. None if there is none.
    pub fn wind(&self, ground_m: f64) -> Option<Wind> {
        // Measurements from below the pad say nothing about it.
        let rows: Vec<[f64; 3]> =
            self.winds.iter().map(|r| [r[0] - ground_m, r[1], r[2]]).filter(|r| r[0] >= 0.0).collect();
        (!rows.is_empty()).then(|| Wind::measured(&rows))
    }

    /// The measured air, for a pad this high. None on an average day.
    pub fn air(&self, average: &Atmosphere, ground_m: f64) -> Option<Weather> {
        if self.temperatures.is_empty() && self.ground_c.is_none() && self.ground_hpa.is_none() {
            return None;
        }
        let usual = |h: f64| average.at(h).temperature_k - 273.15;
        let mut warmer: Vec<(f64, f64)> =
            self.temperatures.iter().map(|r| (r[0], r[1] - usual(r[0]))).collect();
        if let Some(t) = self.ground_c {
            // The thermometer at the pad is the better word for the air right above it.
            warmer.retain(|p| p.0 > ground_m + 50.0);
            warmer.insert(0, (ground_m, t - usual(ground_m)));
        }
        if let Some(&(top, _)) = warmer.last() {
            warmer.push((top + FADES_M, 0.0));
        } else {
            warmer.push((ground_m, 0.0));
        }
        let start = self.ground_hpa.map_or(0.0, |p| log(p * 100.0 / average.at(ground_m).pressure_pa));
        // Weight of the air, added up from the pad. The difference to the average day is all that is needed.
        let lighter = |h: f64| {
            let (t, k) = (average.at(h).temperature_k, EARTH_M / (EARTH_M + h));
            G0 * k * k / GAS * (1.0 / t - 1.0 / (t + interp(&warmer, h)))
        };
        let mut pressed = vec![(ground_m, start)];
        let (mut h, mut sum) = (ground_m, start);
        while h < TOP_M {
            sum += STEP_M / 6.0 * (lighter(h) + 4.0 * lighter(h + STEP_M / 2.0) + lighter(h + STEP_M));
            h += STEP_M;
            pressed.push((h, sum));
        }
        Some(Weather { warmer, pressed })
    }
}

impl Weather {
    pub fn change(&self, usual: Air, height_m: f64) -> Air {
        let t = usual.temperature_k + interp(&self.warmer, height_m);
        let (hot, press) = (t / usual.temperature_k, exp(interp(&self.pressed, height_m)));
        // Sutherland's law, as a ratio.
        let thick = pow(hot, 1.5) * (usual.temperature_k + 110.4) / (t + 110.4);
        Air {
            temperature_k: t,
            pressure_pa: usual.pressure_pa * press,
            density_kg_m3: usual.density_kg_m3 * press / hot,
            speed_of_sound_m_s: usual.speed_of_sound_m_s * sqrt(hot),
            mean_free_path_m: usual.mean_free_path_m * hot / press,
            viscosity_pa_s: usual.viscosity_pa_s * thick,
        }
    }
}
