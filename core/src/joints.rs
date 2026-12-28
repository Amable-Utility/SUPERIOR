//! Where a rocket comes apart, and how much force that takes. Worked out from the walls the parts were built
//! with: their volume and length give the metal in a cut through them, and its strength gives the rest.

use crate::breakup::{Contact, Joint, Piece, Rig, Strength};
use crate::heat::Skin;
use crate::legs::Legs;
use crate::math::{Vec3, vec3};
use crate::rocket::{Fins, Lump, Rocket};
use core::f64::consts::PI;
use libm::{cos, sin, sqrt};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ops::Range;

const JSON: &str = include_str!("../../assets/materials/strengths.json");
/// How much firm soil gives under a load: 50 MPa, usual for dense sand and stiff clay.
const SOIL: f64 = 50e6;
/// Contacts around each end of a part.
const AROUND: usize = 8;

/// Breaking strengths, Pa.
#[derive(Clone, Debug, Deserialize)]
pub struct Strengths {
    pub strength_pa: BTreeMap<String, f64>,
    /// A thin stiffened wall buckles at this share of its strength.
    pub buckling_share: f64,
    /// A riveted or bolted seam keeps this share of the plate's.
    pub riveted_share: f64,
    /// Sideways, as a share of pulling.
    pub shear_share: f64,
}

impl Strengths {
    pub fn bundled() -> Self {
        serde_json::from_str(JSON).expect("bundled strengths are valid")
    }
}

/// A cut across the walls of a part.
#[derive(Clone, Copy, Debug, Default)]
pub struct Wall {
    pub area_m2: f64,
    /// Pull that would tear it, N.
    pub tears_n: f64,
}

/// Which entries of a bill of materials hold a part together, by their names.
pub fn is_wall(what: &str) -> bool {
    const YES: [&str; 14] = [
        "wall",
        "skin",
        "tube",
        "skirt",
        "shell",
        "panels",
        "truss",
        "rocket case",
        "steel case",
        "ring",
        "thrust cone",
        "adapter section",
        "frame",
        "plate",
    ];
    const NO: [&str; 14] = [
        "engine ",
        "nozzle",
        "braking",
        "inner",
        "insulation",
        "lander",
        "centring",
        "wiring",
        "steering",
        "spring",
        "swirl",
        "sump",
        "storage",
        "tanks",
    ];
    YES.iter().any(|w| what.contains(w)) && !NO.iter().any(|w| what.contains(w))
}

/// One part in its place on the rocket.
#[derive(Clone, Debug)]
pub struct Section {
    pub stage: usize,
    /// Place in the stage's `stack`, or in its `surface` list.
    pub index: usize,
    pub surface: bool,
    pub name: String,
    pub front: f64,
    pub length: f64,
    pub radius: f64,
    /// Without propellant.
    pub lump: Lump,
    pub wall: Wall,
    pub tower: bool,
    /// The section these fins stand on.
    pub fins: Option<(Fins, usize)>,
    /// Legs, and the section they stand on.
    pub legs: Option<(Legs, usize)>,
    /// The section it is part of when it hits something.
    pub rides: Option<usize>,
    /// Keeps water out by itself, even when it is torn off.
    pub shut: bool,
    pub skin: Skin,
}

/// A joint of a build, for the builder screen.
#[derive(Clone, Debug, Serialize)]
pub struct JointReport {
    pub above: PartPlace,
    pub below: PartPlace,
    pub holds: Strength,
}

/// Where a part is listed in a build.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct PartPlace {
    pub stage: usize,
    pub index: usize,
    pub surface: bool,
}

/// A rocket, or what is left of one, ready to hit the ground.
#[derive(Clone, Debug)]
pub struct RocketRig {
    pub rig: Rig,
    /// Which section each piece is, and which of a set of fins.
    pub from: Vec<(usize, usize)>,
}

fn cylinder(l: &Lump) -> [Vec3; 3] {
    let axial = l.mass * l.radius * l.radius * if l.hollow { 1.0 } else { 0.5 };
    let across = axial / 2.0 + l.mass * l.length * l.length / 12.0;
    [vec3(across, 0.0, 0.0), vec3(0.0, axial, 0.0), vec3(0.0, 0.0, across)]
}

