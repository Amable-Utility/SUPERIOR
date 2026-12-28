//! How hot the skin gets from fast air.
//!
//! A blunt end that meets the air first is heated as Sutton and Graves found (NASA TR R-376, 1971): the flow of heat
//! goes with the root of density over radius and the cube of speed. Skin along the flow is heated by the same rubbing
//! that slows it (Reynolds analogy): heat per area is half the friction factor, times 1.24 for how well air carries
//! heat, times the flow. Skin gives heat back by glowing (Stefan and Boltzmann). Every part has one skin temperature.
//!
//! Left out: the very tip of a pointed nose and the front edge of fins, which get hotter than the skin around them;
//! shock waves from one part that hit another; heat that flows on into the tanks and their contents; heat from
//! engines; and the glow of the hot air itself, which counts only when faster than a return from the Moon.

use crate::atmosphere::Air;
use libm::{log, pow, sqrt};
use serde::Serialize;

/// Heat a kilogram of air holds per kelvin, J.
const AIR_HEAT: f64 = 1005.0;
const SUTTON_GRAVES: f64 = 1.7415e-4;
const GLOW: f64 = 5.670e-8;
/// How well paint and dull metal glow, compared with a black body.
const DULL: f64 = 0.85;
/// Skin behind a blunt end that narrows lies in slow air. Its share of the heat; our estimate.
const SHELTERED: f64 = 0.15;
/// Radius of a blunt end's curve over its half width, as for the shields of early capsules.
const CURVE: f64 = 2.4;
/// Below this Reynolds number the layer of air at the skin is smooth.
const SMOOTH: f64 = 1.0e6;
/// A shield's face chars away at about this temperature, K, and takes this much heat with every kilogram, J. Estimates.
const CHARS: f64 = 1900.0;
const CHAR_HEAT: f64 = 1.2e7;

/// Heat per kilogram and kelvin, and the temperature at which about half of the strength is left, K. Handbook values,
/// rounded; those for glued fibres are where the glue softens.
pub fn of_material(id: &str) -> (f64, f64) {
    match id {
        "aluminum_7075" => (900.0, 450.0),
        "aluminum_2014" | "aluminum_2219" => (880.0, 500.0),
        "aluminum_lithium" => (930.0, 470.0),
        "aluminum_5052" | "aluminum_6061_t6" => (900.0, 480.0),
        "magnesium" => (1020.0, 450.0),
        "titanium" => (540.0, 750.0),
        "stainless_304" => (500.0, 1000.0),
        "carbon_steel" | "case_steel" => (480.0, 800.0),
        "nickel_alloy" => (440.0, 1200.0),
        "niobium" => (265.0, 1500.0),
        "beryllium" => (1900.0, 800.0),
        "carbon_fibre" | "carbon_sandwich" | "fiberglass_panel" => (1000.0, 400.0),
        "balsa" | "basswood" | "birch" | "cardboard" => (1500.0, 480.0),
        "abs_plastic" => (1400.0, 370.0),
        _ => (900.0, 450.0),
    }
}
/// How well something laid over the skin lets heat through, W per metre and kelvin.
pub fn cover_of(id: &str) -> Option<f64> {
    match id {
        "foam" => Some(0.03),
        "cork" => Some(0.05),
        "ablator" => Some(0.12),
        _ => None,
    }
}

/// The outside of one part.
#[derive(Clone, Copy, Debug, Default)]
pub struct Skin {
    /// Heat to warm a square metre by a kelvin, J. 0 if nothing is known of it.
    pub holds: f64,
    pub stands_k: f64,
    /// What a cover over it holds back: thickness over how well it carries heat, m^2 K/W.
    pub cover: f64,
    /// Thickness and density of a shield over a blunt end.
    pub shield: [f64; 2],
}

/// How air meets one part.
#[derive(Clone, Copy, Debug)]
pub enum Meets {
    /// A blunt end of this half width, m.
    Face(f64),
    /// Along the skin, so far from where the air first met it, m. True in the shelter of a blunt end.
    Along(f64, bool),
}

/// Friction factor of a smooth skin at a place, so far along it.
fn rubs(reynolds: f64, mach: f64) -> f64 {
    let hot = pow(1.0 + 0.15 * mach * mach, -0.58);
    if reynolds < SMOOTH {
        0.664 / sqrt(reynolds.max(1.0))
    } else {
        // Local, not mean: the slope of 1 / (1.5 ln Re - 5.6)^2 times the length.
        let l = 1.5 * log(reynolds) - 5.6;
        (1.0 / (l * l) - 3.0 / (l * l * l)) * hot
    }
}

/// How fast heat arrives, as W per square metre for every J/kg between air and skin, and the J/kg of the air there.
pub fn arrives(air: &Air, speed: f64, meets: Meets) -> (f64, f64) {
    let still = AIR_HEAT * air.temperature_k;
    let moving = speed * speed / 2.0;
    // Where air is so thin that its molecules arrive one by one, no more heat comes than they carry: all of it on a
    // face, and on skin along the flow only what their own swarming brings (Schaaf and Chambre).
    let carried = air.density_kg_m3 * speed;
    let swarms =
        sqrt(2.0 * 287.05 * air.temperature_k) / (2.0 * sqrt(core::f64::consts::PI) * speed.max(1.0));
    match meets {
        Meets::Face(half) => {
            // Their law holds for a cold skin and high speed, where all of the heat is that of motion: v^3 = 2 v x v^2/2.
            let per = SUTTON_GRAVES * sqrt(air.density_kg_m3 / (CURVE * half.max(1e-3))) * 2.0 * speed;
            (per.min(carried), still + moving)
        }
        Meets::Along(x, sheltered) => {
            let re = air.density_kg_m3 * speed * x.max(0.05) / air.viscosity_pa_s.max(1e-9);
            let (rubs, back) = (rubs(re, air.mach(speed)), if re < SMOOTH { 0.85 } else { 0.89 });
            let per = 0.5 * rubs * 1.24 * air.density_kg_m3 * speed;
            let per = per.min(carried * swarms);
            (per * if sheltered { SHELTERED } else { 1.0 }, still + back * moving)
        }
    }
}

