//! Everything the world does to a body, whatever the body is: gravity, air and wind.
//!
//! Motion is computed in a non-rotating frame that matches the planet-fixed frame at time zero.
//! Coriolis and centrifugal effects therefore appear by themselves; nothing adds them by hand.

use crate::atmosphere::{Air, Atmosphere};
use crate::earth::{Compass, Planet};
use crate::land::Land;
use crate::math::{Quat, Vec3, vec3};
use crate::moon::Moon;
use crate::sea::Sea;
use crate::weather::{Measured, Weather};
use crate::wind::{Gusts, Wind};

#[derive(Clone, Debug)]
pub struct Environment {
    pub planet: Planet,
    pub atmosphere: Atmosphere,
    pub wind: Wind,
    /// Height of the launch site above sea level.
    pub ground_m: f64,
    /// Hills around it. `None` means level everywhere.
    pub land: Option<Land>,
    /// `None` means that there is ground everywhere.
    pub sea: Option<Sea>,
    pub gusts: Option<Gusts>,
    /// Time of the step being worked out. Gusts blow past with it.
    pub clock_s: f64,
    /// Share of the usual density. 1 on an ordinary day.
    pub thicker: f64,
    /// A real day's temperature and pressure. `None` is the average day.
    pub weather: Option<Weather>,
    /// `None` leaves its pull out.
    pub moon: Option<Moon>,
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
            land: None,
            sea: None,
            gusts: None,
            clock_s: 0.0,
            thicker: 1.0,
            weather: None,
            moon: None,
        })
    }

    /// Let gusts blow around this launch site: `none`, `light`, `moderate` or `severe`.
    pub fn stir(
        &mut self,
        level: &str,
        seed: u32,
        latitude_deg: f64,
        longitude_deg: f64,
    ) -> Result<(), String> {
        self.gusts = Gusts::bundled(level, seed, &self.wind)?;
        if let Some(g) = &mut self.gusts {
            let compass =
                self.planet.locate(self.planet.position(latitude_deg, longitude_deg, self.ground_m)).1;
            let [e, n] = g.heading();
            g.along = compass.to_planet([e, n, 0.0]);
        }
        Ok(())
    }

    /// Put measured weather in place of the average day. Call it before `stir`: gusts follow the wind.
    pub fn measure(&mut self, m: &Measured) -> Result<(), String> {
        m.check()?;
        if let Some(w) = m.wind(self.ground_m) {
            self.wind = w;
        }
        self.weather = m.air(&self.atmosphere, self.ground_m);
        Ok(())
    }

    /// The place of a launch site, planet-fixed, and its directions.
    pub fn site(&self, latitude_deg: f64, longitude_deg: f64) -> (Vec3, Compass) {
        let foot = self.planet.position(latitude_deg, longitude_deg, self.ground_m);
        (foot, self.planet.locate(foot).1)
    }

    /// The air at a height above sea level.
    pub fn air(&self, altitude_m: f64) -> Air {
        let usual = self.atmosphere.at(altitude_m);
        let air = self.weather.as_ref().map_or(usual, |w| w.change(usual, altitude_m));
        crate::spread::thicken(air, self.thicker)
    }

    /// How much higher the ground is than the launch site, below a place in the planet-fixed frame.
    pub fn rise(&self, position: Vec3) -> f64 {
        let sea = self.sea.and_then(|s| s.level(position));
        sea.unwrap_or_else(|| self.land.map_or(0.0, |l| l.rise_at(position)))
    }

    /// Whether there is water below a place in the planet-fixed frame.
    pub fn over_sea(&self, position: Vec3) -> bool {
        self.sea.is_some_and(|s| s.level(position).is_some())
    }

    pub fn spin(&self) -> Vec3 {
        vec3(0.0, 0.0, self.planet.spin_rad_s)
    }

    /// Rotation from the planet-fixed frame to the non-rotating frame.
    pub fn planet_attitude(&self, time_s: f64) -> Quat {
        Quat::about_z(self.planet.spin_rad_s * time_s)
    }

    /// Pull of the Earth, and of the Moon, the Sun and the planets where they are at that time.
    pub fn gravity(&self, position: Vec3, time_s: f64) -> Vec3 {
        self.moon.as_ref().map_or_else(|| self.planet.gravity(position), |m| m.gravity(&self.planet, position, time_s))
    }

    pub fn at(&self, position: Vec3) -> Surroundings {
        // The planet is symmetric about its axis, so its spin angle does not matter here.
        let (altitude_m, compass) = self.planet.locate(position);
        let ground_velocity = self.spin().cross(position);
        let height_m = altitude_m - self.ground_m;
        let mut wind = self.wind.at(height_m);
        if let Some(g) = &self.gusts {
            let run = self.planet_attitude(self.clock_s).conj().rotate(position).dot(g.along);
            let gust = g.at(height_m, run, self.clock_s);
            (0..3).for_each(|i| wind[i] += gust[i]);
        }
        let wind = compass.to_planet(wind);
        Surroundings {
            altitude_m,
            compass,
            air: self.air(altitude_m),
            air_velocity: ground_velocity + wind,
            ground_velocity,
            gravity: self.gravity(position, self.clock_s),
        }
    }
}
