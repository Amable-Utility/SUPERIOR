//! The drone as pieces and joints. Every joint's strength is worked out from its screws, tube or strap.

use super::{File, JointReport, Lump, add_up, at};
use crate::breakup::{Contact, Joint, Piece, Rig, Strength};
use crate::joints::Strengths;
use crate::math::{Vec3, vec3};
use serde::Deserialize;
use std::f64::consts::PI;

// The order of the pieces.
const ARMS: usize = 1;
pub const MOTORS: usize = 5;
pub const PROPELLERS: usize = 9;
pub const LEGS: usize = 13;
pub const BATTERY: usize = 17;
const CAMERA: usize = 18;
pub const CARGO: usize = 19;

#[derive(Clone, Debug, Deserialize)]
pub struct Joints {
    arm: Screwed,
    motor: Screwed,
    leg: Screwed,
    pub blade: Blade,
    strap: Strap,
    camera: Necks,
}

/// Parts held by a few screws through carbon.
#[derive(Clone, Debug, Deserialize)]
struct Screwed {
    /// For the corner where x and z are both positive.
    at: [f64; 3],
    screws: f64,
    screw_m: f64,
    stress_area_m2: f64,
    /// Thickness of carbon each screw goes through.
    through_m: f64,
    apart_m: f64,
    /// Mean radius and wall of the tube, where it is one.
    tube_m: Option<[f64; 2]>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Blade {
    /// Width and thickness where it meets the hub.
    root_m: [f64; 2],
    /// The outer part that a blow has to stop.
    pub tip_mass_kg: f64,
}

/// Hook-and-loop band.
#[derive(Clone, Debug, Deserialize)]
struct Strap {
    wide_m: f64,
    overlap_m: f64,
}

/// Rubber balls that keep the camera still.
#[derive(Clone, Debug, Deserialize)]
struct Necks {
    at: [f64; 3],
    necks: f64,
    neck_m: f64,
    apart_m: f64,
}

/// How hard it is to push each part in.
#[derive(Clone, Debug, Deserialize)]
pub struct Contacts {
    frame: f64,
    arm: f64,
    motor: f64,
    blade: f64,
    pub blade_edge: f64,
    leg: f64,
    foot: f64,
    foot_pad_m: f64,
    battery: f64,
    camera: f64,
    cargo: f64,
}

/// Which piece the `i`-th copy of a part belongs to.
pub fn piece(name: &str, i: usize) -> Result<usize, String> {
    Ok(match name {
        "frame" => 0,
        "arm" => ARMS + i,
        "motor" => MOTORS + i,
        "propeller" => PROPELLERS + i,
        "leg" => LEGS + i,
        "camera" => CAMERA,
        _ => return Err(format!("unknown piece: {name}")),
    })
}

impl Screwed {
    fn holds(&self, s: &Strengths) -> Strength {
        let (carbon, steel) = (s.strength_pa["carbon_fibre"], s.strength_pa["steel_screw"]);
        // Either the hole tears or the screw shears.
        let one = (self.screw_m * self.through_m * carbon).min(s.shear_share * steel * self.stress_area_m2);
        let all = one * self.screws;
        let tube = self.tube_m.map_or(f64::INFINITY, |[r, t]| carbon * PI * r * r * t);
        let bend = (all * self.apart_m / 2.0).min(tube);
        Strength { pull_n: all, push_n: all, side_n: all, bend_nm: [bend; 2], twist_nm: bend }
    }
}

/// The corner of a square that a fan stands on.
fn corner(p: [f64; 3], fan: [f64; 3]) -> Vec3 {
    vec3(p[0] * fan[0].signum(), p[1], p[2] * fan[2].signum())
}

/// `edge` is what presses into soil: length, thickness, and the most it widens to.
fn touch(at: Vec3, stiff: f64, edge: [f64; 3]) -> Contact {
    Contact { edge, ..Contact::springy(at, stiff) }
}

fn corners(middle: Vec3, size: [f64; 3], stiff: f64) -> Vec<Contact> {
    let half = size.map(|s| s / 2.0);
    let sign = |i: usize, bit: usize| if i >> bit & 1 == 1 { 1.0 } else { -1.0 };
    let one = |i| vec3(half[0] * sign(i, 0), half[1] * sign(i, 1), half[2] * sign(i, 2));
    let least = size[0].min(size[1]).min(size[2]);
    let edge = [least, 0.004, least / 2.0];
    (0..8).map(|i| touch(middle + one(i), stiff, edge)).collect()
}

pub fn build(file: &File, lumps: &[Lump]) -> Rig {
    let (s, j, k) = (Strengths::bundled(), &file.joints, &file.contacts_n_per_m);
    let count = lumps.iter().map(|l| l.piece).max().unwrap_or(0) + 1;
    let radius = file.rotors.radius_m;
    let mut pieces = Vec::with_capacity(count);
    for i in 0..count {
        let mine = lumps.iter().filter(|l| l.piece == i);
        let (middle, mass, turning) = add_up(mine.clone());
        let first = mine.clone().next().expect("every piece has a part");
        let fan = i.wrapping_sub(1) % 4;
        let contacts = match i {
            0 => corners(Vec3::ZERO, [0.12, 0.044, 0.18], k.frame),
            _ if i < MOTORS => {
                let hub = at(file.rotors.at[fan]);
                vec![touch(vec3(hub.x, -0.01, hub.z), k.arm, [0.03, 0.005, 0.02])]
            }
            _ if i < PROPELLERS => {
                let hub = at(file.rotors.at[fan]);
                [-0.01, 0.01].map(|y| touch(hub + vec3(0.0, y, 0.0), k.motor, [0.055, 0.01, 0.0175])).to_vec()
            }
            _ if i < LEGS => {
                let hub = at(file.rotors.at[fan]);
                let rim = |n: usize| {
                    let a = PI / 4.0 * n as f64;
                    hub + vec3(libm::cos(a), 0.0, libm::sin(a)) * radius
                };
                (0..8).map(|n| Contact::springy(rim(n), k.blade)).collect()
            }
            _ if i < BATTERY => {
                // The foot is a ball 17 mm across. A small round foot pushed deep meets 9 times the soil's strength
                // (Skempton), not the 5.14 of a long edge.
                let r = 0.0085;
                let foot_edge = [PI * r * 9.0 / 5.14, r, r];
                let foot = touch(at(file.feet[fan]), k.leg, foot_edge);
                let knee = touch(corner(j.leg.at, file.feet[fan]), k.leg, [0.03, 0.007, 0.011]);
                vec![Contact { pad: (k.foot, k.foot_pad_m), ..foot }, knee]
            }
            BATTERY => corners(middle, first.size, k.battery),
            CAMERA => corners(middle, first.size, k.camera),
            _ => corners(middle, first.size, k.cargo),
        };
        let [w, h, d] = first.size;
        let area = (w * h + h * d + w * d) / 2.0;
        pieces.push(Piece { mass, at: middle, turning, area, contacts, barrel: None, hull: None });
    }

    let mut joints = Vec::new();
    let up = vec3(0.0, 1.0, 0.0);
    let sideways = vec3(1.0, 0.0, 0.0);
    let mut hold = |name: String, parent, child, at: Vec3, axis: Vec3, holds| {
        // Any direction square to the axis will do where both ways of bending are alike.
        let weak = if axis.y.abs() > 0.9 { sideways } else { up.cross(axis).unit() };
        joints.push(Joint { name, parent, child, at, axis, weak, holds });
    };
    let blade = blade(file, &s);
    for i in 0..4 {
        let (fan, name) = (file.rotors.at[i], &file.rotors.names[i]);
        let out = vec3(fan[0], 0.0, fan[2]).unit();
        hold(format!("{name} arm"), 0, ARMS + i, corner(j.arm.at, fan), out, j.arm.holds(&s));
        let motor = corner(j.motor.at, fan);
        hold(format!("{name} motor"), ARMS + i, MOTORS + i, motor, up, j.motor.holds(&s));
        hold(format!("{name} propeller"), MOTORS + i, PROPELLERS + i, at(fan), up, blade);
        let top = corner(j.leg.at, file.feet[i]);
        let along = (at(file.feet[i]) - top).unit();
        hold(format!("{name} leg"), ARMS + i, LEGS + i, top, along, j.leg.holds(&s));
    }
    // A band around the load, sewn to the frame on both sides.
    let one = s.strength_pa["hook_and_loop"] * j.strap.wide_m * j.strap.overlap_m;
    let strap = |size: [f64; 3]| Strength {
        pull_n: 2.0 * one,
        push_n: f64::INFINITY,
        side_n: one,
        bend_nm: [one * size[0].min(size[2]) / 2.0; 2],
        twist_nm: one * size[0].min(size[2]) / 2.0,
    };
    let size = |i: usize| lumps.iter().find(|l| l.piece == i).map_or([0.0; 3], |l| l.size);
    let box_at = pieces[BATTERY].at;
    let under = vec3(box_at.x, file.battery_floor_m, box_at.z);
    hold("Battery strap".into(), 0, BATTERY, under, up, strap(size(BATTERY)));
    let c = &j.camera;
    let neck = s.strength_pa["rubber"] * PI / 4.0 * c.neck_m * c.neck_m;
    let camera = Strength {
        pull_n: neck * c.necks,
        push_n: f64::INFINITY,
        side_n: neck * c.necks * s.shear_share,
        bend_nm: [neck * c.necks * c.apart_m / 2.0; 2],
        twist_nm: neck * c.necks * s.shear_share * c.apart_m / 2.0,
    };
    hold("Camera mount".into(), 0, CAMERA, at(c.at), up * -1.0, camera);
    if count > CARGO {
        let at = vec3(pieces[CARGO].at.x, file.cargo.top_m, pieces[CARGO].at.z);
        hold("Cargo strap".into(), 0, CARGO, at, up * -1.0, strap(size(CARGO)));
    }
    Rig { pieces, joints }
}

/// A blade breaks at its root: easily when it flaps, hard when it is hit on its edge.
fn blade(file: &File, s: &Strengths) -> Strength {
    let [wide, thick] = file.joints.blade.root_m;
    let nylon = s.strength_pa["nylon_blade"];
    let (flap, edge) = (nylon * wide * thick * thick / 6.0, nylon * thick * wide * wide / 6.0);
    // Its lift sits about two thirds of the way out.
    let arm = file.rotors.radius_m * 2.0 / 3.0;
    Strength {
        pull_n: 2.0 * flap / arm,
        push_n: 2.0 * flap / arm,
        side_n: 2.0 * edge / arm,
        bend_nm: [flap; 2],
        twist_nm: edge,
    }
}

/// One line for every kind of joint.
pub fn report(file: &File, rig: &Rig) -> Vec<JointReport> {
    let end = |j: &Joint| match j.child {
        i if i < MOTORS => at(file.rotors.at[i - ARMS]),
        i if i < PROPELLERS => at(file.rotors.at[i - MOTORS]),
        i if (LEGS..BATTERY).contains(&i) => at(file.feet[i - LEGS]),
        i if i < LEGS => j.at + vec3(file.rotors.radius_m, 0.0, 0.0),
        i => rig.pieces[i].at * 2.0 - j.at,
    };
    let kind = |j: &Joint, name: &str, count| {
        let (arm, h) = ((end(j) - j.at).norm(), j.holds);
        // Sideways on its end, a push loads the joint with itself and with its lever.
        let across =
            1.0 / libm::sqrt(1.0 / (h.side_n * h.side_n) + arm * arm / (h.bend_nm[0] * h.bend_nm[0]));
        JointReport { name: name.into(), count, holds: h, push_n: across.min(h.pull_n).min(h.push_n) }
    };
    let find = |child: usize| rig.joints.iter().find(|j| j.child == child);
    let all = [
        (PROPELLERS, "Propeller blades", 4),
        (MOTORS, "Motor screws", 4),
        (ARMS, "Arm screws", 4),
        (LEGS, "Leg screws", 4),
        (BATTERY, "Battery strap", 1),
        (CAMERA, "Camera mount", 1),
        (CARGO, "Cargo strap", 1),
    ];
    all.iter().filter_map(|&(child, name, count)| find(child).map(|j| kind(j, name, count))).collect()
}
