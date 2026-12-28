//! What happens when something hits the ground or another solid thing: parts held together by joints, and
//! joints that give way.
//!
//! Every part is stiff. What touches pushes back like a spring that also crumples. The push has to travel
//! through the joints to stop the rest of the machine, so at every instant each joint is cut open on paper:
//! whatever is needed to give everything beyond it its motion must pass through that joint. When that is more
//! than the joint can carry, it breaks, and what hung on it goes its own way.
//!
//! Places are in the frame of the complete machine. The world here is flat: x east, y up, z south, ground at 0.
//! Loose round pieces hit each other as stiff barrels, without rubbing; fins do not. Where a crumpled wall folds in is worked out afterwards, in `fold`.

use crate::body::{Mass, Tensor};
use crate::math::{Quat, Vec3, vec3};
use crate::water::{self, Float, Motion};
use libm::{ceil, sqrt};
use serde::{Deserialize, Serialize};

const G: Vec3 = vec3(0.0, -9.80665, 0.0);
/// Rubbing against soil, grass or bark.
pub const GRIP: f64 = 0.7;
/// Push needed to keep something rolling, as a share of its weight: wheels on loose ground take 0.05 to 0.3.
const ROLLS: f64 = 0.1;
/// What very stiff clay carries before it gives way, Pa: 2 + pi times its strength of 200 kPa (Prandtl).
const BEARS: f64 = 1.03e6;
/// Firm soil, kg/m^3.
const SOIL_DENSITY: f64 = 1800.0;
/// Share of critical damping in every contact.
const DULL: f64 = 0.35;
/// How hard air pushes on tumbling pieces.
const BLUFF: f64 = 1.1;
/// A canopy collapses this long after its load has touched the ground, s.
const COLLAPSE: f64 = 3.0;
/// An open part under water fills in about this long, s. Our estimate.
const FILLS: f64 = 4.0;
/// Whatever is this deep is gone, m.
const SUNK: f64 = 25.0;

/// The most a joint can carry, one kind of load at a time.
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Strength {
    pub pull_n: f64,
    pub push_n: f64,
    pub side_n: f64,
    /// About its weak direction, and across that.
    pub bend_nm: [f64; 2],
    pub twist_nm: f64,
}

