//! Where a thin wall folds in a crash, by the owner's idea of force direction: every blow sends a fan of force
//! vectors through the wall. Where two of them meet, or one meets a point that is already marked, that point is
//! marked and takes some of their force. What is left travels on, weaker. The wall then folds in at the marks, the
//! strongest first, for as long as there is energy.
//!
//! The energy is not made up here: it is the work that `breakup` has already taken out of the fall to crumple the
//! part. This only says where on the wall it went. Within one part the wall is of one material, so all vectors travel
//! equally fast, by the speed of sound in it, and only the way they have come decides which of them meet.

use core::f64::consts::{PI, TAU};
use libm::{atan2, cos, floor, sin, sqrt};
use std::collections::BTreeMap;

/// Vectors in one fan.
const FAN: usize = 48;
/// Share of its force that a vector leaves at a mark.
const LEFT: f64 = 0.5;
/// Below this share of what the strongest one set out with, a vector is forgotten.
const FAINT: f64 = 0.02;
const BOUNCES: u8 = 8;
/// So many marks at most: more cannot be told apart by eye.
const MOST: usize = 48;

/// The wall of a round part, rolled out flat: once round, and along it.
#[derive(Clone, Copy, Debug)]
pub struct Sheet {
    pub low_m: f64,
    pub high_m: f64,
    pub radius_m: f64,
    pub thick_m: f64,
    pub strength_pa: f64,
}

/// The hardest push at one place on the wall.
#[derive(Clone, Copy, Debug)]
pub struct Blow {
    pub angle: f64,
    pub y_m: f64,
    /// Along the part, round it, and into it, N.
    pub along_n: f64,
    pub round_n: f64,
    pub into_n: f64,
}

/// A place where the wall has folded in.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mark {
    pub y_m: f64,
    pub angle: f64,
    pub depth_m: f64,
    pub width_m: f64,
    /// Force that met there, N.
    pub force_n: f64,
}

struct Ray {
    s: f64,
    y: f64,
    way: [f64; 2],
    force: f64,
    /// Which blow sent it, and how often it has turned round at an edge. Those alike left together and never meet.
    from: (usize, u8),
}

impl Sheet {
    /// How wide the folds are. A thin tube pressed along its length wrinkles in half waves of
    /// pi sqrt(r t) / (12 (1 - v^2))^(1/4), with v = 0.3 for metals (Timoshenko).
    pub fn wrinkle_m(&self) -> f64 {
        1.728 * sqrt(self.radius_m * self.thick_m)
    }

    /// Whole folds round it, and along it.
    fn cells(&self) -> (f64, f64) {
        let (round, long) = (TAU * self.radius_m, self.high_m - self.low_m);
        let w = self.wrinkle_m();
        ((round / w).round().clamp(6.0, 48.0), (long / w).round().clamp(1.0, 160.0))
    }

    /// Energy to push one fold in to this depth: four hinge lines as long as the fold is wide, each turned by
    /// four depths per width, at the bending moment a plate gives way at, strength x thickness^2 / 4.
    fn costs(&self, depth: f64) -> f64 {
        4.0 * self.strength_pa * self.thick_m * self.thick_m * depth
    }

