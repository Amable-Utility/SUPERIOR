//! Air forces on a rocket of any shape at any angle.
//!
//! Lift from nose, boat tail and fins follows Barrowman, corrected for Mach number. Each surface
//! sees its own local airflow, so spin and tumbling are damped without a separate formula. Bodies
//! flying sideways also get cross-flow drag. Axial drag comes from the rocket's Mach table.

use crate::atmosphere::Air;
use crate::math::{Vec3, smoothstep, vec3};
use crate::rocket::{Fins, MassProperties, Rocket};
use libm::sqrt;
use std::ops::Range;

/// Drag of a cylinder across the flow. Handbook value for long bodies.
const CROSS_FLOW_CD: f64 = 1.1;
/// Extra drag of a spent stage's open front end. Estimated.
const BLUNT_FRONT_CD: f64 = 0.7;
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
}

/// Subsonic: Barrowman with the Prandtl-Glauert correction. Supersonic: thin-wing theory with a
/// tip loss, never more than the slender-wing limit the subsonic formula reaches at Mach 1.
fn fin_surface(f: &Fins, body_radius: f64, area: f64, mach: f64) -> Surface {
    let n = f64::from(f.count);
    let beta = sqrt((1.0 - mach * mach).abs());
    let fin_area = f.span * (f.root + f.tip) / 2.0;
    let aspect = 2.0 * f.span * f.span / fin_area;
    let across = f.span / (2.0 * body_radius);
    let slender = 4.0 * n * across * across;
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
    }
}

fn surfaces(r: &Rocket, stages: Range<usize>, mach: f64) -> impl Iterator<Item = Surface> {
    let nose = (stages.start == 0).then(|| Surface { slope: 2.0, station: r.nose / 2.0, either_way: false });
    let tail = r.boat_tail.filter(|_| stages.end == r.stages.len()).map(|b| {
        let k = b.end_radius / r.radius;
        let along = (1.0 + (1.0 - 1.0 / k) / (1.0 - 1.0 / (k * k))) / 3.0;
        Surface { slope: 2.0 * (k * k - 1.0), station: b.station + b.length * along, either_way: false }
    });
    let fins = r.stages[stages].iter().flat_map(move |s| &s.fins);
    let fins = fins.map(move |f| fin_surface(f, r.radius, r.area, mach));
    nose.into_iter().chain(tail).chain(fins)
}

/// Total lift slope per radian and centre of pressure from the nose tip, near zero angle.
pub fn centre_of_pressure(r: &Rocket, stages: Range<usize>, mach: f64) -> (f64, f64) {
    let (slope, moment) =
        surfaces(r, stages, mach).fold((0.0, 0.0), |(c, m), s| (c + s.slope, m + s.slope * s.station));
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
    let mut out = AirLoad { force: Vec3::ZERO, torque: Vec3::ZERO };
    if speed == 0.0 || air.density_kg_m3 == 0.0 {
        return out;
    }
    let half_rho = 0.5 * air.density_kg_m3;
    let mach = air.mach(speed);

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
        push(s.station, sideways(s.station) * (-half_rho * r.area * s.slope * ahead));
    }

    let (front, back) = (r.stages[stages.start].front, r.stages[stages.end - 1].back);
    let slice = (back - front) / BODY_SLICES as f64;
    for i in 0..BODY_SLICES {
        let station = front + (i as f64 + 0.5) * slice;
        let width = 2.0 * r.radius * if station < r.nose { sqrt(station / r.nose) } else { 1.0 };
        let v = sideways(station);
        push(station, v * (-half_rho * CROSS_FLOW_CD * width * slice * v.norm()));
    }

    let mut roll_damping = 0.0;
    for f in r.stages[stages.clone()].iter().flat_map(|s| &s.fins) {
        let arm = r.radius + 0.42 * f.span;
        let both = 1.0 + r.radius / (f.span + r.radius);
        roll_damping += 2.0 * fin_surface(f, r.radius, r.area, mach).slope / both * arm * arm;
    }
    out.torque.y -= half_rho * speed * r.area * roll_damping * spin.y;

    let blunt = if stages.start == 0 { 0.0 } else { BLUNT_FRONT_CD };
    out.force.y -= half_rho * r.area * (r.drag_coefficient(mach) + blunt) * speed * through_air.y;
    out
}

/// Fastest rate, per second, at which the air can damp this motion. Used to choose step size.
pub fn settling_rate(r: &Rocket, stages: Range<usize>, m: &MassProperties, air: &Air, speed: f64) -> f64 {
    let length = r.stages[stages.end - 1].back - r.stages[stages.start].front;
    let (slope, _) = centre_of_pressure(r, stages.clone(), 1.0);
    let k = air.density_kg_m3 * speed * r.area * slope.max(1.0);
    let arm =
        r.stages[stages].iter().flat_map(|s| &s.fins).map(|f| r.radius + 0.42 * f.span).fold(0.0, f64::max);
    (k * length * length / (4.0 * m.transverse)).max(k * arm * arm / m.axial).max(k / m.mass)
}

/// Inflated share of a parachute's area, `age` seconds after release.
pub fn parachute_fill(diameter: f64, speed: f64, age: f64) -> f64 {
    // A canopy opens in the time it takes to fly about 8 of its own diameters.
    let time = (8.0 * diameter / speed.max(1.0)).max(0.05);
    let x = (age / time).min(1.0);
    x * x
}