impl Strength {
    pub fn of(&self, how: How) -> f64 {
        match how {
            How::Pull => self.pull_n,
            How::Push => self.push_n,
            How::Side => self.side_n,
            How::Bend => self.bend_nm[0],
            How::Twist => self.twist_nm,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum How {
    Pull,
    Push,
    Side,
    Bend,
    Twist,
}

/// Holds `child` to `parent`.
#[derive(Clone, Debug, Serialize)]
pub struct Joint {
    pub name: String,
    pub parent: usize,
    pub child: usize,
    #[serde(skip)]
    pub at: Vec3,
    /// From parent to child.
    #[serde(skip)]
    pub axis: Vec3,
    /// Bending about this line is the weak way. Square to `axis`.
    #[serde(skip)]
    pub weak: Vec3,
    pub holds: Strength,
}

/// A place on a piece that can touch things.
#[derive(Clone, Copy, Debug)]
pub struct Contact {
    pub at: Vec3,
    /// N per metre.
    pub stiff: f64,
    /// Softer padding in front of that: its stiffness and thickness.
    pub pad: (f64, f64),
    /// Push at which it crumples, along the machine's y axis and across it, N.
    pub crumple: [f64; 2],
    /// How far it can crumple, the same two ways, m.
    pub room: [f64; 2],
    /// Length and thickness of the edge it presses into the ground with, and the most it widens to, m. The dent
    /// in the soil widens as fast as it deepens.
    pub edge: [f64; 3],
}

impl Contact {
    /// One that springs back, whatever the push.
    pub fn springy(at: Vec3, stiff: f64) -> Self {
        Self {
            at,
            stiff,
            pad: (0.0, 0.0),
            crumple: [f64::INFINITY; 2],
            room: [1.0; 2],
            edge: [f64::INFINITY; 3],
        }
    }
}

#[derive(Clone, Debug)]
pub struct Piece {
    pub mass: f64,
    pub at: Vec3,
    /// Turning inertia about its own middle, by rows.
    pub turning: [Vec3; 3],
    /// Mean flat area, m^2.
    pub area: f64,
    pub contacts: Vec<Contact>,
    /// Lower end, upper end and radius of a round piece, for hitting other loose pieces.
    pub barrel: Option<[f64; 3]>,
    /// How it lies in water: radius at its lower and upper end, and whether it stays shut when it is torn off.
    pub hull: Option<([f64; 2], bool)>,
}

/// A machine as pieces and joints. Every joint's parent comes before its child in `pieces`.
#[derive(Clone, Debug, Default)]
pub struct Rig {
    pub pieces: Vec<Piece>,
    pub joints: Vec<Joint>,
}

/// Where two straight lines come closest.
fn closest(a: [Vec3; 2], b: [Vec3; 2]) -> (Vec3, Vec3) {
    let (d, e, r) = (a[1] - a[0], b[1] - b[0], a[0] - b[0]);
    let (dd, ee, de) = (d.dot(d), e.dot(e), d.dot(e));
    let (dr, er) = (d.dot(r), e.dot(r));
    let square = dd * ee - de * de;
    let mut s = if square > 1e-9 * dd * ee { ((de * er - dr * ee) / square).clamp(0.0, 1.0) } else { 0.5 };
    let t = if ee > 0.0 { ((de * s + er) / ee).clamp(0.0, 1.0) } else { 0.0 };
    if dd > 0.0 {
        s = ((de * t - dr) / dd).clamp(0.0, 1.0);
    }
    (a[0] + d * s, b[0] + e * t)
}

/// Something that stands in the way, besides the ground.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "shape", rename_all = "snake_case")]
pub enum Solid {
    /// An upright round thing: trunk, tree top, cone, rock.
    Round { x: f64, z: f64, low: f64, high: f64, low_radius: f64, high_radius: f64 },
    /// An upright box, turned anticlockwise about the vertical by `turn` radians.
    Box { x: f64, z: f64, low: f64, high: f64, half_x: f64, half_z: f64, turn: f64 },
}

impl Solid {
    /// Nothing of it is further than this from its middle line.
    pub fn reach(&self) -> f64 {
        match *self {
            Self::Round { low_radius, high_radius, .. } => low_radius.max(high_radius),
            Self::Box { half_x, half_z, .. } => sqrt(half_x * half_x + half_z * half_z),
        }
    }
    pub fn middle(&self) -> [f64; 2] {
        match *self {
            Self::Round { x, z, .. } | Self::Box { x, z, .. } => [x, z],
        }
    }

    /// How deep a point is inside, and the way out.
    fn depth(&self, p: Vec3) -> Option<(f64, Vec3)> {
        let up = vec3(0.0, 1.0, 0.0);
        match *self {
            Self::Round { x, z, low, high, low_radius, high_radius } => {
                if p.y <= low || p.y >= high {
                    return None;
                }
                let (dx, dz) = (p.x - x, p.z - z);
                let away = sqrt(dx * dx + dz * dz);
                let slope = (high_radius - low_radius) / (high - low);
                let side = (low_radius + slope * (p.y - low) - away) / sqrt(1.0 + slope * slope);
                if side <= 0.0 {
                    return None;
                }
                let out = if away > 1e-9 { vec3(dx / away, -slope, dz / away) } else { vec3(1.0, 0.0, 0.0) };
                let top = high - p.y;
                Some(if top < side { (top, up) } else { (side, out.unit()) })
            }
            Self::Box { x, z, low, high, half_x, half_z, turn } => {
                if p.y <= low || p.y >= high {
                    return None;
                }
                let (c, s) = (libm::cos(turn), libm::sin(turn));
                let (dx, dz) = (p.x - x, p.z - z);
                let (a, b) = (c * dx - s * dz, s * dx + c * dz);
                let (da, db) = (half_x - a.abs(), half_z - b.abs());
                if da <= 0.0 || db <= 0.0 {
                    return None;
                }
                let top = high - p.y;
                Some(if top < da && top < db {
                    (top, up)
                } else if da < db {
                    let k = if a < 0.0 { -1.0 } else { 1.0 };
                    (da, vec3(c * k, 0.0, -s * k))
                } else {
                    let k = if b < 0.0 { -1.0 } else { 1.0 };
                    (db, vec3(s * k, 0.0, c * k))
                })
            }
        }
    }
}

/// How deep a point is in the ground or in something standing on it, and the way out.
pub fn depth(solids: &[Solid], p: Vec3) -> Option<(f64, Vec3)> {
    let ground = (p.y < 0.0).then(|| (-p.y, vec3(0.0, 1.0, 0.0)));
    solids.iter().filter_map(|s| s.depth(p)).chain(ground).max_by(|a, b| a.0.total_cmp(&b.0))
}

/// A joint that gave way.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Break {
    pub joint: usize,
    /// The kind of load that did most of it.
    pub how: How,
    /// Everything that acted, said as so much of that kind, and the most the joint can take of it: N, or N m
    /// for bending and twisting.
    pub load: f64,
    pub limit: f64,
    /// Since the first touch.
    pub after_s: f64,
}

/// The hardest a joint has been loaded.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Strain {
    /// 1 breaks it.
    pub share: f64,
    pub how: How,
    pub load: f64,
}

/// How a joint fared, in words and numbers for the player.
#[derive(Clone, Debug, Serialize)]
pub struct JointLoad {
    pub name: String,
    pub broke: bool,
    pub how: How,
    pub load: f64,
    pub limit: f64,
}

/// Push and twist from outside on one piece, in the axes of the machine, at a place on it.
#[derive(Clone, Copy, Debug)]
pub struct Outside {
    pub piece: usize,
    pub at: Vec3,
    pub force: Vec3,
    pub twist: Vec3,
}

/// Lines to a parachute.
#[derive(Clone, Copy, Debug)]
pub struct Lines {
    pub piece: usize,
    pub at: Vec3,
    /// Drag coefficient times area, m^2.
    pub drag_area: f64,
}

/// Pieces that still hold together.
#[derive(Clone, Debug)]
struct Clump {
    pieces: Vec<usize>,
    balance: Vec3,
    tensor: Tensor,
    /// Of the balance point.
    position: Vec3,
    velocity: Vec3,
    attitude: Quat,
    /// In its own axes.
    spin: Vec3,
    still: f64,
    asleep: bool,
}

/// Where a piece is: carry the whole machine's frame here and draw the piece in it.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Pose {
    pub position: Vec3,
    pub attitude: Quat,
    pub velocity: Vec3,
}

