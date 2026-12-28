//! Air brakes: plates around the body, hinged at their upper edge, that open like petals and slow the rocket down.

use crate::atmosphere::Air;
use crate::math::{Vec3, vec3};
use crate::rocket::Lump;
use core::f64::consts::PI;
use libm::{cos, sin};
use serde::{Deserialize, Serialize};

/// Drag coefficient of a flat plate square to the wind (Hoerner, Fluid-Dynamic Drag, 1965).
const PLATE_CD: f64 = 1.17;
/// Widest opening, and how fast the plates move: all the way in half a second.
pub const WIDEST: f64 = 80.0 * PI / 180.0;
pub const PER_S: f64 = 2.0;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Brakes {
    pub count: u32,
    /// Around the body.
    pub wide_m: f64,
    /// Along the body.
    pub tall_m: f64,
    #[serde(skip)]
    pub body_radius: f64,
    /// Station of the hinges.
    #[serde(skip)]
    pub hinge: f64,
    /// 0 shut, 1 as wide as they go.
    #[serde(skip)]
    pub open: f64,
}

impl Brakes {
    /// Drag area, m2, for flow along the rocket. The push on a leaning plate is square to it and falls with the sine
    /// of its angle to the wind; faster than sound it follows the pressure where air is brought to a stop. Air
    /// that the plates throw onto the body and fins behind them is left out.
    pub fn drag_m2(&self, open: f64, mach: f64) -> f64 {
        let s = sin(open * WIDEST);
        f64::from(self.count) * self.wide_m * self.tall_m * PLATE_CD * crate::drag::stagnation(mach) * s * s
    }

    pub fn lump(&self, mass: f64) -> Lump {
        Lump {
            mass,
            station: self.hinge + self.tall_m / 2.0,
            length: self.tall_m,
            radius: self.body_radius,
            hollow: true,
        }
    }

    /// Force of the air, and its torque about a point at this station.
    pub fn air(&self, air: &Air, through_air: Vec3, cg: f64) -> (Vec3, Vec3) {
        // Falling backwards, the plates lie in the lee of their own hinges and are pushed shut.
        if self.open <= 0.0 || through_air.y <= 0.0 {
            return (Vec3::ZERO, Vec3::ZERO);
        }
        let speed = through_air.norm();
        let area = self.drag_m2(self.open, air.mach(speed));
        let force = through_air * (-0.5 * air.density_kg_m3 * speed * area);
        let at = self.hinge + self.tall_m / 2.0 * cos(self.open * WIDEST);
        (force, vec3(0.0, cg - at, 0.0).cross(force))
    }
}
