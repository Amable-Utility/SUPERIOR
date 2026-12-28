//! Landing legs: three tubes to each foot. Two start side by side at the bottom of the set, the brace at its top, and
//! all meet at the foot. A foot stands on a plate, over a cartridge that gives way before the tubes would.

use crate::breakup::{Contact, GRIP, Joint, Piece, Strength};
use crate::math::{Vec3, vec3};
use crate::rocket::Lump;
use core::f64::consts::PI;
use libm::{cos, sin, sqrt};
use serde::{Deserialize, Serialize};

/// Drag coefficients of a long round tube and of a flat plate across the flow (Hoerner, Fluid-Dynamic Drag, 1965),
/// and of the blunt end of a tube that lies along it.
const TUBE_CD: f64 = 1.1;
const PLATE_CD: f64 = 1.17;
const END_CD: f64 = 0.8;
/// The cartridge gives way at this share of what the tubes stand while the foot also slides.
const GIVES: f64 = 0.8;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Legs {
    pub count: u32,
    /// How far out from the body the feet stand.
    pub reach_m: f64,
    /// How far below the lower end of the set they stand.
    pub drop_m: f64,
    /// Height of the brace's upper end above the lower tube's.
    pub brace_m: f64,
    /// Outside width of a tube.
    pub tube_m: f64,
    /// Width of a foot's plate.
    pub pad_m: f64,
    /// How far a foot can give way.
    pub stroke_m: f64,
    /// They lie against the body until the landing.
    #[serde(default)]
    pub folds: bool,
    /// Push from below that one foot stands, N.
    #[serde(default)]
    pub holds_n: f64,
    /// Push along the ground, across the leg, that bends it, N.
    #[serde(default)]
    pub side_n: f64,
    /// Radius of the body they stand on.
    #[serde(skip)]
    pub body_radius: f64,
    /// Station of the lower end of the set.
    #[serde(skip)]
    pub bottom: f64,
    #[serde(skip)]
    pub out: bool,
}

/// Metal in a cut through a tube, and its stiffness against bending as an area moment.
pub fn tube(wide: f64, wall: f64) -> (f64, f64) {
    let hole = (wide - 2.0 * wall).max(0.0);
    let moment = PI / 64.0 * (wide.powi(4) - hole.powi(4));
    (PI / 4.0 * (wide * wide - hole * hole), moment)
}

impl Legs {
    /// Half the distance between the upper ends of the two lower tubes.
    pub fn half_apart(&self) -> f64 {
        (0.3 * (self.reach_m + self.drop_m)).min(0.6 * self.body_radius)
    }

    /// Lengths of a lower tube and of the brace.
    pub fn tubes(&self) -> [f64; 2] {
        let far = |h: f64, w: f64| sqrt(self.reach_m * self.reach_m + h * h + w * w);
        [far(self.drop_m, self.half_apart()), far(self.drop_m + self.brace_m, 0.0)]
    }

    /// Height of the set on the body, with the legs folded up if they can.
    pub fn length(&self) -> f64 {
        if self.folds { self.brace_m.max(self.tubes()[0]) } else { self.brace_m }
    }

    /// What one foot stands from below and from the side. The tubes and the body form a triangle: under a push F from
    /// below, each lower tube pulls with F a / 2 h and the brace presses with F b / h. From the side, one lower tube
    /// presses and the other pulls.
    pub fn strength(&self, wall: f64, strong_pa: f64, stiff_pa: f64) -> [f64; 2] {
        let ([a, b], h) = (self.tubes(), self.brace_m);
        let (area, moment) = tube(self.tube_m, wall);
        // Euler: a slender tube bows out before its metal gives in.
        let presses = |long: f64| (PI * PI * stiff_pa * moment / (long * long)).min(area * strong_pa);
        let below = (2.0 * area * strong_pa / a).min(presses(b) / b) * h;
        [below, 2.0 * presses(a) * self.half_apart() / a]
    }

    /// Push from below at which a foot gives way. It has to come before the tubes fail, whichever way the foot slides
    /// at the same time, as sliding pushes on it too.
    pub fn gives_n(&self) -> f64 {
        let across = 1.0 / self.holds_n + GRIP / self.side_n;
        let lever = GRIP * (self.drop_m + self.brace_m / 2.0) / self.reach_m;
        GIVES / across.max((1.0 + lever) / self.holds_n)
    }

    fn angle(&self, k: u32) -> f64 {
        let step = 2.0 * PI / f64::from(self.count);
        step / 2.0 + step * f64::from(k)
    }

    fn outward(&self, k: u32) -> Vec3 {
        let a = self.angle(k);
        vec3(cos(a), 0.0, sin(a))
    }