#[derive(Clone, Debug)]
pub struct Wreck {
    rig: Rig,
    clumps: Vec<Clump>,
    whole: Vec<bool>,
    /// How far every contact has crumpled for good: in all, and the part along y.
    dents: Vec<Vec<[f64; 2]>>,
    /// The hardest push that crumpled each contact, in the machine's axes, and the work that has gone into it.
    blows: Vec<Vec<(Vec3, f64)>>,
    /// How deep every contact has dug itself into the soil where it is now.
    dug: Vec<Vec<f64>>,
    strains: Vec<Strain>,
    breaks: Vec<Break>,
    lines: Option<Lines>,
    /// Time since something first touched.
    touched: Option<f64>,
    /// Whether anything touched during the last tick.
    touching: bool,
    /// The last thing touched was not the ground.
    against_solid: bool,
    /// Falls into water, not onto soil.
    water: bool,
    /// How much of the air in each piece is left.
    dry: Vec<f64>,
}

fn sum_up(rig: &Rig, pieces: &[usize]) -> (Vec3, Tensor) {
    let mass: f64 = pieces.iter().map(|&i| rig.pieces[i].mass).sum();
    let balance =
        pieces.iter().fold(Vec3::ZERO, |a, &i| a + rig.pieces[i].at * rig.pieces[i].mass) * (1.0 / mass);
    let mut rows = [Vec3::ZERO; 3];
    for &i in pieces {
        let p = &rig.pieces[i];
        let r = p.at - balance;
        let k = r.dot(r);
        for (row, (own, (unit, along))) in rows.iter_mut().zip(p.turning.iter().zip([
            (vec3(k, 0.0, 0.0), r.x),
            (vec3(0.0, k, 0.0), r.y),
            (vec3(0.0, 0.0, k), r.z),
        ])) {
            *row += *own + (unit - r * along) * p.mass;
        }
    }
    (balance, Tensor::new(mass, rows))
}

fn times(rows: &[Vec3; 3], v: Vec3) -> Vec3 {
    vec3(rows[0].dot(v), rows[1].dot(v), rows[2].dot(v))
}

impl Clump {
    /// How much a push along `way` at `arm` speeds up that very point, per newton: 1 / the mass it feels.
    fn eases(&self, arm: Vec3, way: Vec3) -> f64 {
        let lever = arm.cross(way);
        1.0 / self.tensor.mass() + lever.dot(self.tensor.yields(lever))
    }
}

impl Wreck {
    /// `position` and `velocity` are those of the machine's own origin, and `spin` is in its axes.
    pub fn new(rig: Rig, position: Vec3, velocity: Vec3, attitude: Quat, spin: Vec3) -> Self {
        let pieces: Vec<usize> = (0..rig.pieces.len()).collect();
        let (balance, tensor) = sum_up(&rig, &pieces);
        let clump = Clump {
            pieces,
            balance,
            tensor,
            position: position + attitude.rotate(balance),
            velocity: velocity + attitude.rotate(spin.cross(balance)),
            attitude,
            spin,
            still: 0.0,
            asleep: false,
        };
        Self {
            whole: vec![true; rig.joints.len()],
            dents: rig.pieces.iter().map(|p| vec![[0.0; 2]; p.contacts.len()]).collect(),
            blows: rig.pieces.iter().map(|p| vec![(Vec3::ZERO, 0.0); p.contacts.len()]).collect(),
            dug: rig.pieces.iter().map(|p| vec![0.0; p.contacts.len()]).collect(),
            strains: vec![Strain { share: 0.0, how: How::Push, load: 0.0 }; rig.joints.len()],
            breaks: vec![],
            clumps: vec![clump],
            lines: None,
            touched: None,
            touching: false,
            against_solid: false,
            water: false,
            dry: vec![1.0; rig.pieces.len()],
            rig,
        }
    }

    /// There is water below, with its surface at 0, and no bottom.
    pub fn over_water(&mut self) {
        self.water = true;
    }
    pub fn on_water(&self) -> bool {
        self.water
    }
    /// The clump a piece is part of has gone under for good.
    pub fn sunk(&self, piece: usize) -> bool {
        self.water && self.holder(piece).position.y < -SUNK
    }
    /// How a piece lies in the water: joints that are whole cover its ends.
    fn float(&self, piece: usize) -> Option<Float> {
        let p = &self.rig.pieces[piece];
        let ([low, high, _], (radii, _)) = (p.barrel?, p.hull?);
        let mut covered = [0.0; 2];
        for (j, _) in self.rig.joints.iter().zip(&self.whole).filter(|(_, whole)| **whole) {
            let other = if j.parent == piece {
                j.child
            } else if j.child == piece {
                j.parent
            } else {
                continue;
            };
            let Some((r, _)) = self.rig.pieces[other].hull else { continue };
            // The other's near end.
            if j.at.y > (low + high) / 2.0 { covered[1] = r[0] } else { covered[0] = r[1] }
        }
        Some(Float { ends: [low, high], radii, covered, dry: self.dry[piece] })
    }
    /// A torn off piece that is open at an end fills up.
    fn leak(&mut self, piece: usize, wet: f64, dt: f64) {
        let shut = self.rig.pieces[piece].hull.is_none_or(|h| h.1);
        let torn = self.rig.joints.iter().zip(&self.whole);
        if !shut && torn.into_iter().any(|(j, whole)| !whole && (j.parent == piece || j.child == piece)) {
            self.dry[piece] = (self.dry[piece] - wet * dt / FILLS).max(0.0);
        }
    }

