//! Air forces on a rocket of any shape at any angle.
//!
//! Lift from nose, boat tail and fins follows Barrowman, corrected for Mach number. Each surface
//! sees its own local airflow, so spin and tumbling are damped without a separate formula. Bodies
//! flying sideways also get cross-flow drag. Axial drag comes from the rocket's shape, see `drag`,
//! or for the reference rockets from their published table.

use crate::atmosphere::Air;
use crate::math::{Vec3, interp, smoothstep, vec3};
use crate::rocket::{Fins, MassProperties, Rocket};
use libm::{cos, sin, sqrt};
use std::ops::Range;

/// Drag of a cylinder across the flow. Handbook value for long bodies.
const CROSS_FLOW_CD: f64 = 1.1;
/// A flat plate square to the flow, as wide as it is long (Hoerner, Fluid-Dynamic Drag, 1965).
const PLATE_CD: f64 = 1.17;
/// Extra drag of a spent stage's open front end. Estimated.
const BLUNT_FRONT_CD: f64 = 0.7;
/// Drag of a blunt capsule, slow and supersonic. Handbook values for a round shield.
const CAPSULE_CD: [f64; 2] = [0.95, 1.5];
/// Radius of the heat shield's curve, in capsule diameters. 1.2 is the usual shape.
const SHIELD_CURVATURE: f64 = 1.2;
const BODY_SLICES: usize = 8;

#[derive(Clone, Copy, Debug)]
pub struct AirLoad {
    /// Body frame: y towards the nose.
    pub force: Vec3,
    /// About the centre of gravity.
    pub torque: Vec3,
}

/// Lift slope per radian and the station where it acts.
#[derive(Clone, Copy)]
struct Surface {
    slope: f64,
    station: f64,
    /// Fins still work when flying backwards; a nose or boat tail does not.
    either_way: bool,
    /// Pushes along the body's z axis only.
    planar: bool,
}

/// Subsonic: Barrowman with the Prandtl-Glauert correction. Supersonic: thin-wing theory with a
/// tip loss, never more than the slender-wing limit the subsonic formula reaches at Mach 1.
fn fin_surface(f: &Fins, area: f64, mach: f64) -> Surface {
    if f.tube {
        return tube_surface(f, area, mach);
    }
    let body_radius = f.body_radius;
    let n = f64::from(f.count);
    let beta = sqrt((1.0 - mach * mach).abs());
    let fin_area = f.span * (f.root + f.tip) / 2.0;
    let aspect = 2.0 * f.span * f.span / fin_area;
    let slender = n * core::f64::consts::PI * f.span * f.span / area;
    let alone = if mach < 1.0 {
        let k = beta * 2.0 * f.mid_line() / (f.root + f.tip);
        slender / (1.0 + sqrt(1.0 + k * k))
    } else if beta * aspect <= 1.0 {
        slender / 2.0
    } else {
        let thin = n / 2.0 * 4.0 / beta * (fin_area / area) * (1.0 - 1.0 / (2.0 * beta * aspect));
        thin.min(slender / 2.0)
    };
    // Lift acts a quarter of the way along the chord, moving back towards the middle above Mach 1.
    let chord = 2.0 / 3.0 * (f.root + f.tip - f.root * f.tip / (f.root + f.tip));
    let chord_front = f.leading_edge + f.sweep * (f.root + 2.0 * f.tip) / (3.0 * (f.root + f.tip));
    let fast = mach.max(2.0);
    let ba = (sqrt(fast * fast - 1.0) * aspect).max(1.0);
    let back = (ba - 0.67) / (2.0 * ba - 1.0);
    let along = 0.25 + (back - 0.25) * smoothstep((mach - 0.5) / 1.5);
    Surface {
        slope: alone * (1.0 + body_radius / (f.span + body_radius)),
        station: chord_front + along * chord,
        either_way: true,
        planar: f.planar,
    }
}

/// Open tubes around the body. A ring lifts twice as much as a flat wing as wide and as deep (Ribner), whichever way
/// it is turned. What the tubes and the body do to each other is left out.
fn tube_surface(f: &Fins, area: f64, mach: f64) -> Surface {
    let (n, wide, deep) = (f64::from(f.count), f.span, f.root);
    let beta = sqrt((1.0 - mach * mach).abs());
    let aspect = wide / deep;
    let slender = n * core::f64::consts::PI * wide * wide / area;
    let slope = if mach < 1.0 {
        let k = beta * aspect / 2.0;
        2.0 * slender / (1.0 + sqrt(1.0 + k * k))
    } else if beta * aspect <= 1.0 {
        slender
    } else {
        (n * 8.0 / beta * wide * deep / area * (1.0 - 1.0 / (2.0 * beta * aspect))).min(slender)
    };
    let along = 0.25 + 0.25 * smoothstep((mach - 0.5) / 1.5);
    Surface { slope, station: f.leading_edge + along * deep, either_way: true, planar: false }
}