    /// Where the feet are, as a place beside the axis and a station. None while the legs are folded.
    pub fn feet(&self) -> impl Iterator<Item = (Vec3, f64)> + '_ {
        let far = self.body_radius + self.reach_m;
        (0..if self.out { self.count } else { 0 })
            .map(move |k| (self.outward(k) * far, self.bottom + self.drop_m))
    }

    pub fn lump(&self, mass: f64, balance_m: f64) -> Lump {
        let out = if self.folds { self.tube_m } else { self.reach_m / 2.0 };
        Lump {
            mass,
            station: self.bottom - balance_m,
            length: self.length(),
            radius: self.body_radius + out,
            hollow: true,
        }
    }

    /// Air on all of them: force, and its torque about a point at this station on the axis. Every tube by itself feels
    /// the flow across it. That they and the body stand in each other's way is left out.
    pub fn air(&self, density: f64, through_air: Vec3, spin: Vec3, cg: f64) -> (Vec3, Vec3) {
        let (mut force, mut torque) = (Vec3::ZERO, Vec3::ZERO);
        let half = 0.5 * density;
        let r = self.body_radius;
        let up = |out: Vec3, far: f64, below: f64| out * far + vec3(0.0, cg - self.bottom - below, 0.0);
        let mut push = |at: Vec3, by: &dyn Fn(Vec3) -> Vec3| {
            let f = by(through_air + spin.cross(at));
            force += f;
            torque += at.cross(f);
        };
        let across = |from: Vec3, to: Vec3| {
            let along = to - from;
            let size = along.norm();
            let along = along * (1.0 / size);
            move |v: Vec3| {
                let v = v - along * v.dot(along);
                v * (-half * TUBE_CD * self.tube_m * size * v.norm())
            }
        };
        let plate = PI / 4.0 * self.pad_m * self.pad_m;
        let end = PI / 4.0 * self.tube_m * self.tube_m;
        for k in 0..self.count {
            let out = self.outward(k);
            if self.out {
                let foot = up(out, r + self.reach_m, self.drop_m);
                let aside = vec3(-out.z, 0.0, out.x) * self.half_apart();
                let low = up(out, r, 0.0);
                for top in [low + aside, low - aside, up(out, r, -self.brace_m)] {
                    push((top + foot) * 0.5, &across(top, foot));
                }
                push(foot, &|v| vec3(0.0, -half * PLATE_CD * plate * v.y * v.y.abs(), 0.0));
            } else {
                let far = r + self.tube_m / 2.0;
                let (low, high) = (up(out, far, 0.0), up(out, far, -self.length()));
                push((low + high) * 0.5, &across(low, high));
                push(high, &|v| vec3(0.0, -half * END_CD * 3.0 * end * v.y * v.y.abs(), 0.0));
                push(high, &|v| out * (-half * PLATE_CD * plate * v.dot(out) * v.dot(out).abs()));
            }
        }
        (force, torque)
    }

    /// One leg as a stiff piece with a foot, and what holds it to the body.
    pub(crate) fn piece(&self, k: u32, mass: f64, length: f64, soil: f64) -> (Piece, Joint) {
        let out = self.outward(k);
        let at = |far: f64, below: f64| {
            out * (self.body_radius + far) + vec3(0.0, length - self.bottom - below, 0.0)
        };
        let [a, _] = self.tubes();
        let foot = if self.out { at(self.reach_m, self.drop_m) } else { at(self.tube_m, -self.length()) };
        let root = at(0.0, if self.out { -self.brace_m / 2.0 } else { 0.0 });
        // Turning weight of a rod as long as the leg.
        let along = (foot - root).unit();
        let own = mass * (foot - root).dot(foot - root) / 12.0;
        let thin = mass * self.tube_m * self.tube_m / 8.0;
        let row = |unit: Vec3| unit * own + along * ((thin - own) * along.dot(unit));
        let gives = [self.gives_n(); 2];
        let contact = Contact {
            crumple: gives,
            room: [self.stroke_m.max(1e-3); 2],
            edge: [self.pad_m, PI / 4.0 * self.pad_m, PI / 4.0 * self.pad_m],
            ..Contact::springy(foot, soil * self.pad_m)
        };
        let piece = Piece {
            mass,
            at: (foot + root) * 0.5,
            turning: [row(vec3(1.0, 0.0, 0.0)), row(vec3(0.0, 1.0, 0.0)), row(vec3(0.0, 0.0, 1.0))],
            area: self.tube_m * a,
            contacts: vec![contact],
            barrel: None,
            hull: None,
        };
        let axial = self.holds_n * a / self.brace_m;
        let joint = Joint {
            name: String::new(),
            parent: 0,
            child: 0,
            at: root,
            axis: out,
            weak: vec3(0.0, 1.0, 0.0),
            holds: Strength {
                pull_n: axial,
                push_n: axial,
                side_n: 2.0 * self.holds_n.max(self.side_n),
                // Sideways along the ground first, then up and down.
                bend_nm: [self.side_n * a, self.holds_n * self.reach_m],
                twist_nm: self.side_n * a,
            },
        };
        (piece, joint)
    }
}
