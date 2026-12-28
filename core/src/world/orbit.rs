//! Flying on in orbit: turning, measured burns, and long steps while nothing pushes.

use super::*;
use crate::moon::{Ahead, Push, REACH, Trip};

/// Fastest the small thrusters turn it. Their propellant is not counted.
const TURN_RATE: f64 = 0.035;
/// The same while landing, when haste matters. Crewed landers have turned at up to twice this.
const LANDING_TURN_RATE: f64 = 0.17;
/// Above this the air's pull is so small and even that steps of seconds are exact enough.
const COAST_ABOVE_M: f64 = 150e3;
const COAST_TICKS: u64 = 1200;
/// Air pushes harder than this than small thrusters can.
const THRUSTERS_HOLD_PA: f64 = 50.0;

/// Which way the nose points.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Heading {
    Forward,
    Backward,
    /// Across the orbit, towards the side its north is on.
    North,
    South,
    Outward,
    Inward,
}

impl World {
    pub fn flying_on(&self) -> bool {
        self.flying_on
    }

    /// The player takes over in orbit.
    pub(super) fn fly_on(&mut self) {
        if self.in_orbit && !self.flying_on {
            self.flying_on = true;
            self.guide = None;
            self.heading = Some(Heading::Forward);
        }
    }

    /// Light the engine until it has changed the speed by this much.
    pub(super) fn boost(&mut self, by_m_s: f64) {
        if self.flying_on && by_m_s > 0.0 && by_m_s.is_finite() {
            self.ignite(0);
            if self.bodies[0].ignition == Ignition::Burning {
                self.boost_left = Some(by_m_s);
            }
        }
    }

    /// When to burn, and how much, to get from this orbit to the Moon.
    pub fn moon_trip(&self) -> Option<Trip> {
        let (b, moon) = (&self.bodies[0], self.environment.moon.as_ref()?);
        if !self.in_orbit || b.phase != Phase::Flying {
            return None;
        }
        let s = &b.state;
        moon.trip(&self.environment.planet, s.position, s.velocity, self.time(), self.push())
    }

    /// When to brake, and how much, to stay in a circle round the Moon.
    pub fn moon_stay(&self) -> Option<Trip> {
        let (s, moon) = (&self.bodies[0].state, self.environment.moon.as_ref()?);
        moon.stay(&self.environment.planet, s.position, s.velocity, self.time(), self.push())
    }

    /// Where the rocket goes from here with its engine off.
    pub fn ahead(&self, longest_s: f64) -> Option<Ahead> {
        let (s, moon) = (&self.bodies[0].state, self.environment.moon.as_ref()?);
        Some(moon.ahead(&self.environment.planet, s.position, s.velocity, self.time(), longest_s))
    }

    /// The Sun and the planets from the rocket. Axes as at the pad at lift-off: x east, y up, z south.
    pub fn sky(&self) -> Option<Vec<crate::planets::Seen>> {
        let mut all = self.environment.moon.as_ref()?.sky(self.bodies[0].state.position, self.time());
        let c = &self.pad_compass;
        let pad = |to: Vec3| crate::math::vec3(to.dot(c.east), to.dot(c.up), -to.dot(c.north));
        for b in &mut all {
            (b.to_m, b.pole, b.lit_from_sun) = (pad(b.to_m), pad(b.pole), pad(b.lit_from_sun));
        }
        Some(all)
    }

    /// Where the rocket is on the map of the planets, in Sun distances from the Sun.
    pub fn on_map(&self) -> Option<Vec3> {
        Some(self.environment.moon.as_ref()?.on_map(self.bodies[0].state.position, self.time()))
    }

    /// What the lowest stage's engine would do now, in empty space.
    fn push(&self) -> Push {
        let b = &self.bodies[0];
        let e = &self.rocket.stages[b.stages.end - 1].engine;
        let mass = self.rocket.mass(b.stages.clone(), &self.left).mass;
        let engines = f64::from(b.engines);
        Push {
            m_s2: e.thrust(5.0, b.throttle, 0.0) * engines / mass,
            burn_share: e.flow(b.throttle) * engines / mass,
        }
    }

    /// Engine off: many ticks at once for what is high up, one by one for the rest.
    pub fn run(&mut self, seconds: f64) {
        let end = self.time() + seconds - 1e-9;
        while self.time() < end && (!self.finished() || self.commands.contains(&Command::FlyOn)) {
            let far = self.time() + COAST_TICKS as f64 * DT <= end + 2e-9;
            if self.flying_on && far && self.commands.is_empty() && self.coasts(0) {
                let start = self.tick;
                for i in 0..self.bodies.len() {
                    self.tick = start;
                    if self.coasts(i) {
                        self.coast(i);
                        continue;
                    }
                    while self.tick < start + COAST_TICKS && self.bodies[i].phase != Phase::Down {
                        self.environment.clock_s = self.time();
                        self.advance(i);
                        self.tick += 1;
                    }
                }
                self.tick = start + COAST_TICKS;
                self.environment.clock_s = self.time();
            } else {
                self.step();
            }
        }
    }