/// How hard a set of fins turns the rocket about its long axis: lift slope of all of them, each pushing its own way
/// round, and the arm they do it on.
pub fn roll_slope(f: &Fins, area: f64, mach: f64) -> (f64, f64) {
    let all = fin_surface(f, area, mach).slope;
    if f.tube {
        return (all, f.body_radius + 0.5 * f.span);
    }
    let both = 1.0 + f.body_radius / (f.span + f.body_radius);
    (2.0 * all / both, f.body_radius + 0.42 * f.span)
}

/// All that lifts. Where the player brought measured values for the complete rocket, ours are scaled and moved as a
/// whole until they agree: its parts keep their shares, so the air still damps turning.
fn surfaces(r: &Rocket, stages: Range<usize>, mach: f64) -> impl Iterator<Item = Surface> {
    let (mut k, mut shift) = (r.lift, 0.0);
    if !r.set_lift[0].is_empty() && stages == (0..r.stages.len()) {
        let sum = |(c, m): (f64, f64), s: Surface| (c + s.slope, m + s.slope * s.station);
        let (slope, moment) = own_surfaces(r, stages.clone(), mach).fold((0.0, 0.0), sum);
        k *= interp(&r.set_lift[0], mach) / slope;
        shift = interp(&r.set_lift[1], mach) - moment / slope;
    }
    own_surfaces(r, stages, mach).map(move |s| Surface {
        slope: s.slope * k,
        station: s.station + shift,
        ..s
    })
}

fn own_surfaces(r: &Rocket, stages: Range<usize>, mach: f64) -> impl Iterator<Item = Surface> {
    let r2 = r.radius * r.radius;
    let body = r.shoulders.iter().filter({
        let stages = stages.clone();
        move |s| stages.contains(&s.stage)
    });
    let body = body.map(move |s| Surface {
        slope: 2.0 * s.change / r2,
        station: s.station,
        either_way: false,
        planar: false,
    });
    let fins = r.stages[stages].iter().flat_map(move |s| &s.fins);
    body.chain(fins.map(move |f| fin_surface(f, r.area, mach)))
}

/// Lift of a set of fins per radian, as an area: multiply by the dynamic pressure to get N.
pub fn fin_lift_area(f: &Fins, mach: f64) -> f64 {
    fin_surface(f, 1.0, mach).slope
}

/// Lift slope and the station where it acts, for one set of fins on the area of the whole rocket.
pub fn fin_lift(f: &Fins, area: f64, mach: f64) -> (f64, f64) {
    let s = fin_surface(f, area, mach);
    (s.slope, s.station)
}

/// Total lift slope per radian and centre of pressure from the nose tip, near zero angle.
pub fn centre_of_pressure(r: &Rocket, stages: Range<usize>, mach: f64) -> (f64, f64) {
    let (mut slope, mut moment) = surfaces(r, stages.clone(), mach)
        .fold((0.0, 0.0), |(c, m), s| (c + s.slope, m + s.slope * s.station));
    for (_, s) in r.sides_on(&stages) {
        let (one, at) = centre_of_pressure(&s.rocket, 0..1, mach);
        let all = f64::from(s.count) * one * s.rocket.area / r.area;
        slope += all;
        moment += all * (s.front + at);
    }
    (slope, moment / slope)
}

/// `through_air` is the velocity of the centre of gravity through the air, body frame.
pub fn air_load(
    r: &Rocket,
    stages: Range<usize>,
    cg: f64,
    air: &Air,
    through_air: Vec3,
    spin: Vec3,
) -> AirLoad {
    let speed = through_air.norm();
    let mut out = own_load(r, stages.clone(), cg, air, through_air, spin);
    if speed > 0.0 && air.density_kg_m3 > 0.0 {
        crate::sides::air_load(r, &stages, cg, air, through_air, spin, &mut out);
    }
    out
}