    pub fn hang_from(&mut self, lines: Lines) {
        self.lines = Some(lines);
    }
    /// Lift everything so that nothing starts inside the ground.
    pub fn clear_ground(&mut self) {
        let low = (0..self.clumps.len()).map(|c| self.lowest(c)).fold(0.0, f64::min);
        self.clumps.iter_mut().for_each(|c| c.position.y -= low);
    }

    pub fn breaks(&self) -> &[Break] {
        &self.breaks
    }
    pub fn strains(&self) -> &[Strain] {
        &self.strains
    }
    pub fn joints(&self) -> &[Joint] {
        &self.rig.joints
    }
    pub fn touching(&self) -> bool {
        self.touching
    }
    pub fn against_solid(&self) -> bool {
        self.against_solid
    }
    pub fn at_rest(&self) -> bool {
        self.clumps.iter().all(|c| c.asleep)
    }
    /// Something keeps it moving on purpose: it must not come to rest.
    pub fn wake(&mut self) {
        self.touched = None;
        for c in &mut self.clumps {
            (c.asleep, c.still) = (false, 0.0);
        }
    }
    pub fn mass(&self) -> f64 {
        self.clumps.iter().map(|c| c.tensor.mass()).sum()
    }
    /// Of movement and spin, J.
    pub fn energy(&self) -> f64 {
        let one =
            |c: &Clump| c.tensor.mass() * c.velocity.dot(c.velocity) + c.spin.dot(c.tensor.momentum(c.spin));
        self.clumps.iter().map(one).sum::<f64>() / 2.0
    }
    pub fn momentum(&self) -> Vec3 {
        self.clumps.iter().fold(Vec3::ZERO, |a, c| a + c.velocity * c.tensor.mass())
    }

    fn holder(&self, piece: usize) -> &Clump {
        self.clumps.iter().find(|c| c.pieces.contains(&piece)).expect("every piece is somewhere")
    }
    pub fn together(&self, a: usize, b: usize) -> bool {
        self.holder(a).pieces.contains(&b)
    }
    pub fn pose(&self, piece: usize) -> Pose {
        let c = self.holder(piece);
        Pose {
            position: c.position - c.attitude.rotate(c.balance),
            attitude: c.attitude,
            velocity: c.velocity - c.attitude.rotate(c.spin.cross(c.balance)),
        }
    }
    pub fn spin(&self, piece: usize) -> Vec3 {
        self.holder(piece).spin
    }
    /// How much of a piece's lower and upper end is crushed away, m. Dents count half on each side of its middle.
    pub fn crushed(&self, piece: usize) -> [f64; 2] {
        let p = &self.rig.pieces[piece];
        let mean = |low: bool| {
            let mine = || p.contacts.iter().zip(&self.dents[piece]).filter(|(c, _)| (c.at.y < p.at.y) == low);
            mine().map(|(_, d)| d[1]).sum::<f64>() / mine().count().max(1) as f64
        };
        [mean(true), mean(false)]
    }