    fn coasts(&self, i: usize) -> bool {
        let b = &self.bodies[i];
        b.phase == Phase::Flying
            && b.ignition != Ignition::Burning
            && (i != 0 || self.landing_can_wait())
            && self.environment.planet.locate(b.state.position).0 > COAST_ABOVE_M
    }

    /// One long step: gravity, and the thin air's pull on its widest cross-section.
    fn coast(&mut self, i: usize) {
        let h = COAST_TICKS as f64 * DT;
        self.environment.clock_s = self.time();
        let s = self.bodies[i].state;
        let b = &self.bodies[i];
        let rocket = self.ship(b);
        let mass = rocket.mass(b.stages.clone(), self.tanks(b)).mass;
        // Molecules hit it one by one up here and stick for a moment: a drag coefficient near 2.2.
        let area = 2.2 * (rocket.area + rocket.side_area()) / mass;
        let start = self.time();
        let pull = |p: Vec3, v: Vec3, share: f64| {
            let here = self.environment.at(p);
            let wind = v - here.air_velocity;
            self.environment.gravity(p, start + share * h)
                - wind * (0.5 * here.air.density_kg_m3 * wind.norm() * area)
        };
        let (p, v) = (s.position, s.velocity);
        let a1 = pull(p, v, 0.0);
        let (v2, p2) = (v + a1 * (h / 2.0), p + v * (h / 2.0));
        let a2 = pull(p2, v2, 0.5);
        let (v3, p3) = (v + a2 * (h / 2.0), p + v2 * (h / 2.0));
        let a3 = pull(p3, v3, 0.5);
        let (v4, p4) = (v + a3 * h, p + v3 * h);
        let a4 = pull(p4, v4, 1.0);
        let mut next = State {
            position: p + (v + (v2 + v3) * 2.0 + v4) * (h / 6.0),
            velocity: v + (a1 + (a2 + a3) * 2.0 + a4) * (h / 6.0),
            ..s
        };
        if i == 0
            && let Some(want) = self.wanted(&next)
        {
            next.attitude = turned(next.attitude, want, TURN_RATE * h);
            next.spin = Vec3::ZERO;
        } else if s.spin.norm() > 1e-9 {
            next.attitude = (s.attitude * Quat::about(s.spin.unit(), s.spin.norm() * h)).unit();
        }
        self.bodies[i].state = next;
        self.tick += COAST_TICKS - 1;
        self.watch(i);
        self.tick += 1;
    }

    fn wanted(&self, s: &State) -> Option<Vec3> {
        if let Some(nose) = self.landing_nose() {
            return Some(nose);
        }
        // Close to the Moon, directions are those of the path round it.
        let (mut r, mut v) = (s.position, s.velocity);
        if let Some(m) = &self.environment.moon {
            let (moon, moves) = m.at(self.time());
            if (r - moon).norm() < REACH {
                (r, v) = (r - moon, v - moves);
            }
        }
        let ahead = v.unit();
        let side = r.cross(v).unit();
        Some(match self.heading? {
            Heading::Forward => ahead,
            Heading::Backward => -ahead,
            Heading::North => side,
            Heading::South => -side,
            Heading::Outward => ahead.cross(side),
            Heading::Inward => side.cross(ahead),
        })
    }

    /// Small thrusters turn the nose where it should point, and burns end on time. Every short step.
    pub(super) fn hold(&mut self) {
        let s = self.bodies[0].state;
        let here = self.environment.at(s.position);
        let wind = (s.velocity - here.air_velocity).norm();
        if self.bodies[0].phase != Phase::Flying {
            return;
        }
        if here.air.dynamic_pressure(wind) < THRUSTERS_HOLD_PA
            && let Some(want) = self.wanted(&s)
        {
            let nose = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
            let across = nose.cross(want);
            let angle = libm::atan2(across.norm(), nose.dot(want));
            let axis =
                if across.norm() > 1e-9 { across.unit() } else { s.attitude.rotate(vec3(1.0, 0.0, 0.0)) };
            // Slower the closer it gets, so that it does not swing past.
            let most = if self.landing() { LANDING_TURN_RATE } else { TURN_RATE };
            let rate = (angle / (4.0 * DT)).min(most);
            self.bodies[0].state.spin = s.attitude.conj().rotate(axis * rate);
        }
        if let Some(left) = self.boost_left {
            if self.bodies[0].ignition != Ignition::Burning {
                self.boost_left = None;
                return;
            }
            let burn = Burn { share: 1.0, running: true };
            let push = self.thrust(0, &burn, 0.0, here.air.pressure_pa);
            let m = self.rocket.mass(self.bodies[0].stages.clone(), &self.left).mass;
            let left = left - push / m * DT;
            self.boost_left = Some(left);
            let solid =
                matches!(self.rocket.stages[self.bodies[0].stages.end - 1].engine.kind, Kind::Solid { .. });
            if left <= 0.0 && !solid {
                self.boost_left = None;
                self.bodies[0].ignition = Ignition::Stopped;
                self.emit(0, EventKind::BoostEnd);
            }
        }
    }