impl Rocket {
    /// Pieces and joints of a run of stages with this much propellant left. The frame is the complete rocket's:
    /// origin at its tail, y towards the nose.
    pub fn rig(&self, stages: Range<usize>, left: &[f64]) -> RocketRig {
        let s = Strengths::bundled();
        let here = |c: &Section| stages.contains(&c.stage) && (!c.tower || self.escape_tower.is_some());
        let (mut rig, mut from) = (Rig::default(), vec![]);
        let height = |station: f64| self.length - station;
        // The stack from nose to tail, then what stands on its sides.
        for (i, c) in self.sections.iter().enumerate().filter(|(_, c)| !c.surface && here(c)) {
            let stage = &self.stages[c.stage];
            let share = if stage.propellant() > 0.0 { left[c.stage] / stage.propellant() } else { 0.0 };
            let holds = |x: f64| x >= c.front && x < c.front + c.length;
            let riding = self.sections.iter().filter(|x| x.rides == Some(i)).map(|x| x.lump);
            let loads = stage.loads.iter().filter(|l| holds(l.full.station)).map(|l| l.at(share));
            let lumps: Vec<Lump> = loads.filter(|l| l.mass > 0.0).chain([c.lump]).chain(riding).collect();
            let mass: f64 = lumps.iter().map(|l| l.mass).sum();
            let station = lumps.iter().map(|l| l.mass * l.station).sum::<f64>() / mass;
            let mut turning = [Vec3::ZERO; 3];
            for l in &lumps {
                let (own, arm) = (cylinder(l), l.station - station);
                (0..3).for_each(|k| turning[k] += own[k]);
                turning[0].x += l.mass * arm * arm;
                turning[2].z += l.mass * arm * arm;
            }
            let back = c.front + c.length;
            rig.pieces.push(Piece {
                mass,
                at: vec3(0.0, height(station), 0.0),
                turning,
                area: c.radius * c.length + PI * c.radius * c.radius / 2.0,
                contacts: self.rims(c, height(c.front), height(back), &s),
                barrel: Some([height(back), height(c.front), c.radius]),
                hull: Some((
                    [back, c.front]
                        .map(|x| self.radius_at(x.clamp(c.front + c.length * 1e-3, back - c.length * 1e-3))),
                    c.shut,
                )),
            });
            if let Some(&(above, _)) = from.last() {
                let (a, b): (&Section, _) = (&self.sections[above], c);
                let r = f64::min(a.radius, b.radius);
                rig.joints.push(Joint {
                    name: format!("{} to {}", a.name, b.name),
                    parent: from.len() - 1,
                    child: from.len(),
                    at: vec3(0.0, height(c.front), 0.0),
                    axis: vec3(0.0, -1.0, 0.0),
                    weak: vec3(1.0, 0.0, 0.0),
                    holds: ring(weaker(a.wall.tears_n, b.wall.tears_n), r, &s),
                });
            }
            from.push((i, 0));
        }
        for (i, c) in self.sections.iter().enumerate().filter(|(_, c)| here(c)) {
            let Some((f, on)) = &c.fins else { continue };
            let Some(host) = from.iter().position(|x| x.0 == *on) else { continue };
            for k in 0..f.count as usize {
                let step = 2.0 * PI / f64::from(f.count);
                let angle = if f.planar { 0.0 } else { step / 2.0 } + step * k as f64;
                let (piece, mut joint) = fin(f, c, angle, self.length, &s);
                (joint.parent, joint.child) = (host, from.len());
                // "Fin set, small (4)" becomes "Fin set, small 1".
                let set = c.name.split(" (").next().unwrap_or(&c.name);
                joint.name = format!("{set} {} to {}", k + 1, self.sections[*on].name);
                rig.pieces.push(piece);
                rig.joints.push(joint);
                from.push((i, k));
            }
        }
        for (i, c) in self.sections.iter().enumerate().filter(|(_, c)| here(c)) {
            let Some((legs, on)) = &c.legs else { continue };
            let Some(host) = from.iter().position(|x| x.0 == *on) else { continue };
            let out = self.stages[c.stage].legs.iter().any(|l| l.out && l.bottom == legs.bottom);
            for k in 0..legs.count {
                let mass = c.lump.mass / f64::from(legs.count);
                let (piece, mut joint) = Legs { out, ..*legs }.piece(k, mass, self.length, SOIL);
                (joint.parent, joint.child) = (host, from.len());
                joint.name = format!("{} {} to {}", c.name, k + 1, self.sections[*on].name);
                rig.pieces.push(piece);
                rig.joints.push(joint);
                from.push((i, k as usize));
            }
        }
        RocketRig { rig, from }
    }

    /// Both ends of a part, where it touches the ground.
    fn rims(&self, c: &Section, top: f64, bottom: f64, s: &Strengths) -> Vec<Contact> {
        let edge = c.length * 1e-3;
        let ends = [(top, c.front + edge), (bottom, c.front + c.length - edge)];
        // A straight push folds the walls at the load where they buckle.
        let folds = c.wall.tears_n * s.buckling_share;
        // Flattened from the side, a ring of wall t bends at four places: 2.3 x strength x t^2 per length and width.
        let thick = c.wall.area_m2 / (2.0 * PI * c.radius);
        let flattens =
            2.3 * c.wall.tears_n / c.wall.area_m2.max(1e-12) * thick * thick * c.length / (2.0 * c.radius);
        let each = if folds > 0.0 { [folds / AROUND as f64, flattens / 3.0] } else { [f64::INFINITY; 2] };
        let mut out = vec![];
        for (y, station) in ends {
            let r = self.radius_at(station);
            // A stiff disc on soft ground, shared by the few contacts that carry it.
            let stiff = 2.0 * SOIL * r.max(c.radius / 4.0) / 4.0;
            for i in 0..AROUND {
                let a = 2.0 * PI * i as f64 / AROUND as f64;
                out.push(Contact {
                    crumple: each,
                    room: [0.7 * c.length, 0.7 * c.radius],
                    edge: [2.0 * PI * r.max(c.radius / 8.0) / AROUND as f64, thick, c.radius / 2.0],
                    ..Contact::springy(vec3(r * cos(a), y, r * sin(a)), stiff)
                });
            }
        }
        out
    }

