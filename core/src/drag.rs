//! Drag of a rocket worked out from its shape: skin friction, the push on noses and shoulders, suction behind
//! blunt ends, and fins.
//!
//! The formulas are the usual handbook ones for slender rockets (Hoerner, Barrowman; collected in S. Niskanen,
//! "Development of an Open Source model rocket simulation software", 2009). Nothing in them is fitted to our
//! own tables. `core/tests/drag.rs` compares the two.
//!
//! Left out: rivets and cable tunnels.

use crate::math::interp;
use crate::rocket::{Edge, Rocket};
use core::f64::consts::PI;
use libm::{log, pow, sin, sqrt};
use std::ops::Range;

/// Sea-level air: speed of sound, m/s, and kinematic viscosity, m2/s.
const SOUND: f64 = 340.3;
const VISCOSITY: f64 = 1.461e-5;
/// Height of the bumps in ordinary paint, m.
pub const ROUGHNESS: f64 = 60e-6;
/// Speeds a table is made for, as Mach numbers.
const MACHS: [f64; 26] = [
    0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2, 1.3, 1.5, 1.75, 2.0,
    2.5, 3.0, 4.0, 5.0, 7.0, 10.0,
];

/// Friction per area of skin, for a surface this long.
fn friction(mach: f64, length: f64, bumps: f64) -> f64 {
    rub(mach, (mach.max(0.03) * SOUND * length / VISCOSITY).max(1e4), bumps / length)
}

/// The same from the Reynolds number and the height of the bumps as a share of the length.
fn rub(mach: f64, re: f64, bumps: f64) -> f64 {
    let smooth = 1.0 / pow(1.5 * log(re) - 5.6, 2.0);
    let rough = 0.032 * pow(bumps, 0.2);
    let m2 = mach * mach;
    if mach < 1.0 {
        smooth.max(rough) * (1.0 - 0.1 * m2)
    } else {
        (smooth / pow(1.0 + 0.15 * m2, 0.58)).max(rough / (1.0 + 0.18 * m2))
    }
}

/// Pressure where the air is brought to a stop, as a share of the dynamic pressure.
pub(crate) fn stagnation(mach: f64) -> f64 {
    let m2 = mach * mach;
    if mach < 1.0 {
        1.0 + m2 / 4.0 + m2 * m2 / 40.0
    } else {
        1.84 - 0.76 / m2 + 0.166 / (m2 * m2) + 0.035 / (m2 * m2 * m2)
    }
}

/// Suction behind a blunt end.
fn base(mach: f64) -> f64 {
    if mach < 1.0 { 0.12 + 0.13 * mach * mach } else { 0.25 / mach }
}

/// Push on a slope that widens at this angle, per area it adds to the front.
fn slope(s: f64, mach: f64) -> f64 {
    let fast = |m: f64| 2.1 * s * s + 0.5 * s / sqrt(m * m - 1.0);
    let slow = 0.8 * s * s;
    let at_one = s;
    let rise = 4.0 / 2.4 * (1.0 - 0.5 * at_one);
    let cd = if mach <= 1.0 {
        let a = (at_one - slow).max(1e-9);
        slow + a * pow(mach, rise / a)
    } else if mach < 1.3 {
        // A smooth curve between the two ends.
        let (h, u) = (0.3, (mach - 1.0) / 0.3);
        let (y1, d1) = (fast(1.3), -0.5 * s * 1.3 / pow(1.3 * 1.3 - 1.0, 1.5));
        let (u2, u3) = (u * u, u * u * u);
        (2.0 * u3 - 3.0 * u2 + 1.0) * at_one
            + (u3 - 2.0 * u2 + u) * h * rise
            + (3.0 * u2 - 2.0 * u3) * y1
            + (u3 - u2) * h * d1
    } else {
        fast(mach)
    };
    cd.min(0.85 * stagnation(mach)).max(0.0)
}

/// Push on a rounded edge that faces the wind.
fn edge(mach: f64) -> f64 {
    if mach < 0.9 {
        pow(1.0 - mach * mach, -0.417) - 1.0
    } else if mach < 1.0 {
        1.0 - 1.785 * (mach - 0.9)
    } else {
        let m2 = mach * mach;
        1.214 - 0.502 / m2 + 0.1095 / (m2 * m2)
    }
}