/// Without what stands on its sides.
fn own_load(r: &Rocket, stages: Range<usize>, cg: f64, air: &Air, through_air: Vec3, spin: Vec3) -> AirLoad {
    let speed = through_air.norm();
    let mut out = AirLoad { force: Vec3::ZERO, torque: Vec3::ZERO };
    if speed == 0.0 || air.density_kg_m3 == 0.0 {
        return out;
    }
    let half_rho = 0.5 * air.density_kg_m3;
    let mach = air.mach(speed);

    if r.capsule && stages == (0..1) {
        // Pressure on the round heat shield acts through the centre of its sphere, well above the
        // centre of gravity, so a lone capsule swings round to fall blunt end first.
        let centre = r.stages[0].back - SHIELD_CURVATURE * 2.0 * r.stages[0].radius;
        let cd = CAPSULE_CD[0] + (CAPSULE_CD[1] - CAPSULE_CD[0]) * smoothstep((mach - 0.6) / 0.8);
        let v = through_air + spin.cross(vec3(0.0, cg - centre, 0.0));
        let force = v * (-half_rho * cd * r.frontal_area(stages) * v.norm());
        return AirLoad { force, torque: vec3(0.0, cg - centre, 0.0).cross(force) };
    }

    // Sideways flow at a station, including the part caused by spin.
    let sideways = |station: f64| {
        let v = through_air + spin.cross(vec3(0.0, cg - station, 0.0));
        vec3(v.x, 0.0, v.z)
    };
    let mut push = |station: f64, force: Vec3| {
        out.force += force;
        out.torque += vec3(0.0, cg - station, 0.0).cross(force);
    };

    for s in surfaces(r, stages.clone(), mach) {
        let ahead = if s.either_way { through_air.y.abs() } else { through_air.y.max(0.0) };
        let mut v = sideways(s.station);
        if s.planar {
            // `slope` is averaged over all roll angles. Face on, a flat pair gives twice that.
            v = vec3(0.0, 0.0, 2.0 * v.z);
        }
        push(s.station, v * (-half_rho * r.area * s.slope * ahead));
    }

    let (front, back) = (r.stages[stages.start].front, r.stages[stages.end - 1].back);
    let slice = (back - front) / BODY_SLICES as f64;
    for i in 0..BODY_SLICES {
        let station = front + (i as f64 + 0.5) * slice;
        let width = 2.0 * r.radius_at(station);
        let v = sideways(station);
        push(station, v * (-half_rho * CROSS_FLOW_CD * width * slice * v.norm()));
    }

    // The lift of fins fades as they turn across the flow. What is left then is the drag of a flat plate, which grows
    // with the square of the flow through its plane (Polhamus, NASA TN D-3767, splits lift the same way). That fins and
    // body stand in each other's way is left out.
    for f in r.stages[stages.clone()].iter().flat_map(|s| &s.fins) {
        if f.tube {
            // Seen from the side, half of the ring of tubes stands behind the body.
            let v = sideways(f.leading_edge + f.root / 2.0);
            let seen = f64::from(f.count) / 2.0 * f.span * f.root;
            push(f.leading_edge + f.root / 2.0, v * (-half_rho * CROSS_FLOW_CD * seen * v.norm()));
            continue;
        }
        let (a, b) = (f.root, f.tip);
        let middle = (f.sweep * (a + 2.0 * b) + a * a + a * b + b * b) / (3.0 * (a + b));
        let v = sideways(f.leading_edge + middle);
        let step = 2.0 * core::f64::consts::PI / f64::from(f.count);
        let first = if f.planar { 0.0 } else { step / 2.0 };
        let mut force = Vec3::ZERO;
        for k in 0..f.count {
            let at = first + step * f64::from(k);
            let across = vec3(-sin(at), 0.0, cos(at));
            let through = v.dot(across);
            force += across * (-half_rho * PLATE_CD * (a + b) / 2.0 * f.span * through * through.abs());
        }
        push(f.leading_edge + middle, force);
    }

    // Fins resist turning about the long axis. Set at an angle, they also cause it.
    for f in r.stages[stages.clone()].iter().flat_map(|s| &s.fins) {
        let (slope, arm) = roll_slope(f, r.area, mach);
        let lean = f.cant_deg.to_radians();
        let push = half_rho * speed * r.area * slope * (sin(lean) * through_air.y - arm * spin.y);
        out.torque.y += push * cos(lean) * arm;
        out.force.y -= push * sin(lean);
    }

    for legs in r.stages[stages.clone()].iter().flat_map(|s| &s.legs) {
        let (force, torque) = legs.air(air.density_kg_m3, through_air, spin, cg);
        out.force += force;
        out.torque += torque;
    }

    for b in r.stages[stages.clone()].iter().flat_map(|s| &s.brakes) {
        let (force, torque) = b.air(air, through_air, cg);
        out.force += force;
        out.torque += torque;
    }

    let blunt = if stages.start == 0 { 0.0 } else { BLUNT_FRONT_CD };
    let cd = r.drag_coefficient(&stages, mach) + blunt;
    out.force.y -= half_rho * r.frontal_area(stages) * cd * speed * through_air.y;
    out
}

/// Fastest rate, per second, at which the air can damp this motion. Used to choose step size.
pub fn settling_rate(r: &Rocket, stages: Range<usize>, m: &MassProperties, air: &Air, speed: f64) -> f64 {
    let length = r.stages[stages.end - 1].back - r.stages[stages.start].front;
    let (slope, _) = centre_of_pressure(r, stages.clone(), 1.0);
    let k = air.density_kg_m3 * speed * r.area * slope.max(1.0);
    let arm = r.stages[stages.clone()]
        .iter()
        .flat_map(|s| &s.fins)
        .map(|f| f.body_radius + 0.42 * f.span)
        .chain(r.sides_on(&stages).map(|(_, s)| s.off + s.rocket.radius))
        .fold(0.0, f64::max);
    (k * length * length / (4.0 * m.transverse)).max(k * arm * arm / m.axial).max(k / m.mass)
}

/// Inflated share of a parachute's area, `age` seconds after release.
pub fn parachute_fill(diameter: f64, speed: f64, age: f64) -> f64 {
    // A canopy opens in the time it takes to fly about 8 of its own diameters.
    let time = (8.0 * diameter / speed.max(1.0)).max(0.05);
    let x = (age / time).min(1.0);
    x * x
}
