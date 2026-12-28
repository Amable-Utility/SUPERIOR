//! What each part does to the whole rocket: its weight, its share of the drag, of the lift that keeps the rocket
//! straight, and of what turns it about its long axis.

use crate::rocket::Rocket;
use crate::{aero, drag};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct Effect {
    /// Set of side boosters it belongs to. The values are for the whole set.
    pub side: Option<usize>,
    pub stage: usize,
    /// Position in the stage's stack, or in its list of side parts if `surface` is true.
    pub index: usize,
    pub surface: bool,
    /// Loaded.
    pub mass_kg: f64,
    /// Balance point from the nose tip.
    pub balance_m: f64,
    /// Drag coefficient on the rocket's widest cross-section.
    pub cd: f64,
    /// Lift per radian on the same area, and where it acts from the nose tip.
    pub lift: f64,
    pub pressure_m: Option<f64>,
    /// Turns per second it would settle at alone, per m/s of speed.
    pub spins: f64,
    /// How strongly it holds back spinning, on the area and width of the rocket.
    pub holds_spin: f64,
}

/// The complete rocket on the pad, at this Mach number. Empty for the reference rockets.
pub fn effects(r: &Rocket, mach: f64) -> Vec<Effect> {
    let all = 0..r.stages.len();
    let body = drag::stage_pieces(r, all.clone(), mach);
    let (area, wide) = (r.area, 2.0 * r.radius);
    let mut out = vec![];
    for (k, c) in r.sections.iter().enumerate() {
        let (from, to) = (c.front, c.front + c.length);
        // Every place belongs to one part only.
        let last = !r.sections[k + 1..].iter().any(|n| !n.surface);
        let here = |x: f64| x >= from - 1e-9 && (x < to - 1e-9 || (last && x <= to + 1e-6));
        let mut e = Effect {
            side: None,
            stage: c.stage,
            index: c.index,
            surface: c.surface,
            mass_kg: c.lump.mass,
            balance_m: c.lump.station,
            cd: 0.0,
            lift: 0.0,
            pressure_m: None,
            spins: 0.0,
            holds_spin: 0.0,
        };
        if let Some((_, _)) = c.fins {
            let before =
                r.sections.iter().filter(|x| x.stage == c.stage && x.index < c.index && x.fins.is_some());
            let fins = r.stages[c.stage].fins.get(before.count());
            let Some(f) = fins else { continue };
            e.cd = drag::fin_area(f, r.length, mach) / area;
            let (lift, at) = aero::fin_lift(f, area, mach);
            (e.lift, e.pressure_m) = (lift, Some(at));
            let (slope, arm) = aero::roll_slope(f, area, mach);
            e.holds_spin = slope * arm * arm / (wide * wide);
            e.spins = libm::sin(f.cant_deg.to_radians()) / arm / core::f64::consts::TAU;
        } else if let Some((legs, _)) = &c.legs {
            let (force, _) = legs.air(2.0, crate::math::vec3(0.0, 1.0, 0.0), crate::math::Vec3::ZERO, 0.0);
            e.cd = -force.y / area;
        } else if c.rides.is_some() {
            // Shut air brakes lie flat against the body.
        } else {
            for l in r.stages[c.stage].loads.iter().filter(|l| here(l.full.station)) {
                let m = e.mass_kg + l.full.mass;
                e.balance_m = (e.balance_m * e.mass_kg + l.full.station * l.full.mass) / m;
                e.mass_kg = m;
            }
            e.cd = body.iter().filter(|p| here(p.0)).map(|p| p.1).sum::<f64>() / area;
            let mut moment = 0.0;
            for s in r.shoulders.iter().filter(|s| here(s.station)) {
                let slope = 2.0 * s.change / (r.radius * r.radius);
                e.lift += slope;
                moment += slope * s.station;
            }
            e.pressure_m = (e.lift.abs() > 1e-9).then(|| moment / e.lift);
        }
        out.push(e);
    }
    for (k, s) in r.sides.iter().enumerate() {
        let count = f64::from(s.count);
        let share = count * s.rocket.area / area;
        out.extend(effects(&s.rocket, mach).into_iter().map(|e| Effect {
            side: Some(k),
            mass_kg: count * e.mass_kg,
            balance_m: s.front + e.balance_m,
            cd: share * e.cd,
            lift: share * e.lift,
            pressure_m: e.pressure_m.map(|m| s.front + m),
            spins: 0.0,
            holds_spin: share * e.lift * s.off * s.off / (wide * wide),
            ..e
        }));
    }
    out
}
