//! Coming down on Earth on the engine. It has to keep running all the way: once it is off, nothing on board could
//! hold the rocket tail first against the wind. So it must be able to push with less than the rocket weighs.

use super::*;
use crate::guidance::swivel;

/// Share of the push to spare that the braking is planned with.
const PLANNED: f64 = 0.55;
/// Speed of the last metre, and of the drop with the engine off that ends it.
const SET_DOWN: f64 = 0.8;
const DROP: f64 = 1.8;
/// How briskly a wrong speed is put right, 1/s: down, and along the ground.
const PULL: f64 = 1.5;
const LEVEL_PULL: f64 = 0.5;
/// The air may turn the rocket at most this hard, as a share of what the swivelling engine can do, when it
/// leans ten degrees out of the wind.
const HELD: f64 = 0.5;
/// Legs swing out this long before the ground, at the speed it has.
const LEGS_AT_S: f64 = 4.0;

impl World {
    pub(super) fn begin_home(&mut self, i: usize) {
        let b = &self.bodies[i];
        let e = &self.ship(b).stages[b.stages.end - 1].engine;
        let here = self.environment.at(b.state.position);
        let m = self.ship(b).mass(b.stages.clone(), self.tanks(b));
        let least =
            e.thrust(b.burn_time.max(5.0), e.throttle[0], here.air.pressure_pa) * f64::from(b.engines);
        let most = e.thrust(b.burn_time.max(5.0), e.throttle[1], here.air.pressure_pa) * f64::from(b.engines);
        let weight = m.mass * here.gravity.norm();
        let steers = e.gimbal_deg > 0.0 && !matches!(e.kind, Kind::Solid { .. } | Kind::None);
        if b.phase != Phase::Flying
            || !steers
            || least > 0.9 * weight
            || most < 1.2 * weight
            || i == 0 && self.in_orbit
        {
            return self.emit(i, EventKind::NoLanding);
        }
        if i == 0 {
            self.guide = None;
            self.orders.hold_speed = None;
        }
        if b.ignition != Ignition::Burning {
            self.ignite(i);
        }
        self.bodies[i].home = self.bodies[i].ignition == Ignition::Burning;
        if !self.bodies[i].home {
            self.emit(i, EventKind::NoLanding);
        }
    }

    /// Dropped stages that are to come back light their engines once the rest is out of the way.
    pub(super) fn bring_back(&mut self) {
        for i in 1..self.bodies.len() {
            if self.bodies[i].back_at.is_some_and(|t| self.time() >= t) {
                self.bodies[i].back_at = None;
                self.begin_home(i);
            }
        }
    }

    /// The legs of what still flies together swing out, if any are folded.
    pub(super) fn legs_out(&mut self, i: usize) {
        let stages = self.bodies[i].stages.clone();
        let mut any = false;
        let ship = match &self.bodies[i].dropped {
            Some(d) => &mut *self.rocket.sides[d.set].rocket,
            None => &mut self.rocket,
        };
        for l in ship.stages[stages].iter_mut().flat_map(|s| &mut s.legs) {
            any |= !l.out;
            l.out = true;
        }
        if any {
            self.emit(i, EventKind::LegsOut);
        }
    }

    /// Torque of the air that turns it round, falling tail first at 1 m/s and leaning ten degrees, with its legs out.
    fn turned_by_air(&self, i: usize, here: &Surroundings, cg: f64) -> f64 {
        let ship = self.ship(&self.bodies[i]);
        let stages = self.bodies[i].stages.clone();
        let flow = vec3(0.17, -0.985, 0.0);
        let mut torque = aero::air_load(ship, stages.clone(), cg, &here.air, flow, Vec3::ZERO).torque.z;
        for l in ship.stages[stages].iter().flat_map(|s| &s.legs).filter(|l| !l.out) {
            let open = crate::legs::Legs { out: true, ..l.clone() };
            let by = |l: &crate::legs::Legs| l.air(here.air.density_kg_m3, flow, Vec3::ZERO, cg).1.z;
            torque += by(&open) - by(l);
        }
        -torque
    }

    /// Every step with the engine burning: how hard to push, and where to point.
    pub(super) fn steer_home(&mut self, i: usize, here: &Surroundings, m: &MassProperties) {
        let b = &self.bodies[i];
        let up = here.compass.up;
        let v = b.state.velocity - here.ground_velocity;
        let sink = -v.dot(up);
        let along = v + up * sink;
        let still = self.environment.planet_attitude(self.time()).conj();
        let gap = (self.lowest_point(b) - self.environment.rise(still.rotate(b.state.position))).max(0.0);
        let g = here.gravity.norm();
        if gap < LEGS_AT_S * sink + 5.0 {
            self.legs_out(i);
        }
        let b = &self.bodies[i];
        let e = &self.ship(b).stages[b.stages.end - 1].engine;
        if sink > 0.0 && v.dot(v) + 2.0 * g * gap < DROP * DROP {
            self.bodies[i].ignition = Ignition::Stopped;
            return;
        }
        let push =
            |level: f64| e.thrust(b.burn_time, level, here.air.pressure_pa) * f64::from(b.engines) / m.mass;
        let [low, high] = e.throttle;
        let (least, most) = (push(low), push(high));
        let arm = self.ship(b).stages[b.stages.end - 1].back - m.station;
        // Falling tail first, fins and open legs turn it round. Only as fast as the engine can hold against that.
        let turns = self.turned_by_air(i, here, m.station).max(1e-6);
        let holds = HELD * g * m.mass * sin(e.gimbal_deg.to_radians()) * arm;
        let safe = libm::sqrt(holds / turns);
        let brake = (PLANNED * (most - g)).max(0.5);
        let plan = SET_DOWN + libm::sqrt(2.0 * brake * (gap - 1.0).max(0.0));
        let want = plan.min(safe);
        // Slowing down along the plan takes this push all the time; the rest only puts errors right.
        let slows = if plan < safe && gap > 1.0 { brake * (sink / plan).clamp(0.0, 1.2) } else { 0.0 };
        let lift = (g + slows + PULL * (sink - want)).clamp(least, most);
        let mut aside = along * -LEVEL_PULL;
        let room = 0.25 * lift.max(3.0);
        if aside.norm() > room {
            aside = aside * (room / aside.norm());
        }
        let aim = up * lift.max(1.0) + aside;
        let level = low + (high - low) * ((aim.norm() - least) / (most - least)).clamp(0.0, 1.0);
        let aim_body = b.state.attitude.conj().rotate(aim.unit());
        let hold = push(level) * m.mass * arm;
        let mut turn = swivel(aim_body, b.state.spin, e.gimbal_deg, hold, m.transverse);
        // The turning force of the air shows in the readings of the gyroscopes. The engine leans against it.
        let wind = b.state.attitude.conj().rotate(b.state.velocity - here.air_velocity);
        let air =
            aero::air_load(self.ship(b), b.stages.clone(), m.station, &here.air, wind, b.state.spin).torque;
        turn = [turn[0] - air.z / hold, turn[1] + air.x / hold];
        let (size, limit) = (libm::hypot(turn[0], turn[1]), sin(e.gimbal_deg.to_radians()));
        if size > limit {
            turn = turn.map(|x| x * limit / size);
        }
        self.bodies[i].throttle = level;
        self.bodies[i].swivel = turn;
    }
}