    /// Low enough to fall back: from here on it is a descent like any other.
    pub(super) fn notice_return(&mut self) {
        let s = self.bodies[0].state;
        if self.in_orbit && self.flying_on && self.bodies[0].ignition != Ignition::Burning {
            let height = self.environment.planet.locate(s.position).0;
            if height < LOWEST_ORBIT_M && s.velocity.dot(s.position) < 0.0 {
                self.in_orbit = false;
                self.emit(0, EventKind::Entry);
            }
        }
    }
}

/// The attitude with the nose turned towards `want`, by this angle at most.
fn turned(attitude: Quat, want: Vec3, most: f64) -> Quat {
    let nose = attitude.rotate(vec3(0.0, 1.0, 0.0));
    let across = nose.cross(want);
    let angle = libm::atan2(across.norm(), nose.dot(want));
    if angle < 1e-9 {
        return attitude;
    }
    let axis = if across.norm() > 1e-9 { across.unit() } else { attitude.rotate(vec3(1.0, 0.0, 0.0)) };
    (Quat::about(axis, angle.min(most)) * attitude).unit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::moon::Moon;
    use crate::planets::{PLANETS, from_earth};
    use crate::rocket::{Build, Catalog};

    /// A flight put 1,000 km above Mars and falling ends there: once, with the speed of the fall.
    #[test]
    fn a_flight_into_mars_ends_there() {
        macro_rules! asset {
            ($p:literal) => {
                include_str!(concat!("../../../assets/", $p))
            };
        }
        let parts = Catalog::from_json(
            asset!("parts/catalogue.json"),
            asset!("propulsion/engines.json"),
            include_str!("../../tests/data/drag.json"),
            asset!("materials/densities.json"),
        )
        .unwrap();
        let build = r#"{"loose":true,"stages":[{"stack":["capsule_lantern","tank_storable","engine_topaz"]}]}"#;
        let rocket = parts.assemble(&Build::from_json(build).unwrap()).unwrap();
        let mut air = Environment::earth("calm", 3.0).unwrap();
        air.moon = Some(Moon::new(0.0));
        let pad = LaunchPad {
            latitude_deg: 28.6,
            longitude_deg: -80.6,
            rail_length_m: 1.0,
            elevation_deg: 90.0,
            azimuth_deg: 90.0,
        };
        let mut w = World::new(rocket, air, pad);
        let start = Some(Start::EarthOrbit { height_m: 400e3 });
        w.program(&Program { start, ..Program::default() }).unwrap();

        let i = PLANETS.iter().position(|p| p.name == "Mars").unwrap();
        let (mars, t) = (&PLANETS[i], w.time());
        let moves = (from_earth(i, t + 30.0) - from_earth(i, t - 30.0)) * (1.0 / 60.0);
        let (ground, height, down) = (mars.radius[0], 1000e3, 4000.0);
        let turned = |r| w.environment.moon.as_ref().unwrap().turned(r);
        let place = turned(from_earth(i, t) + vec3(0.0, 0.0, ground + height));
        let speed = turned(moves - vec3(0.0, 0.0, down));
        (w.bodies[0].state.position, w.bodies[0].state.velocity) = (place, speed);

        w.sync_in(&[Command::FlyOn]);
        w.run(1000.0);
        let hits: Vec<_> = w
            .sync_out()
            .events
            .iter()
            .filter_map(|e| match e.kind {
                EventKind::HitBody { name, speed_m_s } => Some((name, speed_m_s, e.time_s)),
                _ => None,
            })
            .collect();
        let want = libm::sqrt(down * down + 2.0 * mars.mu * (1.0 / ground - 1.0 / (ground + height)));
        println!("{hits:?}, by energy {want:.0} m/s");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].0, "Mars");
        assert!((hits[0].1 / want - 1.0).abs() < 0.01);
        assert!(w.bodies[0].phase == Phase::Down && w.finished());
    }
}