/// Drag of a turned body, as an area: multiply by the dynamic pressure to get N. `outline` holds (station,
/// radius). `closed` adds the suction behind its last point.
pub fn body_area(outline: &[(f64, f64)], whole_length: f64, closed: bool, mach: f64) -> f64 {
    body_pieces(outline, whole_length, closed, mach, |_| ROUGHNESS).iter().map(|p| p.1).sum()
}

/// The same, as (station, area) for every stretch of the outline. `bumps` gives the roughness at a station, m.
pub fn body_pieces(
    outline: &[(f64, f64)],
    whole_length: f64,
    closed: bool,
    mach: f64,
    bumps: impl Fn(f64) -> f64,
) -> Vec<(f64, f64)> {
    let widest = outline.iter().map(|p| p.1).fold(0.0, f64::max);
    if outline.len() < 2 || widest <= 0.0 {
        return vec![];
    }
    let stout = 1.0 + 0.5 * 2.0 * widest / whole_length;
    let (mut last, mut rub) = (0.0, 0.0);
    let mut all = vec![];
    for w in outline.windows(2) {
        let mut out = 0.0;
        let (dx, dr) = (w[1].0 - w[0].0, w[1].1 - w[0].1);
        // A flat face across the wind has no friction worth the name.
        if dx > 1e-5 {
            let now = bumps((w[0].0 + w[1].0) / 2.0);
            if now != last {
                (last, rub) = (now, friction(mach, whole_length, now) * stout);
            }
            out += rub * PI * (w[0].1 + w[1].1) * sqrt(dx * dx + dr * dr);
        }
        let ring = PI * (w[1].1 * w[1].1 - w[0].1 * w[0].1);
        if dr > 0.0 {
            out += ring * slope(dr / sqrt(dx * dx + dr * dr), mach);
        } else if dr < 0.0 {
            // A long taper lets the air close in behind it, a short one does not.
            let long = dx / (-2.0 * dr);
            out += -ring * base(mach) * ((3.0 - long) / 2.0).clamp(0.0, 1.0);
        }
        all.push(((w[0].0 + w[1].0) / 2.0, out));
    }
    if closed {
        let (at, end) = outline[outline.len() - 1];
        // Just inside, so that it counts for the last part.
        all.push((at - 1e-6, PI * end * end * base(mach)));
    }
    all
}

/// The same for a set of fins, or of open tubes.
pub fn fin_area(f: &crate::rocket::Fins, body_length: f64, mach: f64) -> f64 {
    if let Some(area) = f.set_drag_m2 {
        return area;
    }
    let bumps = f.rough_m.unwrap_or(ROUGHNESS);
    // What a blunt front edge meets, and how much suction the rear edge leaves.
    let (front, rear) = match f.edge {
        Edge::Square => (0.85 * stagnation(mach), 1.0),
        Edge::Rounded => (edge(mach), 0.5),
        Edge::Airfoil => (edge(mach), 0.0),
    };
    if f.tube {
        // Air rubs on the inside and the outside, and meets a ring-shaped edge.
        let round = PI * f.span;
        let skin = friction(mach, body_length.max(f.root), bumps) * 2.0 * round * f.root;
        return f64::from(f.count) * (skin + f.thickness * round * (front + base(mach) * rear));
    }
    let (n, plan) = (f64::from(f.count), f.span * (f.root + f.tip) / 2.0);
    let chord = (f.root + f.tip) / 2.0;
    let skin = friction(mach, body_length.max(chord), bumps) * (1.0 + 2.0 * f.thickness / chord) * 2.0 * plan;
    // An edge that leans back meets less of the wind.
    let lean = f.span * f.span / (f.span * f.span + f.sweep * f.sweep);
    n * (skin + f.thickness * f.span * (front * lean + base(mach) * rear))
}

/// Drag of the body of a run of stages as (station, area), with what the player set in place of our own.
pub fn stage_pieces(r: &Rocket, stages: Range<usize>, mach: f64) -> Vec<(f64, f64)> {
    let (front, back) = (r.stages[stages.start].front, r.stages[stages.end - 1].back);
    let mut outline = vec![(front, r.radius_at(front))];
    outline.extend(r.outline.iter().copied().filter(|p| p.0 > front && p.0 < back - 1e-5));
    outline.push((back, r.radius_at(back)));
    // A change of surface needs a point of its own.
    for x in r.rough.iter().flat_map(|s| [s.0, s.1]).filter(|&x| x > front + 1e-6 && x < back - 1e-5) {
        let i = outline.partition_point(|p| p.0 < x - 1e-9);
        if (outline[i].0 - x).abs() > 1e-9 {
            outline.insert(i, (x, r.radius_at(x)));
        }
    }
    let bumps = |x: f64| r.rough.iter().rfind(|s| x >= s.0 && x <= s.1).map_or(ROUGHNESS, |s| s.2);
    let mut all = body_pieces(&outline, back - front, true, mach, bumps);
    for &(a, b, area) in r.set_drag.iter().filter(|s| s.0 >= front - 1e-6 && s.1 <= back + 1e-6) {
        all.retain(|p| p.0 < a || p.0 > b);
        all.push(((a + b) / 2.0, area));
    }
    all
}