    /// Every joint of the finished rocket, with full tanks.
    pub fn joint_report(&self) -> Vec<JointReport> {
        let r = self.rig(0..self.stages.len(), &self.full_tanks());
        let place = |piece: usize| {
            let c = &self.sections[r.from[piece].0];
            PartPlace { stage: c.stage, index: c.index, surface: c.surface }
        };
        // All fins of a set are alike.
        let once = r.rig.joints.iter().filter(|j| r.from[j.child].1 == 0);
        once.map(|j| JointReport { above: place(j.parent), below: place(j.child), holds: j.holds }).collect()
    }
}

/// The weaker side of a seam gives way. A part without walls of its own borrows its neighbour's.
fn weaker(a: f64, b: f64) -> f64 {
    if a > 0.0 && b > 0.0 { a.min(b) } else { a.max(b) }
}

/// A thin round seam that tears at this pull.
fn ring(tears_n: f64, r: f64, s: &Strengths) -> Strength {
    let pull = tears_n * s.riveted_share;
    let push = tears_n * s.buckling_share;
    // Bending presses hardest on one side of the ring, which buckles first. Sideways, half of it carries.
    let bend = push * r / 2.0;
    Strength {
        pull_n: pull,
        push_n: push,
        side_n: pull * s.shear_share / 2.0,
        bend_nm: [bend; 2],
        twist_nm: pull * s.shear_share * r,
    }
}

fn fin(f: &Fins, c: &Section, angle: f64, length: f64, s: &Strengths) -> (Piece, Joint) {
    let (out, along) = (vec3(cos(angle), 0.0, sin(angle)), vec3(-sin(angle), 0.0, cos(angle)));
    let at = |station: f64, r: f64| out * r + vec3(0.0, length - station, 0.0);
    let (r, count) = (f.body_radius, f64::from(f.count));
    let mass = c.lump.mass / count;
    let (chord, chord2, span2) = ((f.root + f.tip) / 2.0, f.root * f.root, f.span * f.span);
    // A flat plate, turned to where it stands.
    let own = [span2 / 12.0 + chord2 / 12.0, span2 / 12.0, chord2 / 12.0].map(|k| k * mass);
    let [flat, upright, spanwise] = own;
    let row = |unit: Vec3| {
        out * (spanwise * out.dot(unit)) + along * (flat * along.dot(unit)) + vec3(0.0, upright * unit.y, 0.0)
    };
    let turning = [row(vec3(1.0, 0.0, 0.0)), row(vec3(0.0, 1.0, 0.0)), row(vec3(0.0, 0.0, 1.0))];
    let edge = f.leading_edge;
    let corners =
        [(edge, r), (edge + f.root, r), (edge + f.sweep, r + f.span), (edge + f.sweep + f.tip, r + f.span)];
    // Skin in a cut along the root, and its strength across the seam.
    let area = c.wall.area_m2 * c.length / (count * f.span);
    let tears = c.wall.tears_n * c.length / (count * f.span) * s.riveted_share;
    let deep = if area > 0.8 * chord * f.thickness { f.thickness / 6.0 } else { f.thickness / 2.0 };
    let piece = Piece {
        mass,
        at: at(edge + 0.6 * f.root, r + 0.42 * f.span),
        turning,
        area: chord * f.span / 2.0,
        contacts: corners
            .map(|(x, r)| Contact {
                edge: [0.25 * f.span, f.thickness, 0.25 * f.span],
                ..Contact::springy(at(x, r), 2.0 * SOIL * 0.1 * f.span)
            })
            .to_vec(),
        barrel: None,
        hull: None,
    };
    let joint = Joint {
        name: String::new(),
        parent: 0,
        child: 0,
        at: at(edge + 0.5 * f.root, r),
        axis: out,
        weak: vec3(0.0, 1.0, 0.0),
        holds: Strength {
            pull_n: tears,
            push_n: tears,
            side_n: tears * s.shear_share,
            bend_nm: [tears * deep, tears * f.root / 6.0],
            twist_nm: tears * s.shear_share * sqrt(chord * chord + f.thickness * f.thickness) / 3.0,
        },
    };
    (piece, joint)
}
