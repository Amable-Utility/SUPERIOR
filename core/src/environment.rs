//! Everything the world does to a body, whatever the body is: gravity, air and wind.
//!
//! Motion is computed in a non-rotating frame that matches the planet-fixed frame at time zero.
//! Coriolis and centrifugal effects therefore appear by themselves; nothing adds them by hand.

use crate::atmosphere::{Air, Atmosphere};
use crate::earth::{Compass, Planet};
use crate::math::{Quat, Vec3, vec3};
use crate::wind::Wind;

#[derive(Clone, Debug)]
pub struct Environment {
    pub planet: Planet,
    pub atmosphere: Atmosphere,
    pub wind: Wind,
    /// Ground height above sea level, the same everywhere for now.
    pub ground_m: f64,
}

/// Conditions at one place and time. Vectors are in the non-rotating frame.
#[derive(Clone, Copy, Debug)]
pub struct Surroundings {
    /// Above sea level.
    pub altitude_m: f64,
    pub compass: Compass,
    pub air: Air,
    /// How the air moves: it turns with the planet, plus wind.
    pub air_velocity: Vec3,
    /// How the ground below moves.
    pub ground_velocity: Vec3,
    pub gravity: Vec3,
}

impl Environment {
    pub fn earth(wind: &str, ground_m: f64) -> Result<Self, String> {
        Ok(Self {
            planet: Planet::earth(),
            atmosphere: Atmosphere::earth(),
            wind: Wind::bundled(wind)?,
            ground_m,
        })
    }

    pub fn spin(&self) -> Vec3 {
        vec3(0.0, 0.0, self.planet.spin_rad_s)
    }

    /// Rotation from the planet-fixed frame to the non-rotating frame.
    pub fn planet_attitude(&self, time_s: f64) -> Quat {
        Quat::about_z(self.planet.spin_rad_s * time_s)
    }

    pub fn at(&self, position: Vec3) -> Surroundings {
        // The planet is symmetric about its axis, so its spin angle does not matter here.
        let (altitude_m, compass) = self.planet.locate(position);
        let ground_velocity = self.spin().cross(position);
        let wind = compass.to_planet(self.wind.at(altitude_m - self.ground_m));
        Surroundings {
            altitude_m,
            compass,
            air: self.atmosphere.at(altitude_m),
            air_velocity: ground_velocity + wind,
            ground_velocity,
            gravity: self.planet.gravity(position),
        }
    }
}