    /// `work_j` is what the crumpling of this part has used up.
    pub fn fold(&self, blows: &[Blow], work_j: f64) -> Vec<Mark> {
        let long = self.high_m - self.low_m;
        if long <= 0.0 || self.thick_m <= 0.0 || self.strength_pa <= 0.0 || blows.is_empty() {
            return vec![];
        }
        let around = TAU * self.radius_m;
        let (across, rows) = self.cells();
        let (ds, dy) = (around / across, long / rows);
        let cell = |s: f64, y: f64| {
            let i = floor(s.rem_euclid(around) / ds).min(across - 1.0) as i64;
            (floor((y - self.low_m) / dy).clamp(0.0, rows - 1.0) as i64, i)
        };
        let mut marks: BTreeMap<(i64, i64), f64> = BTreeMap::new();
        let mut rays = vec![];
        for (k, b) in blows.iter().enumerate() {
            let s = (b.angle * self.radius_m).rem_euclid(around);
            // Where it was hit, all of it meets.
            let all = sqrt(b.along_n * b.along_n + b.round_n * b.round_n + b.into_n * b.into_n);
            *marks.entry(cell(s, b.y_m)).or_default() += all;
            let (flat, to) =
                (sqrt(b.along_n * b.along_n + b.round_n * b.round_n), atan2(b.along_n, b.round_n));
            for i in 0..FAN {
                let a = TAU * (i as f64 + 0.5) / FAN as f64;
                // A push along the wall goes mostly straight on. One into it goes every way.
                let ahead = cos(a - to).max(0.0) * flat * PI / FAN as f64;
                let force = ahead + b.into_n.abs() / FAN as f64;
                rays.push(Ray { s, y: b.y_m, way: [cos(a), sin(a)], force, from: (k, 0) });
            }
        }
        let faint = FAINT * rays.iter().map(|r| r.force).fold(0.0, f64::max);
        let step = ds.min(dy);
        // Long enough to cross the part there and back.
        let steps = (2.0 * (long + around) / step) as usize;
        for _ in 0..steps.min(1200) {
            rays.retain(|r| r.force > faint && r.from.1 <= BOUNCES);
            if rays.is_empty() {
                break;
            }
            let mut here: BTreeMap<(i64, i64), Vec<usize>> = BTreeMap::new();
            for (n, r) in rays.iter_mut().enumerate() {
                let was = cell(r.s, r.y);
                r.s = (r.s + r.way[0] * step).rem_euclid(around);
                r.y += r.way[1] * step;
                for (edge, out) in [(self.low_m, -1.0), (self.high_m, 1.0)] {
                    if (r.y - edge) * out > 0.0 {
                        (r.y, r.way[1], r.from.1) = (2.0 * edge - r.y, -r.way[1], r.from.1 + 1);
                    }
                }
                let now = cell(r.s, r.y);
                if now != was {
                    here.entry(now).or_default().push(n);
                }
            }
            for (at, who) in here {
                let meets = who.iter().any(|&n| rays[n].from != rays[who[0]].from);
                if !meets && !marks.contains_key(&at) {
                    continue;
                }
                // Forces are added as directions: what presses along the same line from both sides adds up, whichever
                // way each of them goes. That is the larger main value of the sum of f d d.
                let (mut a, mut b, mut c) = (0.0, 0.0, 0.0);
                for &n in &who {
                    let r = &mut rays[n];
                    a += r.force * r.way[0] * r.way[0];
                    b += r.force * r.way[0] * r.way[1];
                    c += r.force * r.way[1] * r.way[1];
                    r.force *= 1.0 - LEFT;
                }
                let most = (a + c) / 2.0 + sqrt((a - c) * (a - c) / 4.0 + b * b);
                *marks.entry(at).or_default() += LEFT * most;
            }
        }
        let mut all: Vec<_> = marks.into_iter().collect();
        // Equal ones in a fixed order, so that a crash always looks the same.
        all.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        let (wide, mut left, mut out) = (ds.min(dy), work_j, vec![]);
        for ((row, i), force_n) in all.into_iter().take(MOST) {
            let depth_m = (left / self.costs(1.0)).min(wide / 2.0).min(self.radius_m / 2.0);
            if depth_m < 0.02 * wide {
                break;
            }
            left -= self.costs(depth_m);
            let (y_m, s) = (self.low_m + (row as f64 + 0.5) * dy, (i as f64 + 0.5) * ds);
            out.push(Mark { y_m, angle: s / self.radius_m, depth_m, width_m: wide, force_n });
        }
        out
    }

    /// Energy that went into these folds.
    pub fn spent(&self, marks: &[Mark]) -> f64 {
        marks.iter().map(|m| self.costs(m.depth_m)).sum()
    }
}