/// A skin's state in flight.
#[derive(Clone, Copy, Debug)]
pub struct Warm {
    pub k: f64,
    pub hottest_k: f64,
    /// How much of its shield has charred away, m.
    pub charred: f64,
}

impl Warm {
    pub fn new(k: f64) -> Self {
        Self { k, hottest_k: k, charred: 0.0 }
    }

    /// Move on by `dt`.
    pub fn step(&mut self, s: &Skin, air: &Air, speed: f64, meets: Meets, dt: f64) {
        let (per, brings) = arrives(air, speed, meets);
        if matches!(meets, Meets::Face(_)) && s.shield[0] > 0.0 {
            // The shield's face answers at once: it glows as much away as arrives, and chars when that is not enough.
            let hot = |k: f64| per * (brings - AIR_HEAT * k) - DULL * GLOW * (k * k * k * k);
            let spare = hot(CHARS);
            if spare > 0.0 {
                self.charred += spare / (CHAR_HEAT * s.shield[1]) * dt;
            }
            // What is behind it stays cool while there is some left.
            if self.charred < s.shield[0] {
                return;
            }
        }
        if s.holds <= 0.0 {
            return;
        }
        let glows = DULL * GLOW * self.k * self.k * self.k;
        // Through a cover first. In W per square metre and kelvin.
        let h = per * AIR_HEAT;
        let h = h / (1.0 + h * s.cover);
        let out = if s.cover > 0.0 { 0.0 } else { glows };
        // Around it is sky and ground, as warm as the air on the ground on average, or less.
        let sky = if s.cover > 0.0 { 0.0 } else { DULL * GLOW * 255.0_f64.powi(4) };
        let into = h * brings / AIR_HEAT + sky;
        // Worked out with the new temperature on both sides, so that no step is too long.
        self.k = (self.k + dt / s.holds * into) / (1.0 + dt / s.holds * (h + out));
        self.hottest_k = self.hottest_k.max(self.k);
    }
}

/// The part that came closest to what its material stands.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Hottest {
    pub stage: usize,
    pub index: usize,
    pub surface: bool,
    pub hottest_k: f64,
    pub stands_k: f64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atmosphere::Atmosphere;

    /// Fly level until the temperature settles.
    fn cruise(height: f64, mach: f64, x: f64) -> f64 {
        let air = Atmosphere::earth().at(height);
        let skin = Skin { holds: 3000.0, stands_k: 450.0, ..Default::default() };
        let mut w = Warm::new(288.0);
        (0..100_000)
            .for_each(|_| w.step(&skin, &air, mach * air.speed_of_sound_m_s, Meets::Along(x, false), 0.1));
        w.k
    }

    #[test]
    fn fast_airliners_get_as_warm_as_they_did() {
        // Concorde at Mach 2.02 and 17 km: about 90 to 100 degrees Celsius along the cabin.
        let k = cruise(17_000.0, 2.02, 30.0) - 273.15;
        assert!((85.0..105.0).contains(&k), "{k} C");
        // The SR-71 at Mach 3.2 and 24 km: 230 to 320 degrees over most of it.
        let k = cruise(24_000.0, 3.2, 15.0) - 273.15;
        assert!((230.0..320.0).contains(&k), "{k} C");
    }

    #[test]
    fn a_blunt_end_heats_as_the_published_law_says() {
        let mut air = Atmosphere::earth().at(65_000.0);
        air.density_kg_m3 = 1e-4;
        let (per, brings) = arrives(&air, 7500.0, Meets::Face(1.0 / CURVE));
        // 1.7415e-4 x sqrt(1e-4 / 1) x 7500^3 = 735 kW per square metre, on a cold skin.
        assert!((per * (brings - AIR_HEAT * air.temperature_k) / 734_700.0 - 1.0).abs() < 0.001);
    }

    #[test]
    fn cork_and_shields_keep_what_is_behind_them_cool() {
        let air = Atmosphere::earth().at(25_000.0);
        let after = |skin: &Skin, meets: Meets, speed: f64| {
            let mut w = Warm::new(288.0);
            (0..300).for_each(|_| w.step(skin, &air, speed, meets, 0.1));
            w
        };
        let skin = Skin { holds: 5000.0, stands_k: 450.0, ..Default::default() };
        let along = Meets::Along(3.0, false);
        let corked = Skin { cover: 0.005 / 0.05, ..skin };
        assert!(after(&skin, along, 1700.0).k > 500.0 && after(&corked, along, 1700.0).k < 350.0);
        // Half a minute of this eats some of a shield. One that is too thin is gone, and then the skin melts.
        let face = Meets::Face(1.0);
        let thick = after(&Skin { shield: [0.05, 510.0], ..skin }, face, 5000.0);
        assert!(thick.charred > 0.005 && thick.charred < 0.05 && thick.k < 300.0, "{thick:?}");
        assert!(after(&Skin { shield: [0.001, 510.0], ..skin }, face, 5000.0).k > 1000.0);
    }
}