    /// Where a piece was crumpled, by what push, and the work that took at each place, J.
    pub fn blows(&self, piece: usize) -> impl Iterator<Item = (Vec3, Vec3, f64)> + '_ {
        let of = self.rig.pieces[piece].contacts.iter().zip(&self.blows[piece]);
        of.filter(|(_, b)| b.1 > 0.0).map(|(c, b)| (c.at, b.0, b.1))
    }

    fn lowest(&self, clump: usize) -> f64 {
        let c = &self.clumps[clump];
        let down = c.attitude.conj().rotate(vec3(0.0, 1.0, 0.0));
        let points = c.pieces.iter().flat_map(|&i| &self.rig.pieces[i].contacts);
        points.map(|k| c.position.y + (k.at - c.balance).dot(down)).fold(f64::INFINITY, f64::min)
    }

    /// Break a joint by hand, such as a spinning blade that strikes something.
    pub fn snap(&mut self, joint: usize, how: How, load: f64) {
        if self.whole[joint] {
            let c = self.clumps.iter().position(|c| c.pieces.contains(&self.rig.joints[joint].child));
            self.give_way(c.expect("every piece is somewhere"), joint, how, load);
        }
    }

    /// Broken joints first, in the order they went, then the rest, hardest pressed first.
    pub fn loads(&self) -> Vec<JointLoad> {
        let one = |joint: usize, broke: bool, how: How, load: f64| {
            let j = &self.rig.joints[joint];
            JointLoad { name: j.name.clone(), broke, how, load, limit: j.holds.of(how) }
        };
        let mut held: Vec<usize> = (0..self.whole.len()).filter(|&j| self.whole[j]).collect();
        held.sort_by(|a, b| self.strains[*b].share.total_cmp(&self.strains[*a].share));
        let held = held.into_iter().map(|j| one(j, false, self.strains[j].how, self.strains[j].load));
        self.breaks.iter().map(|b| one(b.joint, true, b.how, b.load)).chain(held).collect()
    }

    fn give_way(&mut self, clump: usize, joint: usize, how: How, load: f64) {
        self.whole[joint] = false;
        let limit = self.rig.joints[joint].holds.of(how);
        self.breaks.push(Break { joint, how, load, limit, after_s: self.touched.unwrap_or(0.0) });
        // Everything that hangs on the child leaves. Parents come first, so one pass finds it all.
        let mut leaves = vec![false; self.rig.pieces.len()];
        leaves[self.rig.joints[joint].child] = true;
        for (j, whole) in self.rig.joints.iter().zip(&self.whole) {
            leaves[j.child] |= *whole && leaves[j.parent];
        }
        let old = self.clumps[clump].clone();
        let part = |gone: bool| {
            let pieces: Vec<usize> = old.pieces.iter().copied().filter(|&i| leaves[i] == gone).collect();
            let (balance, tensor) = sum_up(&self.rig, &pieces);
            let arm = balance - old.balance;
            Clump {
                pieces,
                balance,
                tensor,
                position: old.position + old.attitude.rotate(arm),
                velocity: old.velocity + old.attitude.rotate(old.spin.cross(arm)),
                still: 0.0,
                asleep: false,
                ..old
            }
        };
        let (stays, goes) = (part(false), part(true));
        self.clumps[clump] = stays;
        self.clumps.push(goes);
    }

    /// Move on by `dt` in this wind and air. `outside` pushes are held still meanwhile.
    pub fn tick(&mut self, dt: f64, solids: &[Solid], wind: Vec3, density: f64, outside: &[Outside]) {
        self.touching = false;
        // Loose pieces must not pass through each other between two looks.
        let mut parts = 1.0;
        if self.clumps.len() > 1 {
            let barrels = self.rig.pieces.iter().filter_map(|p| p.barrel);
            let thin = barrels.map(|b| b[2]).fold(f64::INFINITY, f64::min);
            let fast = self.clumps.iter().map(|c| c.velocity.norm()).fold(0.0, f64::max);
            parts = ceil(2.0 * fast * dt / thin).clamp(1.0, 16.0);
        }
        for _ in 0..parts as usize {
            self.jostle(dt / parts);
            self.part_tick(dt / parts, solids, wind, density, outside);
        }
        if let Some(t) = &mut self.touched {
            *t += dt;
            // Long after the crash, whatever still creeps is put to rest.
            if *t > if self.water { 60.0 } else { 30.0 } {
                for c in self.clumps.iter_mut().filter(|c| c.velocity.norm() < 1.0) {
                    (c.asleep, c.velocity, c.spin) = (true, Vec3::ZERO, Vec3::ZERO);
                }
            }
        }
        if self.touching && self.touched.is_none() {
            self.touched = Some(0.0);
        }
    }

    /// The middle line of a round piece as it lies now, and its radius.
    fn line(&self, clump: usize, piece: usize) -> Option<([Vec3; 2], f64)> {
        let [low, high, r] = self.rig.pieces[piece].barrel?;
        let (c, [below, above]) = (&self.clumps[clump], self.crushed(piece));
        let (low, high) = (low + below, high - above);
        // Its ends are round, and reach no further than it does.
        let r = r.min((high - low) / 2.0).max(1e-3);
        let (low, high) = (low + r, (high - r).max(low + r));
        Some(([low, high].map(|y| c.position + c.attitude.rotate(vec3(0.0, y, 0.0) - c.balance)), r))
    }

    /// How far the worst pair of loose pieces lies in each other, m.
    pub fn overlap(&self) -> f64 {
        let lines = |c: usize| self.clumps[c].pieces.iter().filter_map(move |&i| self.line(c, i));
        let mut most: f64 = 0.0;
        for a in 0..self.clumps.len() {
            for (b, (one, r)) in (a + 1..self.clumps.len()).flat_map(|b| lines(a).map(move |l| (b, l))) {
                for (two, s) in lines(b) {
                    let (x, y) = closest(one, two);
                    most = most.max(r + s - (x - y).norm());
                }
            }
        }
        most
    }

    /// Loose pieces push each other away. They do not bounce: what they lose bends metal.
    fn jostle(&mut self, dt: f64) {
        for a in 0..self.clumps.len() {
            for b in a + 1..self.clumps.len() {
                let (p, q) = (&self.clumps[a], &self.clumps[b]);
                if p.asleep && q.asleep {
                    continue;
                }
                let reach = self.size(a) + self.size(b) + (p.velocity - q.velocity).norm() * dt;
                if (p.position - q.position).norm() > reach {
                    continue;
                }
                let mut worst: Option<(f64, Vec3, Vec3)> = None;
                for &i in &p.pieces {
                    let Some((one, r)) = self.line(a, i) else { continue };
                    for &j in &q.pieces {
                        let Some((two, s)) = self.line(b, j) else { continue };
                        let (x, y) = closest(one, two);
                        let far = (x - y).norm();
                        // Lines that cross leave no way out to see: then away from each other's middle.
                        let mut out = if far > 0.1 * (r + s) { x - y } else { p.position - q.position };
                        if out.norm() < 1e-9 {
                            out = vec3(0.0, 1.0, 0.0);
                        }
                        let gap = far - r - s;
                        if worst.is_none_or(|w| gap < w.0) {
                            worst = Some((gap, out * (1.0 / out.norm()), (x + y) * 0.5));
                        }
                    }
                }
                let Some((gap, out, at)) = worst else { continue };
                let see = |c: &Clump| {
                    let back = c.attitude.conj();
                    let (arm, way) = (back.rotate(at - c.position), back.rotate(out));
                    let v = c.velocity.dot(out) + c.spin.cross(arm).dot(way);
                    (arm, way, v, c.eases(arm, way))
                };
                let (one, two) = (see(p), see(q));
                // They may close the gap that is left, and drift apart slowly where they overlap.
                let slack = 0.002;
                let most = if gap > 0.0 { gap / dt } else { -(0.2 * (-gap - slack).max(0.0) / dt).min(1.0) };
                let closing = two.2 - one.2;
                if closing <= most {
                    continue;
                }
                let push = (closing - most) / (one.3 + two.3);
                for (k, (arm, way, ..), sign) in [(a, one, 1.0), (b, two, -1.0)] {
                    let c = &mut self.clumps[k];
                    c.velocity += out * (sign * push / c.tensor.mass());
                    c.spin += c.tensor.yields(arm.cross(way * (sign * push)));
                    if closing > 0.3 {
                        (c.asleep, c.still) = (false, 0.0);
                    } else if c.asleep {
                        (c.velocity, c.spin) = (Vec3::ZERO, Vec3::ZERO);
                    }
                }
            }
        }
    }

    fn part_tick(&mut self, dt: f64, solids: &[Solid], wind: Vec3, density: f64, outside: &[Outside]) {
        let mut i = 0;
        // Clumps made on the way finish this tick with the ones they came from.
        let mut left = vec![1.0; self.clumps.len()];
        while i < self.clumps.len() {
            left.resize(self.clumps.len(), 1.0);
            while left[i] > 1e-9 && !self.clumps[i].asleep {
                let c = &self.clumps[i];
                let fast = c.velocity.norm() + c.spin.norm() * 2.0 * self.size(i);
                let near = self.lowest(i) < fast * dt * 1.5 + 0.01 || self.near(i, solids, fast * dt * 1.5);
                let n = if near { self.splits(i, dt) } else { ceil(c.spin.norm() * dt / 0.05).max(1.0) };
                let share = (1.0 / n).min(left[i]);
                let before = self.clumps.len();
                self.nudge(i, share * dt, solids, wind, density, outside, near);
                left[i] -= share;
                if self.clumps.len() > before {
                    left.push(left[i]);
                }
            }
            i += 1;
        }
    }

    fn size(&self, clump: usize) -> f64 {
        let c = &self.clumps[clump];
        let points = c.pieces.iter().flat_map(|&i| &self.rig.pieces[i].contacts);
        points.map(|k| (k.at - c.balance).norm()).fold(0.0, f64::max)
    }
    fn near(&self, clump: usize, solids: &[Solid], margin: f64) -> bool {
        let (p, size) = (self.clumps[clump].position, self.size(clump) + margin);
        solids.iter().any(|s| {
            let [x, z] = s.middle();
            let (dx, dz) = (p.x - x, p.z - z);
            sqrt(dx * dx + dz * dz) < s.reach() + size
        })
    }
    /// Steps short enough for the stiffest contacts to push back smoothly.
    fn splits(&self, clump: usize, dt: f64) -> f64 {
        let c = &self.clumps[clump];
        let points = c.pieces.iter().flat_map(|&i| &self.rig.pieces[i].contacts);
        let quick = |k: &Contact| {
            let arm = k.at - c.balance;
            let axes = [vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0)];
            k.stiff * axes.map(|a| c.eases(arm, a)).into_iter().fold(0.0, f64::max)
        };
        // A few of them at once.
        let rate = sqrt(3.0 * points.map(quick).fold(0.0, f64::max));
        ceil((rate / 0.35).max(c.spin.norm() / 0.05) * dt).clamp(4.0, 3000.0)
    }

    #[allow(clippy::too_many_arguments)]
    fn nudge(
        &mut self,
        clump: usize,
        dt: f64,
        solids: &[Solid],
        wind: Vec3,
        density: f64,
        outside: &[Outside],
        near: bool,
    ) {
        let n = self.rig.pieces.len();
        // Push on every piece, and its twist about the machine's origin, in the clump's axes.
        let mut pushes = vec![(Vec3::ZERO, Vec3::ZERO); n];
        let c = &self.clumps[clump];
        let (mass, back) = (c.tensor.mass(), c.attitude.conj());
        let mut touched = false;
        let mut drags = vec![0.0; n];
        let mut feet: Vec<Vec3> = vec![];
        for o in outside.iter().filter(|o| c.pieces.contains(&o.piece)) {
            pushes[o.piece].0 += o.force;
            pushes[o.piece].1 += o.at.cross(o.force) + o.twist;
        }
        let through = back.rotate(c.velocity - wind);
        // The air cannot take away more speed than there is, however light the piece.
        let area: f64 = c.pieces.iter().map(|&i| self.rig.pieces[i].area).sum();
        let slows = (0.5 * density * BLUFF * through.norm()).min(0.2 * mass / (area.max(1e-9) * dt));
        let blow = through * -slows;
        let wets = self.water && near;
        let motion = Motion {
            up: back.rotate(vec3(0.0, 1.0, 0.0)),
            height: c.position.y,
            balance: c.balance,
            velocity: back.rotate(c.velocity),
            spin: c.spin,
            mass,
            dt,
        };
        let mut soaked = vec![];
        for &i in c.pieces.iter().filter(|_| wets) {
            let p = &self.rig.pieces[i];
            let (force, twist, wet) = if let Some(f) = self.float(i) {
                water::push(&f, &motion)
            } else {
                // Fins and legs: flat things that only drag.
                let v = motion.velocity + c.spin.cross(p.at - c.balance);
                let under = c.position.y + (p.at - c.balance).dot(motion.up) < 0.0;
                let hard = (0.5 * water::DENSITY * BLUFF * p.area * v.norm()).min(0.2 * p.mass / dt);
                let by = if under { v * -hard } else { Vec3::ZERO };
                (by, p.at.cross(by), f64::from(u8::from(under)))
            };
            pushes[i].0 += force;
            pushes[i].1 += twist;
            soaked.push((i, wet));
        }
        touched |= soaked.iter().any(|s| s.1 > 0.0);
        for &i in &c.pieces {
            let p = &self.rig.pieces[i];
            pushes[i].0 += blow * p.area;
            pushes[i].1 += p.at.cross(blow * p.area);
            if !near {
                continue;
            }
            let marks = self.dents[i].iter_mut().zip(&mut self.dug[i]).zip(&mut self.blows[i]);
            for (k, ((dent, dug), blow)) in p.contacts.iter().zip(marks) {
                let arm = k.at - c.balance;
                let place = c.position + c.attitude.rotate(arm);
                let level = if self.water { place + vec3(0.0, 1e6, 0.0) } else { place };
                let Some((deep, out)) = depth(solids, level) else {
                    *dug = 0.0;
                    continue;
                };
                let out_here = back.rotate(out);
                let v = back.rotate(c.velocity) + c.spin.cross(arm);
                let closing = -v.dot(out_here);
                let give = deep - dent[0] - *dug;
                if give <= 0.0 {
                    continue;
                }
                touched = true;
                self.against_solid = out.y < 0.9;
                let (soft, thick) = k.pad;
                let (stiff, spring) = if give < thick {
                    (soft, soft * give)
                } else {
                    (k.stiff, soft * thick + k.stiff * (give - thick))
                };
                let eases = c.eases(arm, out_here);
                let dull = (2.0 * DULL * sqrt(stiff / eases)).min(0.25 / (eases * dt));
                let mut push = (spring + dull * closing).max(0.0);
                let mut crumples = false;
                // Thin walls fold up at a steady push, until there is nothing left to fold. Soil gives way too.
                let (y, across) = (out_here.y.abs(), sqrt((1.0 - out_here.y * out_here.y).max(0.0)));
                let folds = if k.crumple[0].is_finite() {
                    let room = y * k.room[0] + across * k.room[1];
                    let left = (1.0 - dent[0] / room).max(0.02);
                    (y * k.crumple[0] + across * k.crumple[1]) / (left * left)
                } else {
                    f64::INFINITY
                };
                let [long, thick, widest] = k.edge;
                let soil = if out.y > 0.999 && deep >= *dug {
                    // Soil also has to be thrown aside, which takes the more the faster it goes (Poncelet's law). For
                    // that part we take the pressure of a flow brought to a stop, half density x speed^2.
                    let thrown = 0.5 * SOIL_DENSITY * closing.max(0.0) * closing.max(0.0);
                    (BEARS + thrown) * long * (thick + *dug).min(widest)
                } else {
                    f64::INFINITY
                };
                let most = folds.min(soil);
                if push > most {
                    push = most;
                    let more = (give - most / k.stiff).clamp(0.0, (closing * dt).max(0.0));
                    if soil < folds {
                        *dug += more;
                    } else {
                        dent[0] += more;
                        dent[1] += more * y;
                        blow.1 += most * more;
                        crumples = more > 0.0;
                    }
                }
                let slide = v + out_here * closing;
                let speed = slide.norm();
                let hold = if speed > 1e-9 {
                    (GRIP * push / speed).min(0.25 / (c.eases(arm, slide * (1.0 / speed)) * dt))
                } else {
                    0.0
                };
                let force = out_here * push - slide * hold;
                feet.push(arm);
                drags[i] += ROLLS * push * arm.norm();
                if crumples && force.norm() > blow.0.norm() {
                    blow.0 = force;
                }
                pushes[i].0 += force;
                pushes[i].1 += k.at.cross(force);
            }
        }
        if let Some(l) = self.lines.filter(|l| c.pieces.contains(&l.piece)) {
            let open = (1.0 - self.touched.unwrap_or(0.0) / COLLAPSE).max(0.0);
            let v = through + c.spin.cross(l.at - c.balance);
            // It cannot take away more speed than there is.
            let pull = (0.5 * density * l.drag_area * open * v.norm()).min(0.2 * mass / dt);
            pushes[l.piece].0 += v * -pull;
            pushes[l.piece].1 += l.at.cross(v * -pull);
        }

        let (force, about) =
            c.pieces.iter().fold((Vec3::ZERO, Vec3::ZERO), |a, &i| (a.0 + pushes[i].0, a.1 + pushes[i].1));
        let mut torque = about - c.balance.cross(force);
        let turning = c.tensor.momentum(c.spin);
        let all: f64 = drags.iter().sum();
        if all > 0.0 && turning.norm() > 1e-12 {
            // It slows the turning, and never turns it round. The joints feel it from the pieces that touch.
            let slows = turning * (-all.min(0.25 * turning.norm() / dt) / turning.norm());
            torque += slows;
            for (p, by) in pushes.iter_mut().zip(&drags) {
                p.1 += slows * (by / all);
            }
        }
        for (i, wet) in soaked {
            self.leak(i, wet, dt);
        }
        let c = &self.clumps[clump];
        let felt = force * (1.0 / mass);
        let speeding = c.tensor.yields(torque - c.spin.cross(c.tensor.momentum(c.spin)));
        self.touching |= touched;

        if touched && let Some((joint, how, load)) = self.overloaded(clump, &pushes, felt, speeding) {
            self.touched.get_or_insert(0.0);
            self.give_way(clump, joint, how, load);
            // The pieces start afresh from here: this step was only to find out.
            return;
        }

        let c = &mut self.clumps[clump];
        c.velocity += (c.attitude.rotate(felt) + G) * dt;
        c.position += c.velocity * dt;
        // Turning momentum is what lasts, not spin: a tumbling body changes its spin by itself.
        let turning = c.attitude.rotate(c.tensor.momentum(c.spin) + torque * dt);
        let middle = c.spin + speeding * (dt / 2.0);
        c.attitude = (c.attitude + c.attitude.rate(middle).scale(dt)).unit();
        c.spin = c.tensor.yields(c.attitude.conj().rotate(turning));
        // What stands on a point is about to fall over, however slowly it moves.
        let down = c.attitude.conj().rotate(vec3(0.0, -1.0, 0.0));
        let wide = feet.iter().map(|f| (*f - down * f.dot(down)).norm()).fold(0.0, f64::max);
        let high = feet.iter().map(|f| f.dot(down)).fold(0.0, f64::max);
        let stands = high < 12.0 * wide;
        let calm = touched
            && (stands || wets)
            && c.velocity.norm() < 0.08
            && c.spin.norm() < if wets { 0.02 } else { 0.3 };
        c.still = if calm { c.still + dt } else { (c.still - 4.0 * dt).max(0.0) };
        if c.still > if wets { 1.5 } else { 0.4 } || (wets && c.position.y < -SUNK) {
            c.asleep = true;
            (c.velocity, c.spin) = (Vec3::ZERO, Vec3::ZERO);
        }
    }

    /// Cut every joint of a clump on paper. Notes the hardest loads and says which joint must break first.
    fn overloaded(
        &mut self,
        clump: usize,
        pushes: &[(Vec3, Vec3)],
        felt: Vec3,
        speeding: Vec3,
    ) -> Option<(usize, How, f64)> {
        let c = &self.clumps[clump];
        let mut beyond = vec![(Vec3::ZERO, Vec3::ZERO); pushes.len()];
        for &i in &c.pieces {
            let p = &self.rig.pieces[i];
            let r = p.at - c.balance;
            // Gravity pulls on everything alike, so no joint feels it.
            let needs = (felt + speeding.cross(r) + c.spin.cross(c.spin.cross(r))) * p.mass;
            let turns = times(&p.turning, speeding) + c.spin.cross(times(&p.turning, c.spin));
            beyond[i] = (needs - pushes[i].0, p.at.cross(needs) + turns - pushes[i].1);
        }
        let mut worst: Option<(f64, usize, How, f64)> = None;
        let mut felt_by = vec![];
        for (k, j) in self.rig.joints.iter().enumerate().rev() {
            if !self.whole[k] || !c.pieces.contains(&j.child) {
                continue;
            }
            let (force, about) = beyond[j.child];
            beyond[j.parent].0 += force;
            beyond[j.parent].1 += about;
            let (moment, h) = (about - j.at.cross(force), &j.holds);
            let along = force.dot(j.axis);
            let side = (force - j.axis * along).norm();
            let weak = moment.dot(j.weak).abs();
            let strong = moment.dot(j.axis.cross(j.weak)).abs();
            let twist = moment.dot(j.axis).abs();
            // Bending counts as if it were all the weak way, so that it compares with one limit.
            let bend = weak + strong * h.bend_nm[0] / h.bend_nm[1];
            let parts = [
                (How::Pull, (-along).max(0.0), h.pull_n),
                (How::Push, along.max(0.0), h.push_n),
                (How::Bend, bend, h.bend_nm[0]),
                (How::Side, side, h.side_n),
                (How::Twist, twist, h.twist_nm),
            ];
            let of = |i: usize| parts[i].1 / parts[i].2;
            let (a, b) = (of(0) + of(1) + of(2), of(3) + of(4));
            let share = sqrt(a * a + b * b);
            // All of it together, said as so much of the kind that does most.
            let main = parts.iter().max_by(|a, b| (a.1 / a.2).total_cmp(&(b.1 / b.2))).expect("five");
            felt_by.push((k, Strain { share, how: main.0, load: share * main.2 }));
            if share > 1.0 && worst.is_none_or(|w| share > w.0) {
                worst = Some((share, k, main.0, share * main.2));
            }
        }
        // When one goes, the rest are spared: only loads that all of them stood count.
        if worst.is_none() {
            for (k, now) in felt_by {
                if now.share > self.strains[k].share {
                    self.strains[k] = now;
                }
            }
        }
        worst.map(|(_, k, how, load)| (k, how, load))
    }
}
