//! A wing of cloth that glides and steers: it takes the rocket back to the pad and sets it down into the wind.

use super::*;

/// Lift factor of a cloth wing flying by itself, and with both brakes pulled.
const LIFT: f64 = 0.55;
const LIFT_BRAKED: f64 = 1.0;
/// Drag factor of the open cells, the cloth and the lines, and what pulled brakes add.
const DRAG: f64 = 0.11;
const DRAG_BRAKED: f64 = 0.15;
/// How much worse than an ideal wing of its shape it makes lift.
const SPAN_SHARE: f64 = 0.85;

/// Steepest bank, and how fast it rolls into it, rad and rad/s.
const BANK: f64 = 0.45;
const ROLL: f64 = 0.5;
/// Seconds before the ground at which it turns into the wind, and rounds out.
const TURN_IN_S: f64 = 26.0;
const FINAL_S: f64 = 18.0;
const STRAIGHT_S: f64 = 4.0;
const ROUND_OUT_S: f64 = 1.2;

/// Lift and drag factor of a cloth wing, with the brakes pulled by this share.
pub fn factors([span, chord]: [f64; 2], braked: f64) -> [f64; 2] {
    let lift = LIFT + (LIFT_BRAKED - LIFT) * braked;
    [lift, DRAG + DRAG_BRAKED * braked + lift * lift / (PI * SPAN_SHARE * span / chord)]
}

/// What its pilot, a small computer, is doing.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Glide {
    pub bank: f64,
    pub braked: f64,
}

impl World {
    /// The cloth wing that is out, if any.
    fn cloth(&self, i: usize) -> Option<[f64; 2]> {
        let b = &self.bodies[i];
        self.ship(b).parachutes.get(b.released.checked_sub(1)?)?.wing
    }

    /// Lift area of the cloth wing, and the drag area that its brakes add. It fills like a parachute.
    pub(super) fn lift(&self, i: usize, speed: f64) -> [f64; 2] {
        let b = &self.bodies[i];
        let Some(w) = self.cloth(i) else { return [0.0; 2] };
        let area = w[0] * w[1];
        let across = (4.0 * area / PI).sqrt();
        let open = area * aero::parachute_fill(across, speed, self.time() - b.released_at);
        let (free, now) = (factors(w, 0.0), factors(w, b.glide.braked));
        [open * now[0], open * (now[1] - free[1])]
    }

    /// Every step under a cloth wing: which way to bank, and when to round out.
    pub(super) fn steer_glide(&mut self, i: usize) {
        if self.cloth(i).is_none() || self.bodies[i].phase != Phase::Flying {
            return;
        }
        let b = &self.bodies[i];
        let here = self.environment.at(b.state.position);
        let still = self.environment.planet_attitude(self.time()).conj();
        let at = still.rotate(b.state.position);
        let level = |v: Vec3| [v.dot(self.pad_compass.east), v.dot(self.pad_compass.north)];
        let from_pad = level(at - self.foot);
        let wind = level(still.rotate(here.air_velocity - here.ground_velocity));
        let flies = level(still.rotate(b.state.velocity - here.air_velocity));
        let sink = -(b.state.velocity - here.ground_velocity).dot(here.compass.up);
        let gap = (self.lowest_point(b) - self.environment.rise(at)).max(0.0);
        let size = |v: [f64; 2]| libm::hypot(v[0], v[1]);
        let (speed, blows) = (size(flies), size(wind));
        let to_ground = gap / sink.max(0.5);

        // It lands against the wind. In still air any way is as good, so it keeps to the one towards the pad.
        let against = if blows > 0.5 {
            wind.map(|x| -x / blows)
        } else {
            let d = size(from_pad).max(1.0);
            from_pad.map(|x| -x / d)
        };
        let wanted = if to_ground < TURN_IN_S {
            // Into the wind, and back onto the line through the pad.
            let side = [-against[1], against[0]];
            let beside = from_pad[0] * side[0] + from_pad[1] * side[1];
            // With height to spare it weaves, so that it does not fly past.
            let to_go = -from_pad[0] * against[0] - from_pad[1] * against[1];
            let could = (speed - blows).max(1.0) * (to_ground - 0.5 * ROUND_OUT_S);
            let spare =
                if to_ground < STRAIGHT_S { 0.0 } else { 1.0 - (to_go / could).clamp(0.5, 1.0).powi(2) };
            let lean = libm::sqrt(spare).max((beside / 40.0).abs().min(0.8)).copysign(-beside);
            let ahead = libm::sqrt(1.0 - lean * lean);
            [0, 1].map(|k| against[k] * ahead + side[k] * lean)
        } else {
            // Towards the place where the last straight line begins, held against the wind from the side.
            let back = (speed - blows) * FINAL_S;
            let to = [0, 1].map(|k| -against[k] * back - from_pad[k]);
            let far = size(to).max(1.0);
            let to = to.map(|x| x / far);
            let side = [-to[1], to[0]];
            let drift = wind[0] * side[0] + wind[1] * side[1];
            let lean = (-drift / speed.max(1.0)).clamp(-0.9, 0.9);
            let ahead = libm::sqrt(1.0 - lean * lean);
            [0, 1].map(|k| to[k] * ahead + side[k] * lean)
        };
        // Positive to the right.
        let cross = flies[1] * wanted[0] - flies[0] * wanted[1];
        let off = libm::atan2(cross, flies[0] * wanted[0] + flies[1] * wanted[1]);
        let rounding = to_ground < ROUND_OUT_S;
        let bank = if rounding || speed < 1.0 { 0.0 } else { (0.8 * off).clamp(-BANK, BANK) };
        let g = &mut self.bodies[i].glide;
        g.bank += (bank - g.bank).clamp(-ROLL * DT, ROLL * DT);
        let pull = if rounding { DT / 0.8 } else { 0.0 };
        g.braked = (g.braked + pull).min(1.0);
    }
}

/// Which way the lift points, seen by something that moves like this through the air.
pub(super) fn lifts(through_air: Vec3, up: Vec3, bank: f64) -> Vec3 {
    let along = through_air.unit();
    let over = up - along * up.dot(along);
    if over.norm() < 1e-3 {
        // Falling straight down it has no front yet. Any will do.
        return along
            .cross(if along.x.abs() < 0.9 { vec3(1.0, 0.0, 0.0) } else { vec3(0.0, 1.0, 0.0) })
            .unit();
    }
    let over = over.unit();
    over * libm::cos(bank) + along.cross(over) * libm::sin(bank)
}