/// Suction that running engines take away, as an area: a jet fills its share of the blunt end. That share is the mouth of
/// the nozzles over the base (Fleeman, "Tactical Missile Design"; Niskanen 2009 takes the width of the motor). Nothing
/// where the drag there is not ours.
pub fn filled(r: &Rocket, stages: &Range<usize>, engines: f64, mach: f64) -> f64 {
    let s = &r.stages[stages.end - 1];
    if let Some([off, on]) = r.drag_given.as_ref().filter(|_| *stages == (0..r.stages.len())) {
        let less = if on.is_empty() { 0.0 } else { interp(off, mach) - interp(on, mach) };
        return less * r.frontal_area(stages.clone());
    }
    if r.shape_drag.is_empty() || r.set_drag.iter().any(|d| d.1 >= s.back - 1e-6) {
        return 0.0;
    }
    let end = r.radius_at(s.back);
    r.drag_share * (engines * s.engine.mouth_m2).min(PI * end * end) * base(mach)
}

/// Cd against Mach for a run of stages, on their widest cross-section.
pub fn table(r: &Rocket, stages: Range<usize>) -> Vec<(f64, f64)> {
    let length = r.stages[stages.end - 1].back - r.stages[stages.start].front;
    let area = r.frontal_area(stages.clone());
    let one = |mach: f64| {
        let fins: f64 =
            r.stages[stages.clone()].iter().flat_map(|s| &s.fins).map(|f| fin_area(f, length, mach)).sum();
        (stage_pieces(r, stages.clone(), mach).iter().map(|p| p.1).sum::<f64>() + fins) / area
    };
    MACHS.iter().map(|&m| (m, one(m))).collect()
}

/// `sin` of an angle in degrees, for tests and labels.
pub fn slope_push(angle_deg: f64, mach: f64) -> f64 {
    slope(sin(angle_deg.to_radians()), mach)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The body of the RM-10 research rocket, polished, in the 8 by 6 foot tunnel at a Reynolds number of 30 million.
    /// Read off figure 6 of NACA Report 1160 (1954), to about 0.002. Nothing is adjusted to pass this.
    #[test]
    fn rm10_measured_above_mach_1() {
        // Mach, friction, pressure ahead of the base, base, total.
        let measured = [(1.49, 0.080, 0.046, 0.035, 0.156), (1.98, 0.073, 0.042, 0.036, 0.148)];
        let outline: Vec<_> =
            (0..=400).map(|i| 0.8133 * f64::from(i) / 400.0).map(|x| (x, x / 7.5 * (1.0 - x))).collect();
        let front = PI / 900.0;
        for (mach, skin, push, behind, total) in measured {
            let long = 0.8133;
            let ours_skin = outline
                .windows(2)
                .map(|w| PI * (w[0].1 + w[1].1) * (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
                .sum::<f64>()
                * rub(mach, 30e6, 0.0)
                * (1.0 + 1.0 / 30.0 / long)
                / front;
            // What is left of our own sum without its friction.
            let game_skin = ours_skin * friction(mach, long, ROUGHNESS) / rub(mach, 30e6, 0.0);
            let ours_behind = PI * outline[400].1 * outline[400].1 * base(mach) / front;
            let ours_push = body_area(&outline, long, true, mach) / front - game_skin - ours_behind;
            let ours = ours_skin + ours_push + ours_behind;
            println!(
                "M{mach}: friction {ours_skin:.3} of {skin}, pressure {ours_push:.3} of {push}, \
                 base {ours_behind:.3} of {behind}, total {ours:.3} of {total}"
            );
            assert!((ours_skin / skin - 1.0).abs() < 0.06);
            assert!((ours_push / push - 1.0).abs() < 0.25);
            assert!((ours / total - 1.0).abs() < 0.2);
        }
    }
}
