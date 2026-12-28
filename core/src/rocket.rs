//! Turn a player's build, or a reference vehicle file, into something that can fly.
//! Stations run from the nose tip towards the tail, as in the asset files.

use crate::brakes::Brakes;
use crate::heat::{self, Skin};
use crate::joints::{JointReport, Section, Strengths, Wall, is_wall};
use crate::legs::Legs;
use crate::maker::{Made, Materials, Preset, Sketch};
use crate::math::interp;
use crate::propulsion::{Class, Engine, EngineFile, Kind};
use crate::sides::{Side, SideBuild};
use core::f64::consts::PI;
use libm::{log, sqrt};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ops::Range;

const PARTS_JSON: &str = include_str!("../../assets/parts/catalogue.json");
const ENGINES_JSON: &str = include_str!("../../assets/propulsion/engines.json");
const DENSITIES_JSON: &str = include_str!("../../assets/materials/densities.json");
const DRAG_JSON: &str = include_str!("../../assets/aero/drag.json");
const G0: f64 = 9.80665;

/// Everything a build can refer to.
#[derive(Clone, Debug)]
pub struct Catalog {
    /// kg per cubic metre. Every weight in a build is a volume times one of these.
    pub densities: BTreeMap<String, f64>,
    parts: Vec<Part>,
    engines: Vec<Engine>,
    drag: Vec<DragTable>,
    strengths: Strengths,
    /// How many of `parts` and `engines` came with the game. What follows is the player's own.
    given: (usize, usize),
}

/// A lump of mass shaped like a cylinder, solid or hollow.
#[derive(Clone, Copy, Debug)]
pub struct Lump {
    pub mass: f64,
    pub station: f64,
    pub length: f64,
    pub radius: f64,
    pub hollow: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Load {
    pub full: Lump,
    /// Liquids settle to the bottom of the tank; solid grains burn outwards from the core.
    pub settles: bool,
}

impl Load {
    pub(crate) fn at(&self, share_left: f64) -> Lump {
        let mut l = self.full;
        l.mass *= share_left;
        if self.settles {
            l.station += l.length * (1.0 - share_left) / 2.0;
            l.length *= share_left;
        }
        l
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Fins {
    pub count: u32,
    #[serde(rename = "root_chord_m")]
    pub root: f64,
    #[serde(rename = "tip_chord_m")]
    pub tip: f64,
    #[serde(rename = "span_m")]
    pub span: f64,
    #[serde(rename = "sweep_length_m")]
    pub sweep: f64,
    #[serde(rename = "leading_edge_from_nose_m", default)]
    pub leading_edge: f64,
    /// Radius of the body they stand on.
    #[serde(rename = "body_radius_m", default)]
    pub body_radius: f64,
    #[serde(rename = "thickness_m", default)]
    pub thickness: f64,
    /// A pair of wings in one plane. They lift one way only.
    #[serde(default)]
    pub planar: bool,
    /// Turned this far about the line they stand on, which makes the rocket spin.
    #[serde(default)]
    pub cant_deg: f64,
    /// Open tubes around the body instead of plates. `span` is then their width, and both chords their length.
    #[serde(default)]
    pub tube: bool,
    /// Drag area set by the player, m2.
    #[serde(skip)]
    pub set_drag_m2: Option<f64>,
    #[serde(default)]
    pub edge: Edge,
    /// Height of the bumps on its surface, m. None is ordinary paint.
    #[serde(skip)]
    pub rough_m: Option<f64>,
    /// Stiffness against shear of a fin that is one solid plate, Pa. None: hollow, or not known.
    #[serde(skip)]
    pub shear_pa: Option<f64>,
}

impl Fins {
    /// Airspeed at which bending and twisting feed each other: Martin, NACA TN 4197 (1958), for solid plates of even
    /// thickness. The number holds the quarter-chord offset of the balance axis and air's ratio of heats, 1.4.
    pub fn flutter_speed(&self, air: &crate::atmosphere::Air) -> Option<f64> {
        let shear = self.shear_pa.filter(|_| self.thickness > 0.0 && self.span > 0.0 && self.root > 0.0)?;
        let slender = 2.0 * self.span / (self.root + self.tip);
        // The report means wings that get thinner towards the tip as they get narrower. A plate does not: its
        // resistance to twisting goes with its width, so the average width stands in.
        let thin = 2.0 * self.thickness / (self.root + self.tip);
        let taper = self.tip / self.root;
        let load = 24.0 * 0.25 * 1.4 / PI * air.pressure_pa * slender * slender * slender * (taper + 1.0)
            / (2.0 * thin * thin * thin * (slender + 2.0));
        Some(air.speed_of_sound_m_s * sqrt(shear / load))
    }
}

/// How the front and rear edges of fins are shaped.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Edge {
    Square,
    #[default]
    Rounded,
    /// Round in front, and sharp behind.
    Airfoil,
}

/// A place where the body widens or narrows. That is where a body makes lift.
#[derive(Clone, Copy, Debug)]
pub struct Shoulder {
    pub stage: usize,
    /// Where the lift acts.
    pub station: f64,
    /// Radius squared behind it, less radius squared in front, m2.
    pub change: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Parachute {
    #[serde(rename = "diameter_m")]
    pub diameter: f64,
    #[serde(default = "one")]
    pub count: u32,
    pub cd: f64,
    pub deploy: Deploy,
    /// The same canopy opening further, not a second one.
    #[serde(rename = "replaces_previous", default)]
    pub replaces: bool,
    /// A cloth wing that glides: span and depth. Its drag factor counts on this area.
    #[serde(rename = "wing_m", default)]
    pub wing: Option<[f64; 2]>,
}

impl Parachute {
    pub fn drag_area(&self) -> f64 {
        f64::from(self.count) * self.cd * PI * self.diameter * self.diameter / 4.0
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Deploy {
    Apogee,
    DescentBelowAgl { altitude_m: f64 },
}

#[derive(Clone, Debug)]
pub struct Stage {
    pub engine: Engine,
    pub dry: Vec<Lump>,
    pub loads: Vec<Load>,
    pub fins: Vec<Fins>,
    pub legs: Vec<Legs>,
    pub brakes: Vec<Brakes>,
    pub front: f64,
    pub back: f64,
    /// Widest body radius of this stage.
    pub radius: f64,
}

impl Stage {
    pub fn propellant(&self) -> f64 {
        self.loads.iter().map(|l| l.full.mass).sum()
    }
}

/// Stages are listed top first and fire bottom first.
#[derive(Clone, Debug)]
pub struct Rocket {
    pub length: f64,
    pub radius: f64,
    pub area: f64,
    pub shoulders: Vec<Shoulder>,
    /// (station, body radius) from nose to tail.
    pub outline: Vec<(f64, f64)>,
    /// The tower that pulls a capsule clear in an emergency. Dropped once the climb is safe.
    pub escape_tower: Option<Lump>,
    /// How the top of the rocket falls once it is alone: a capsule settles blunt end first.
    pub capsule: bool,
    /// Published drag of a reference rocket, against Mach.
    pub drag: Vec<(f64, f64)>,
    /// Drag worked out from the shape, for every run of stages that can fly by itself.
    pub shape_drag: Vec<(Range<usize>, Vec<(f64, f64)>)>,
    /// Stretches whose drag the player set: first and last station, and drag area, m2.
    pub set_drag: Vec<(f64, f64, f64)>,
    /// The complete rocket's drag comes from a table of the player's: with the engines off, and burning.
    pub drag_given: Option<[Vec<(f64, f64)>; 2]>,
    /// 1 unless a flight is made to differ on purpose. The tables hold it already.
    pub drag_share: f64,
    /// Stretches with another surface than ordinary paint: first and last station, and height of the bumps, m.
    pub rough: Vec<(f64, f64, f64)>,
    /// Lift of the complete rocket as measured elsewhere, in place of ours: (Mach, slope per radian on the widest
    /// cross-section), and (Mach, station it acts at). Empty: worked out.
    pub set_lift: [Vec<(f64, f64)>; 2],
    pub stages: Vec<Stage>,
    pub parachutes: Vec<Parachute>,
    /// Where the parachute lines are attached.
    pub parachute_station: f64,
    /// Added up once, when the parts are joined. Flights read weights from here on, never volumes.
    pub volume: Option<Volume>,
    /// Share of the lift that follows from the shape, and how far the engines point off the long axis (body x and
    /// z, as a share of thrust). 1 and 0 unless a flight is made to differ on purpose.
    pub lift: f64,
    pub engine_lean: [f64; 2],
    /// Small thrusters that turn it about its long axis, by stage.
    pub rollers: Vec<Roller>,
    /// Every part in its place, for when it comes apart. Empty for the reference rockets.
    pub sections: Vec<Section>,
    /// Boosters and pods beside the lowest stage.
    pub sides: Vec<Side>,
}

/// Thrusters of one part that can push around the body.
#[derive(Clone, Copy, Debug)]
pub struct Roller {
    pub stage: usize,
    pub torque_n_m: f64,
    /// How long they can push, where the part's gas is known. Endless otherwise.
    pub seconds: f64,
}

/// What a finished rocket is filled with, and the weight that follows from it.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Volume {
    /// Inside the outer skin, nose to tail, without fins.
    pub outside_m3: f64,
    pub hardware_m3: f64,
    pub propellant_m3: f64,
    /// Room left over: cabins, gaps between tanks, and the gas above the liquid.
    pub empty_m3: f64,
    pub dry_kg: f64,
    pub propellant_kg: f64,
    pub total_kg: f64,
    /// Every material and propellant on board.
    pub materials: BTreeMap<String, Amount>,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Amount {
    pub m3: f64,
    pub kg: f64,
}

impl Volume {
    fn add(&mut self, material: &str, m3: f64, density: f64) {
        let sum = self.materials.entry(material.to_string()).or_default();
        sum.m3 += m3;
        sum.kg += m3 * density;
    }

    fn add_all(&mut self, one: &Self, times: f64) {
        for (name, a) in &one.materials {
            let sum = self.materials.entry(name.clone()).or_default();
            sum.m3 += times * a.m3;
            sum.kg += times * a.kg;
        }
        self.outside_m3 += times * one.outside_m3;
        self.hardware_m3 += times * one.hardware_m3;
        self.propellant_m3 += times * one.propellant_m3;
        self.empty_m3 += times * one.empty_m3;
        self.dry_kg += times * one.dry_kg;
        self.propellant_kg += times * one.propellant_kg;
        self.total_kg += times * one.total_kg;
    }
}

/// Shear stiffness of a set of fins, if their weight says that they are solid plates of one material.
fn plate_shear(f: &Fins, p: &Part) -> Option<f64> {
    let m = p.made_of.first().filter(|_| !f.tube && !f.planar)?;
    let plates = f64::from(f.count) * f.span * (f.root + f.tip) / 2.0 * f.thickness;
    let stiff = crate::maker::STIFFNESS.iter().find(|s| s.0 == m.material)?.1;
    ((m.volume_m3 / plates - 1.0).abs() < 0.25).then(|| stiff * crate::maker::shear_share(&m.material))
}

/// Volume of the body turned around its axis, as a row of slices of a cone.
fn body_volume(outline: &[(f64, f64)]) -> f64 {
    outline
        .windows(2)
        .map(|w| PI / 3.0 * (w[1].0 - w[0].0) * (w[0].1 * w[0].1 + w[0].1 * w[1].1 + w[1].1 * w[1].1))
        .sum()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MassProperties {
    pub mass: f64,
    /// Centre of gravity, from the nose tip.
    pub station: f64,
    pub transverse: f64,
    pub axial: f64,
}

pub fn mass_properties(lumps: impl Iterator<Item = Lump> + Clone) -> MassProperties {
    let mass: f64 = lumps.clone().map(|l| l.mass).sum();
    let station = lumps.clone().map(|l| l.mass * l.station).sum::<f64>() / mass;
    let (mut transverse, mut axial) = (0.0, 0.0);
    for l in lumps {
        let own = l.mass * l.radius * l.radius * if l.hollow { 1.0 } else { 0.5 };
        let arm = l.station - station;
        axial += own;
        transverse += own / 2.0 + l.mass * l.length * l.length / 12.0 + l.mass * arm * arm;
    }
    MassProperties { mass, station, transverse, axial }
}

impl Rocket {
    /// Mass properties of a run of stages. `left` is the propellant remaining in every stage, then in one booster of
    /// every set on the sides, kg.
    pub fn mass(&self, stages: Range<usize>, left: &[f64]) -> MassProperties {
        let run = stages.clone();
        let tower = self.escape_tower.filter(|_| stages.start == 0);
        let lumps = stages.flat_map(|i| {
            let s = &self.stages[i];
            let full = s.propellant();
            let share = if full > 0.0 { left[i] / full } else { 0.0 };
            s.dry.iter().copied().chain(s.loads.iter().map(move |l| l.at(share)))
        });
        let core = mass_properties(lumps.chain(tower));
        if self.sides_on(&run).next().is_none() { core } else { self.with_sides(core, &run, left) }
    }

    /// Body radius at a station.
    pub fn radius_at(&self, station: f64) -> f64 {
        interp(&self.outline, station)
    }

    /// Widest cross-section of a run of stages.
    pub fn frontal_area(&self, stages: Range<usize>) -> f64 {
        let r = self.stages[stages].iter().map(|s| s.radius).fold(0.0, f64::max);
        PI * r * r
    }

    /// Propellant of every stage, then of one booster of every set.
    pub fn full_tanks(&self) -> Vec<f64> {
        self.stages.iter().map(Stage::propellant).chain(self.sides.iter().map(Side::propellant)).collect()
    }

    /// What the builder screen shows, stage by stage in firing order.
    pub fn report(&self) -> Report {
        let mut rocket = self.clone();
        let sea = crate::atmosphere::Atmosphere::earth().at(0.0);
        let full = self.full_tanks();
        let mut delta_v = 0.0;
        let mut stages: Vec<StageReport> = vec![];
        for i in (0..self.stages.len()).rev() {
            let s = &self.stages[i];
            if s.engine.class() == Class::None {
                continue;
            }
            let first = stages.is_empty();
            let loaded = rocket.mass(0..i + 1, &full);
            let (start_cp, together) = if first && !self.sides.is_empty() {
                (crate::aero::centre_of_pressure(self, 0..i + 1, 0.0).1, Some(self.together(&full)))
            } else {
                (0.0, None)
            };
            // Boosters are gone by the time the stage runs dry. Pods stay.
            rocket.sides.iter_mut().filter(|s| s.pushes()).for_each(|s| s.attached = false);
            let mut after = full.clone();
            after[i] *= s.engine.residual;
            let empty = rocket.mass(0..i + 1, &after);
            let (_, cp) = crate::aero::centre_of_pressure(&rocket, 0..i + 1, 0.0);
            delta_v += together
                .as_ref()
                .map_or_else(|| s.engine.exhaust_speed() * log(loaded.mass / empty.mass), |t| t.delta_v);
            // Shortly after ignition; the first stage pushes against sea-level air.
            let count = f64::from(s.engine.count);
            let start = if stages.is_empty() { 101_325.0 } else { 0.0 };
            let beside = if first { self.sides.iter().map(|s| s.settled(start)).sum() } else { 0.0 };
            let thrust = count * s.engine.settled(start) + beside;
            let (mut peak_g, burn_time_s) = self.peak_acceleration(i, loaded.mass, empty.mass, start);
            if let Some(t) = &together {
                peak_g = t.peak_g;
            }
            let cp_start = if together.is_some() { start_cp } else { cp };
            stages.push(StageReport {
                stage: i,
                engine: s.engine.id.clone(),
                engines: s.engine.count,
                ignition_mass_kg: loaded.mass,
                burnout_mass_kg: empty.mass,
                propellant_kg: full[i],
                thrust_n: thrust,
                twr: thrust / (loaded.mass * G0),
                start_acceleration_m_s2: thrust / loaded.mass - if stages.is_empty() { G0 } else { 0.0 },
                burnout_g: count * s.engine.settled(0.0) / (empty.mass * G0),
                peak_g,
                burn_time_s,
                steers: s.engine.gimbal_deg > 0.0,
                cg_from_nose_m: loaded.station,
                cp_from_nose_m: cp_start,
                static_margin_cal: (cp_start - loaded.station) / (2.0 * self.radius),
                static_margin_cal_burnout: (cp - empty.station) / (2.0 * self.radius),
                inertia_transverse_kg_m2: loaded.transverse,
                flutter_m_s: self.stages[..=i]
                    .iter()
                    .flat_map(|s| &s.fins)
                    .filter_map(|f| f.flutter_speed(&sea))
                    .reduce(f64::min),
            });
            rocket.escape_tower = None;
        }
        Report {
            sides: self.sides.iter().map(SideReport::of).collect(),
            length_m: self.length,
            ideal_delta_v_m_s: delta_v,
            volume: self.volume.clone(),
            joints: self.joint_report(),
            firing_order: stages,
        }
    }

    /// The first stage and the boosters beside it, burning side by side. In every short piece of the burn the speed
    /// gained is the average exhaust speed times the logarithm of the masses.
    fn together(&self, full: &[f64]) -> Together {
        const PIECES: usize = 400;
        let mut r = self.clone();
        let n = self.stages.len();
        let e = &self.stages[n - 1].engine;
        let count = f64::from(e.count);
        let solid = matches!(e.kind, Kind::Solid { .. });
        let core_time = match e.class() {
            Class::None => 0.0,
            Class::Solid => e.burn_time(),
            _ => e.lasts(full[n - 1] * (1.0 - e.residual) / count),
        };
        let core_left = |t: f64| {
            let part = || (e.at_full_flow(t) / e.at_full_flow(core_time)).min(1.0);
            let used = if solid { e.burnt_share(t) } else { (1.0 - e.residual) * part() };
            full[n - 1] * (1.0 - used)
        };
        let end = self.sides.iter().map(Side::burn_time).fold(core_time, f64::max);
        let mut left = full.to_vec();
        let mut out = Together { delta_v: 0.0, peak_g: 0.0 };
        for i in 0..PIECES {
            let [t0, t1] = [i, i + 1].map(|k| end * k as f64 / PIECES as f64);
            for s in r.sides.iter_mut().filter(|s| s.pushes() && s.burn_time() <= t0) {
                s.attached = false;
            }
            let before = r.mass(0..n, &left).mass;
            let core_used = left[n - 1] - core_left(t1);
            let (mut used, mut push) = (core_used, core_used * e.exhaust_speed());
            left[n - 1] = core_left(t1);
            let mut thrust = if t0 < core_time { count * e.thrust(t0, 1.0, 0.0) } else { 0.0 };
            for (k, s) in r.sides.iter().enumerate().filter(|(_, s)| s.attached) {
                let now = s.left_after(t1);
                let gone = f64::from(s.count) * (left[n + k] - now);
                used += gone;
                push += gone * s.rocket.stages[0].engine.exhaust_speed();
                left[n + k] = now;
                thrust += s.thrust(t0, 0.0);
            }
            if used > 0.0 {
                out.delta_v += push / used * log(before / (before - used));
            }
            out.peak_g = out.peak_g.max(thrust / (before * G0));
        }
        out
    }

    /// Hardest push of a stage with no engine shut down early, in g, and how long it burns.
    fn peak_acceleration(&self, stage: usize, full: f64, empty: f64, start_pa: f64) -> (f64, f64) {
        let e = &self.stages[stage].engine;
        let count = f64::from(e.count);
        if let Kind::Solid { curve, .. } = &e.kind {
            let g = |t: f64, f: f64| f / ((full - (full - empty) * e.burnt_share(t)) * G0);
            return (curve.iter().map(|&(t, f)| count * g(t, f)).fold(0.0, f64::max), e.burn_time());
        }
        let first = e.settled(start_pa) / full;
        let last = e.settled(0.0) / empty;
        (count * first.max(last) / G0, e.lasts((full - empty) / count))
    }

    /// On the widest cross-section of these stages.
    pub fn drag_coefficient(&self, stages: &Range<usize>, mach: f64) -> f64 {
        let own = self.shape_drag.iter().find(|(s, _)| s == stages);
        interp(own.map_or(&self.drag, |(_, t)| t), mach)
    }
}

struct Together {
    delta_v: f64,
    peak_g: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub sides: Vec<SideReport>,
    pub length_m: f64,
    pub ideal_delta_v_m_s: f64,
    /// None for the reference rockets, whose weights are measured.
    pub volume: Option<Volume>,
    pub joints: Vec<JointReport>,
    pub firing_order: Vec<StageReport>,
}

/// A set of side boosters or pods. Numbers are for one of them.
#[derive(Clone, Debug, Serialize)]
pub struct SideReport {
    pub count: u32,
    pub mass_kg: f64,
    pub dry_kg: f64,
    pub propellant_kg: f64,
    pub length_m: f64,
    pub thrust_n: f64,
    pub burn_time_s: f64,
    /// Distance from the rocket's axis, for drawing.
    pub off_m: f64,
}

impl SideReport {
    fn of(s: &Side) -> Self {
        let mass = s.rocket.mass(0..1, &s.rocket.full_tanks()).mass;
        Self {
            count: s.count,
            mass_kg: mass,
            dry_kg: mass - s.propellant(),
            propellant_kg: s.propellant(),
            length_m: s.rocket.length,
            thrust_n: s.settled(101_325.0) / f64::from(s.count),
            burn_time_s: s.burn_time(),
            off_m: s.off,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct StageReport {
    pub stage: usize,
    pub engine: String,
    pub engines: u32,
    pub ignition_mass_kg: f64,
    pub burnout_mass_kg: f64,
    pub propellant_kg: f64,
    pub thrust_n: f64,
    pub twr: f64,
    /// How fast it picks up speed at ignition. The first stage has to beat gravity.
    pub start_acceleration_m_s2: f64,
    /// Felt by the crew as the tanks run dry, all engines still running.
    pub burnout_g: f64,
    pub peak_g: f64,
    pub burn_time_s: f64,
    pub steers: bool,
    pub cg_from_nose_m: f64,
    pub cp_from_nose_m: f64,
    pub static_margin_cal: f64,
    pub static_margin_cal_burnout: f64,
    pub inertia_transverse_kg_m2: f64,
    /// Airspeed at which its fins would begin to flutter in the air of the average sea level.
    pub flutter_m_s: Option<f64>,
}

// ---- builds: assets/builds/*.json ----

#[derive(Clone, Debug, Deserialize)]
pub struct Build {
    pub stages: Vec<BuildStage>,
    /// Parts of any width join. Steps between them stay, and the air feels them.
    #[serde(default)]
    pub loose: bool,
    /// Sets of boosters and pods beside the last stage.
    #[serde(default)]
    pub sides: Vec<SideBuild>,
    #[serde(default)]
    pub air: AirTables,
}

#[derive(Clone, Debug, Deserialize)]
pub struct BuildStage {
    /// Part ids, nose to tail.
    pub stack: Vec<String>,
    #[serde(default)]
    pub surface: Vec<SurfacePart>,
    /// Share of the liquid tanks that is filled.
    #[serde(default = "full")]
    pub fill: f64,
    /// What the player typed in for parts of the stack, in place of what follows from shape and material.
    #[serde(default)]
    pub set_weights: Vec<SetWeight>,
    /// The same for the stage as a whole. It wins over its parts.
    #[serde(default)]
    pub set_stage: Set,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct SetWeight {
    /// Index into `stack`.
    pub on: usize,
    #[serde(flatten)]
    pub set: Set,
}

/// Values typed in by the player. None: worked out.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Set {
    /// Without propellant.
    #[serde(default)]
    pub dry_kg: Option<f64>,
    /// Balance point above the lower face, without propellant.
    #[serde(default)]
    pub balance_m: Option<f64>,
    /// Drag coefficient on its own widest cross-section, or for fins, on that of the body they stand on.
    #[serde(default)]
    pub cd: Option<f64>,
    /// Height of the bumps on its surface, m.
    #[serde(default)]
    pub rough_m: Option<f64>,
}

/// What a wind tunnel or another program says about the complete rocket.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct AirTables {
    /// (Mach, drag coefficient) on the widest cross-section.
    #[serde(default)]
    pub drag: Vec<(f64, f64)>,
    /// The same with the engines burning. Empty: as with them off.
    #[serde(default)]
    pub drag_on: Vec<(f64, f64)>,
    /// (Mach, lift slope per radian on the same area, metres from the nose tip to where it acts).
    #[serde(default)]
    pub lift: Vec<(f64, f64, f64)>,
}

impl AirTables {
    fn problems(&self) -> Option<String> {
        let rising =
            |v: Vec<f64>| v.windows(2).all(|w| w[0] < w[1]) && v.iter().all(|m| (0.0..=50.0).contains(m));
        if !rising(self.drag.iter().map(|r| r.0).collect())
            || !rising(self.drag_on.iter().map(|r| r.0).collect())
            || !rising(self.lift.iter().map(|r| r.0).collect())
        {
            return Some("the Mach numbers of an air table must rise from row to row".into());
        }
        if !self.drag.iter().all(|r| CD_LIMITS.contains(&r.1)) {
            return Some("drag coefficients in an air table must be between 0 and 20".into());
        }
        if !self.lift.iter().all(|r| (0.1..=1000.0).contains(&r.1) && (-10.0..=200.0).contains(&r.2)) {
            return Some("an air table for lift needs a slope above 0.1 and a place on the rocket".into());
        }
        None
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct SurfacePart {
    pub part: String,
    /// Index into `stack`.
    pub on: i64,
    pub offset_y_m: f64,
    #[serde(flatten)]
    pub set: Set,
}

impl BuildStage {
    /// The player's own values for a part of the stack.
    fn set_on(&self, on: usize) -> Set {
        self.set_weights.iter().rfind(|w| w.on == on).map(|w| w.set).unwrap_or_default()
    }
}

/// Lightest and heaviest part a player may ask for, kg.
const WEIGHT_LIMITS: std::ops::RangeInclusive<f64> = 0.001..=10_000_000.0;
const CD_LIMITS: std::ops::RangeInclusive<f64> = 0.0..=20.0;

impl Build {
    pub fn from_json(text: &str) -> Result<Self, String> {
        serde_json::from_str(text).map_err(|e| e.to_string())
    }
}

impl Catalog {
    pub fn bundled() -> Self {
        Self::from_json(PARTS_JSON, ENGINES_JSON, DRAG_JSON, DENSITIES_JSON)
            .expect("bundled catalogue is valid")
    }

    pub fn from_json(parts: &str, engines: &str, drag: &str, densities: &str) -> Result<Self, String> {
        let err = |e: serde_json::Error| e.to_string();
        let parts: PartFile = serde_json::from_str(parts).map_err(err)?;
        let engines: EngineFile = serde_json::from_str(engines).map_err(err)?;
        let drag: DragFile = serde_json::from_str(drag).map_err(err)?;
        let densities: DensityFile = serde_json::from_str(densities).map_err(err)?;
        for p in &parts.parts {
            let used = p.made_of.iter().map(|m| &m.material).chain(p.tanks.iter().map(|t| &t.material));
            for m in used {
                if !densities.density_kg_m3.contains_key(m) {
                    return Err(format!("{} is made of {m}, which has no density", p.id));
                }
            }
        }
        let mut engines: Vec<Engine> =
            engines.engines.into_iter().map(Engine::try_from).collect::<Result<_, _>>()?;
        // A large solid booster is its own part, so the part knows how wide it is.
        for e in engines.iter_mut().filter(|e| e.class() == Class::Solid && e.mouth_m2 == 0.0) {
            let part = parts.parts.iter().find(|p| p.engine.as_deref() == Some(&e.id));
            e.mouth_m2 = part.map_or(0.0, |p| PI * p.diameter_m * p.diameter_m / 4.0);
        }
        Ok(Self {
            densities: densities.density_kg_m3,
            given: (parts.parts.len(), engines.len()),
            parts: parts.parts,
            engines,
            drag: drag.tables,
            strengths: Strengths::bundled(),
        })
    }

    /// Work out an own part without keeping it.
    pub fn make(&self, sketch: &Sketch) -> Result<Made, String> {
        let materials = Materials {
            densities: &self.densities,
            strengths: &self.strengths.strength_pa,
            buckling_share: self.strengths.buckling_share,
        };
        sketch.make(&materials, |id| self.preset(id))
    }

    /// Replace the player's own parts by these. Each answers for itself; a bad one is left out.
    pub fn keep_own(&mut self, sketches: &[Sketch]) -> Vec<Result<Made, String>> {
        self.parts.truncate(self.given.0);
        self.engines.truncate(self.given.1);
        sketches
            .iter()
            .map(|s| {
                if self.part(&s.id).is_some() {
                    return Err(format!("there are two parts called {}", s.id));
                }
                let made = self.make(s)?;
                let part: Part = serde_json::from_value(made.part.clone()).map_err(|e| e.to_string())?;
                if let Some(t) = &s.engine {
                    let like = self.engine(&t.like)?;
                    let mut own = match &t.motor {
                        Some(m) => like.measured(&s.id, m.propellant_kg, &m.curve, m.exit_area()),
                        None => like.scaled(&s.id, made.scale),
                    };
                    if own.mouth_m2 > 0.0 {
                        own.mouth_m2 = PI * t.exit_diameter_m * t.exit_diameter_m / 4.0;
                    }
                    self.engines.push(own);
                }
                self.parts.push(part);
                Ok(made)
            })
            .collect()
    }

    /// An engine from the catalogue that own engines may copy: its performance and what one is made of.
    fn preset(&self, id: &str) -> Option<Preset> {
        let e = self.engines[..self.given.1].iter().find(|e| e.id == id)?;
        let p = self.parts[..self.given.0].iter().find(|p| p.engine.as_deref() == Some(id));
        let class = e.class();
        let round = |d: f64| PI * d * d / 4.0;
        // The space it takes: a nozzle for liquids, the case for the others.
        let (area_m2, length_m) = match (&e.kind, e.case) {
            (Kind::Fluid { exit_area_m2, hybrid: false, .. }, _) => (*exit_area_m2, 0.0),
            (_, Some(c)) => (round(c.diameter_m), c.length_m),
            (Kind::Electric { .. }, _) => (round(if e.gimbal_deg > 0.0 { 0.3 } else { 0.1 }), 0.1),
            (Kind::Fluid { .. }, _) => (round(0.14), 1.3),
            (Kind::Solid { .. }, _) => (round(p?.diameter_m), p?.length_m),
            (Kind::None, _) => return None,
        };
        let most = |pa: f64| match &e.kind {
            Kind::Solid { curve, .. } => curve.iter().map(|c| c.1).fold(0.0, f64::max),
            _ => e.settled(pa),
        };
        let shared = Preset {
            class,
            area_m2,
            length_m,
            propellant_kg: e.propellant_kg,
            burns_s: match &e.kind {
                Kind::Solid { .. } => e.burn_time(),
                // At full flow. The start is not longer in a larger copy.
                _ => e.propellant_kg * (1.0 - e.residual) / e.flow(1.0),
            },
            thrust_vacuum_n: most(0.0),
            thrust_ground_n: most(101_325.0),
            made_of: vec![],
        };
        if class != Class::Liquid {
            let made_of = match (e.case, p) {
                (Some(c), _) => {
                    let m3 = c.hardware_kg / self.densities["aluminum_6061_t6"];
                    vec![("motor hardware".into(), "aluminum_6061_t6".into(), m3)]
                }
                (None, Some(p)) => {
                    const AROUND: [&str; 4] = ["tube", "coupling rings", "centring plates", "plate"];
                    let own = p.made_of.iter().filter(|m| !AROUND.contains(&m.what.as_str()));
                    own.map(|m| (m.what.clone(), m.material.clone(), m.volume_m3)).collect()
                }
                _ => return None,
            };
            return Some(Preset { made_of, ..shared });
        }
        let p = p?;
        // Only the engine itself, not the skirts, beams and tanks around it.
        const ALSO: [&str; 4] =
            ["chamber and nozzle", "pumps and valves", "thrust frame", "motor drive and batteries"];
        const NOT: [&str; 3] = ["engine beams", "engine fairings", "engine section skirt"];
        let own = p.made_of.iter().filter(|m| {
            (m.what.starts_with("engine ") || ALSO.contains(&m.what.as_str()))
                && !NOT.contains(&m.what.as_str())
        });
        let n = f64::from(p.count);
        let made_of = own.map(|m| (m.what.clone(), m.material.clone(), m.volume_m3 / n)).collect();
        Some(Preset { made_of, ..shared })
    }

    fn part(&self, id: &str) -> Option<&Part> {
        self.parts.iter().find(|p| p.id == id)
    }

    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.parts.iter().map(|p| p.id.as_str())
    }

    /// Dry weight of a part and its centre of gravity above the part's aft face.
    pub fn weigh(&self, id: &str) -> Option<(f64, f64)> {
        self.part(id).map(|p| self.weigh_part(p))
    }

    /// Weight and balance point of a part as built, with its materials added to the rocket's sum. A weight set by
    /// the player keeps the part's volume and balance point, and makes everything in it heavier or lighter alike.
    fn put_in(&self, p: &Part, set: Option<f64>, volume: &mut Volume) -> (f64, f64) {
        let (own, height) = self.weigh_part(p);
        let mass = set.unwrap_or(own);
        for m in &p.made_of {
            volume.add(&m.material, m.volume_m3, self.densities[&m.material] * (mass / own));
        }
        (mass, height)
    }

    /// Everything that holds the part together, spread evenly along its length.
    fn wall(&self, p: &Part, length: f64) -> Wall {
        let mut out = Wall::default();
        for m in p.made_of.iter().filter(|m| is_wall(&m.what)) {
            if let Some(strength) = self.strengths.strength_pa.get(&m.material) {
                out.area_m2 += m.volume_m3 / length;
                out.tears_n += m.volume_m3 / length * strength;
            }
        }
        out
    }

    /// The outside of a part with so much skin, and so large a blunt end.
    fn skin(&self, p: &Part, area: f64, face: f64) -> Skin {
        let outer = p.made_of.iter().any(|m| m.what.contains("outer skin"));
        let is_skin = |m: &&Piece| {
            if outer {
                m.what.contains("outer skin")
            } else {
                is_wall(&m.what) || p.category == "fins" || p.category == "wings"
            }
        };
        let mut out = Skin::default();
        let mut most = 0.0;
        for m in p.made_of.iter().filter(is_skin) {
            if !self.strengths.strength_pa.contains_key(&m.material) || area <= 0.0 {
                continue;
            }
            let (heat, stands) = heat::of_material(&m.material);
            out.holds += m.volume_m3 / area * self.densities[&m.material] * heat;
            if m.volume_m3 > most {
                (most, out.stands_k) = (m.volume_m3, stands);
            }
        }
        for m in &p.made_of {
            if m.what == "heat shield" && face > 0.0 {
                out.shield = [m.volume_m3 / face, self.densities[&m.material]];
            } else if let Some(carries) = heat::cover_of(&m.material).filter(|_| area > 0.0) {
                // Hydrogen tanks have theirs on the inside.
                if !m.what.contains("hydrogen") && !m.what.contains("base") {
                    out.cover += m.volume_m3 / area / carries;
                }
            }
        }
        out
    }

    fn weigh_part(&self, p: &Part) -> (f64, f64) {
        let of = |m: &Piece| self.densities[&m.material] * m.volume_m3;
        let mass: f64 = p.made_of.iter().map(of).sum();
        let moment: f64 = p.made_of.iter().map(|m| of(m) * m.at_m).sum();
        (mass, moment / mass)
    }

    pub fn engine(&self, id: &str) -> Result<&Engine, String> {
        self.engines.iter().find(|e| e.id == id).ok_or_else(|| format!("unknown engine: {id}"))
    }

    /// A published drag table by name.
    pub fn drag(&self, id: &str) -> Result<Vec<(f64, f64)>, String> {
        let t = self.drag.iter().find(|t| t.id == id);
        t.map(|t| t.cd_vs_mach.clone()).ok_or_else(|| format!("unknown drag table: {id}"))
    }

    /// Problems in plain words. Empty means the rocket can fly.
    pub fn check(&self, build: &Build) -> Vec<String> {
        let mut errors = self.check_stack(build, false);
        for s in &build.sides {
            let alone = Build {
                stages: vec![s.stage.clone()],
                loose: build.loose,
                sides: vec![],
                air: AirTables::default(),
            };
            errors.extend(self.check_stack(&alone, true).into_iter().map(|e| format!("side booster: {e}")));
            if !(2..=crate::sides::MOST_IN_A_SET).contains(&s.count) {
                errors
                    .push("a set of side boosters has 2 to 8 of them, or the rocket is not balanced".into());
            }
            if !(s.gap_m >= 0.0 && s.gap_m <= 5.0 && s.up_m >= 0.0 && s.turn_deg.is_finite()) {
                errors.push("side boosters must stand beside the rocket and not below it".into());
            }
        }
        if !build.sides.is_empty() && !(build.air.drag.is_empty() && build.air.lift.is_empty()) {
            errors.push(
                "an air table for the whole rocket does not work together with side boosters yet".into(),
            );
        }
        errors
    }

    /// One stack of parts. A booster on the side needs no parachute, and a pod no engine.
    fn check_stack(&self, build: &Build, side: bool) -> Vec<String> {
        let names = build.stages.iter().flat_map(|s| s.stack.iter().chain(s.surface.iter().map(|x| &x.part)));
        let unknown: Vec<String> =
            names.filter(|p| self.part(p).is_none()).map(|p| format!("unknown part: {p}")).collect();
        if !unknown.is_empty() {
            return unknown;
        }
        let part = |id: &String| self.part(id).expect("checked above");
        let mut errors = vec![];
        let flat: Vec<&Part> = build.stages.iter().flat_map(|s| s.stack.iter().map(part)).collect();
        for w in flat.windows(2) {
            let (upper, lower) = (w[0], w[1]);
            let over_interstage = upper.category == "engine" && lower.separates;
            match (upper.node("bottom"), lower.node("top")) {
                (_, None) => errors.push(format!("nothing can sit on top of {}", lower.id)),
                (None, Some(_)) if !over_interstage => {
                    errors
                        .push(format!("{} has no bottom node; put an interstage under an engine", upper.id));
                }
                (a, Some(b))
                    if !build.loose && a.or(upper.node("top")).is_some_and(|a| a.size_m != b.size_m) =>
                {
                    let a = a.or(upper.node("top")).map_or(0.0, |a| a.size_m);
                    errors.push(format!(
                        "{} and {} have different diameters: {} and {}",
                        upper.id,
                        lower.id,
                        width(a),
                        width(b.size_m)
                    ));
                }
                _ => {}
            }
        }
        // Tank domes and nozzles reach into hollow neighbours. Two that meet need something between them.
        let (mut above, mut room) = (None, 0.0);
        for p in &flat {
            let Some([low, high]) = p.clear_m else {
                room += p.length_m;
                continue;
            };
            if let Some(a) = above.filter(|_| !build.loose && room + high < -1e-6) {
                errors.push(format!(
                    "{a} and {} run into each other inside; put a longer hollow part between them",
                    p.id
                ));
            }
            (above, room) = (Some(&p.id), low);
        }
        if flat.first().is_none_or(|p| !["nose", "escape", "capsule"].contains(&p.category.as_str())) {
            errors.push("the first part must be a nose".into());
        }
        for (i, stage) in build.stages.iter().enumerate() {
            let parts: Vec<&Part> = stage.stack.iter().map(part).collect();
            let engines: Vec<&&Part> = parts.iter().filter(|p| p.category == "engine").collect();
            let class = match engines[..] {
                [e] => e.engine.as_ref().and_then(|id| self.engine(id).ok()).map(Engine::class),
                // A capsule on top may ride without an engine of its own.
                [] if side => Some(Class::None),
                [] if i == 0 && build.stages.len() > 1 && parts.iter().any(|p| p.category == "capsule") => {
                    Some(Class::None)
                }
                _ => None,
            };
            match class {
                None => errors.push(format!("stage {} needs exactly one engine", i + 1)),
                Some(Class::Liquid) => {
                    for kind in ["fuel", "oxidizer"] {
                        if !parts.iter().any(|p| p.tanks.iter().any(|t| t.holds == kind)) {
                            errors.push(format!("stage {} needs a {kind} tank", i + 1));
                        }
                    }
                }
                Some(Class::Electric) if i + 1 == build.stages.len() => {
                    errors.push("an electric engine cannot lift off".into());
                }
                _ => {}
            }
            if !(stage.fill > 0.0 && stage.fill <= 1.0) {
                errors.push(format!("stage {} must be filled between 0 and 100%", i + 1));
            }
            let whole = parts.iter().map(|p| p.length_m).sum::<f64>();
            let name = format!("stage {}", i + 1);
            let long = |id: &String| (id.clone(), part(id).length_m);
            let hand_set = stage.set_weights.iter().map(|w| (stage.stack.get(w.on).map(long), w.set));
            let on_sides = stage.surface.iter().map(|s| (Some(long(&s.part)), s.set));
            for (of, set) in hand_set.chain(on_sides).chain([(Some((name, whole)), stage.set_stage)]) {
                let Some((id, length)) = of else {
                    errors.push("a weight is set for a part that does not exist".into());
                    continue;
                };
                if set.dry_kg.is_some_and(|kg| !WEIGHT_LIMITS.contains(&kg)) {
                    errors.push(format!("the weight of {id} must be between 1 g and 10,000 t"));
                }
                if set.balance_m.is_some_and(|m| !(0.0..=length).contains(&m)) {
                    errors.push(format!("the balance point of {id} must lie inside it"));
                }
                if set.rough_m.is_some_and(|r| !(0.0..=0.01).contains(&r)) {
                    errors.push(format!("the bumps on {id} must be between 0 and 10 mm high"));
                }
                if set.cd.is_some_and(|cd| !CD_LIMITS.contains(&cd)) {
                    errors.push(format!("the drag coefficient of {id} must be between 0 and 20"));
                }
            }
            for s in &stage.surface {
                let host = usize::try_from(s.on).ok().and_then(|k| parts.get(k));
                let p = part(&s.part);
                match host {
                    None => errors.push(format!("{} is attached to a part that does not exist", p.id)),
                    Some(h) if s.offset_y_m < 0.0 || s.offset_y_m + p.foot() > h.length_m + 1e-9 => {
                        errors.push(format!("{} hangs off {}", p.id, h.id));
                    }
                    Some(_) if p.fins.is_none() && p.legs.is_none() && p.brakes.is_none() => {
                        errors.push(format!("{} cannot be attached to a side", p.id));
                    }
                    Some(h) if !build.loose && p.fits.unwrap_or(p.diameter_m) != h.diameter_m => {
                        let made = width(p.fits.unwrap_or(p.diameter_m));
                        errors.push(format!(
                            "{} is made for a different diameter than {}: {made} and {}",
                            p.id,
                            h.id,
                            width(h.diameter_m)
                        ));
                    }
                    _ => {}
                }
            }
        }
        errors.extend(build.air.problems());
        if !side && !flat.iter().any(|p| !p.recovery.is_empty()) {
            errors.push("add a recovery bay, or the rocket cannot land".into());
        }
        errors
    }

    pub fn assemble(&self, build: &Build) -> Result<Rocket, Vec<String>> {
        let errors = self.check(build);
        if !errors.is_empty() {
            return Err(errors);
        }
        self.join(build).map_err(|e| vec![e])
    }

    fn join(&self, build: &Build) -> Result<Rocket, String> {
        let part = |id: &str| self.part(id).ok_or_else(|| format!("unknown part: {id}"));
        let mut station = 0.0;
        let mut stages: Vec<Stage> = vec![];
        let mut recovery = None;
        let mut escape_tower = None;
        let mut capsule = false;
        let mut rollers = vec![];
        let mut outline = vec![(0.0, 0.0)];
        let mut shoulders = vec![];
        let (mut volume, mut fin_m3) = (Volume::default(), 0.0);
        let mut sections: Vec<Section> = vec![];
        let mut set_drag = vec![];
        let mut rough = vec![];
        for (si, bs) in build.stages.iter().enumerate() {
            let first = sections.len();
            let (mut dry, mut loads, mut fins, mut fronts) = (vec![], vec![], vec![], vec![]);
            let (mut feet, mut plates) = (vec![], vec![]);
            let front = station;
            let mut engine = Engine::none();
            for id in &bs.stack {
                let p = part(id)?;
                if let Some(e) = &p.engine {
                    engine = Engine { count: p.count, ..self.engine(e)?.clone() };
                }
            }
            let mut widest = 0.0;
            let mut held_in = vec![]; // material of each load
            // A weight set for the whole stage is shared out over its parts.
            let mut times = 1.0;
            if let Some(kg) = bs.set_stage.dry_kg {
                let mut sum = 0.0;
                for (on, id) in bs.stack.iter().enumerate() {
                    sum += bs.set_on(on).dry_kg.unwrap_or(self.weigh_part(part(id)?).0);
                }
                for s in &bs.surface {
                    sum += s.set.dry_kg.unwrap_or(self.weigh_part(part(&s.part)?).0);
                }
                times = kg / sum;
            }
            let weight = |set: Set, p: &Part| match (set.dry_kg, bs.set_stage.dry_kg) {
                (None, None) => None,
                (own, _) => Some(times * own.unwrap_or(self.weigh_part(p).0)),
            };
            for (on, id) in bs.stack.iter().enumerate() {
                let p = part(id)?;
                let (length, radius) = (p.length_m, p.diameter_m / 2.0);
                fronts.push(station);
                let set = bs.set_on(on);
                let (mass, height) = self.put_in(p, weight(set, p), &mut volume);
                let height = set.balance_m.unwrap_or(height);
                if let (Some(cd), None) = (set.cd, bs.set_stage.cd) {
                    set_drag.push((station, station + length, cd * PI * radius * radius));
                }
                if let Some(r) = set.rough_m.or(bs.set_stage.rough_m) {
                    rough.push((station, station + length, r));
                }
                let lump = Lump { mass, station: station + length - height, length, radius, hollow: true };
                sections.push(Section {
                    stage: si,
                    index: on,
                    surface: false,
                    name: p.display.clone(),
                    front: station,
                    length,
                    radius,
                    lump,
                    wall: self.wall(p, length),
                    tower: p.category == "escape",
                    fins: None,
                    legs: None,
                    rides: None,
                    shut: ["tank", "motor", "solid", "capsule", "booster"]
                        .iter()
                        .any(|w| p.category.contains(w)),
                    skin: self.skin(p, 2.0 * PI * radius * length, PI * radius * radius),
                });
                if p.category == "escape" {
                    escape_tower = Some(lump);
                } else {
                    dry.push(lump);
                }
                capsule |= p.category == "capsule" && si == 0;
                if let Some(t) = &p.thrusters {
                    // Nozzles look up, down, left and right: a quarter of them push one way round.
                    let force = t.thrust_n * f64::from(t.count) / 4.0;
                    let seconds = t.total_impulse_ns.map_or(f64::INFINITY, |i| i / force);
                    rollers.push(Roller { stage: si, torque_n_m: force * radius, seconds });
                }
                let base = station + length;
                for t in &p.tanks {
                    let depth = t.length_m * bs.fill;
                    let full = Lump {
                        mass: self.densities[&t.material] * t.volume_m3 * bs.fill,
                        station: base - t.base_m - depth / 2.0,
                        length: depth,
                        radius: t.radius_m,
                        hollow: false,
                    };
                    loads.push(Load { full, settles: true });
                    held_in.push(t.material.as_str());
                }
                if let Some(g) = &p.grain {
                    let full = Lump {
                        mass: engine.propellant_kg * f64::from(engine.count),
                        station: base - g.base_m - g.length_m / 2.0,
                        length: g.length_m,
                        radius: g.radius_m,
                        hollow: false,
                    };
                    loads.push(Load { full, settles: false });
                    held_in.push("solid_propellant");
                }
                if !p.recovery.is_empty() && recovery.is_none() {
                    recovery = Some((station, p.recovery.clone()));
                }
                for &(s, r1) in &p.outline_m {
                    let ((x0, r0), x1) = (outline[outline.len() - 1], station + s);
                    widest = f64::max(widest, r1);
                    if p.pointed && r1 > r0 {
                        outline
                            .extend(pointed_nose(x1 - x0, r1).into_iter().skip(1).map(|(x, r)| (x0 + x, r)));
                    } else {
                        outline.push((x1, r1));
                    }
                    if r1 != r0 {
                        let share = if p.pointed { 0.5 } else { (1.0 + r1 / (r0 + r1)) / 3.0 };
                        let change = r1 * r1 - r0 * r0;
                        shoulders.push(Shoulder { stage: si, station: x0 + (x1 - x0) * share, change });
                    }
                }
                station += length;
            }
            if engine.class() == Class::Liquid {
                // Fill no more than the engine preset is rated to burn.
                let held: f64 = loads.iter().map(|l| l.full.mass).sum();
                let share = (engine.propellant_kg / held).min(1.0);
                loads.iter_mut().for_each(|l| l.full.mass *= share);
            }
            for (l, material) in loads.iter().zip(held_in) {
                let m3 = l.full.mass / self.densities[material];
                volume.propellant_m3 += m3;
                volume.propellant_kg += l.full.mass;
                volume.add(material, m3, self.densities[material]);
            }
            for (index, s) in bs.surface.iter().enumerate() {
                let p = part(&s.part)?;
                fin_m3 += p.made_of.iter().map(|m| m.volume_m3).sum::<f64>();
                let (mass, _) = self.put_in(p, weight(s.set, p), &mut volume);
                let on = usize::try_from(s.on).map_err(|e| e.to_string())?;
                let host = part(&bs.stack[on])?;
                if let Some(shape) = p.legs {
                    let legs = Legs {
                        body_radius: host.diameter_m / 2.0,
                        bottom: fronts[on] + host.length_m - s.offset_y_m,
                        out: !shape.folds,
                        ..shape
                    };
                    let lump = legs.lump(mass, s.set.balance_m.unwrap_or(self.weigh_part(p).1));
                    sections.push(Section {
                        stage: si,
                        index,
                        surface: true,
                        name: p.display.clone(),
                        front: legs.bottom - p.length_m,
                        length: p.length_m,
                        radius: legs.body_radius,
                        lump,
                        wall: Wall::default(),
                        tower: false,
                        fins: None,
                        legs: Some((legs, first + on)),
                        rides: None,
                        shut: false,
                        skin: Skin::default(),
                    });
                    dry.push(lump);
                    feet.push(legs);
                    continue;
                }
                if let Some(shape) = p.brakes {
                    let hinge = fronts[on] + host.length_m - s.offset_y_m - p.length_m;
                    let b = Brakes { body_radius: host.diameter_m / 2.0, hinge, ..shape };
                    let mut lump = b.lump(mass);
                    if let Some(m) = s.set.balance_m {
                        lump.station = hinge + p.length_m - m;
                    }
                    sections.push(Section {
                        stage: si,
                        index,
                        surface: true,
                        name: p.display.clone(),
                        front: hinge,
                        length: p.length_m,
                        radius: b.body_radius,
                        lump,
                        wall: Wall::default(),
                        tower: false,
                        fins: None,
                        legs: None,
                        rides: Some(first + on),
                        shut: false,
                        skin: self.skin(p, 2.0 * f64::from(b.count) * b.wide_m * b.tall_m, 0.0),
                    });
                    dry.push(lump);
                    plates.push(b);
                    continue;
                }
                let mut f = p.fins.ok_or("only fins, legs and air brakes can be attached to a side")?;
                f.leading_edge = fronts[on] + host.length_m - s.offset_y_m - p.length_m;
                if f.body_radius == 0.0 {
                    f.body_radius = p.diameter_m / 2.0;
                }
                if build.loose && p.fits.unwrap_or(p.diameter_m) != host.diameter_m {
                    f.body_radius += (host.diameter_m - p.fits.unwrap_or(p.diameter_m)) / 2.0;
                }
                f.rough_m = s.set.rough_m.or(bs.set_stage.rough_m);
                f.shear_pa = plate_shear(&f, p);
                let own = s.set.cd.map(|cd| cd * PI * f.body_radius * f.body_radius);
                f.set_drag_m2 = if bs.set_stage.cd.is_some() { Some(0.0) } else { own };
                let mut lump = fin_lump(&f, mass);
                if let Some(m) = s.set.balance_m {
                    lump.station = f.leading_edge + p.length_m - m;
                }
                sections.push(Section {
                    stage: si,
                    index,
                    surface: true,
                    name: p.display.clone(),
                    front: f.leading_edge,
                    length: p.length_m,
                    radius: f.body_radius,
                    lump,
                    wall: self.wall(p, p.length_m),
                    tower: false,
                    fins: Some((f, first + on)),
                    legs: None,
                    rides: None,
                    shut: false,
                    skin: self.skin(p, f64::from(f.count) * (f.root + f.tip) * f.span, 0.0),
                });
                dry.push(lump);
                fins.push(f);
            }
            if let Some(m) = bs.set_stage.balance_m {
                let now = mass_properties(dry.iter().copied()).station;
                let by = station - m - now;
                dry.iter_mut().for_each(|l| l.station += by);
                sections[first..].iter_mut().filter(|c| !c.tower).for_each(|c| c.lump.station += by);
            }
            if let Some(cd) = bs.set_stage.cd {
                set_drag.push((front, station, cd * PI * widest * widest));
            }
            stages.push(Stage {
                engine,
                dry,
                loads,
                fins,
                legs: feet,
                brakes: plates,
                front,
                back: station,
                radius: widest,
            });
        }
        let (parachute_station, parachutes) = recovery.unwrap_or_default();
        let radius = stages.iter().map(|s| s.radius).fold(0.0, f64::max);
        let outline = tidy(outline);
        volume.total_kg = volume.materials.values().map(|a| a.kg).sum();
        volume.dry_kg = volume.total_kg - volume.propellant_kg;
        volume.hardware_m3 = volume.materials.values().map(|a| a.m3).sum::<f64>() - volume.propellant_m3;
        volume.outside_m3 = body_volume(&outline);
        volume.empty_m3 = volume.outside_m3 - volume.propellant_m3 - (volume.hardware_m3 - fin_m3);
        let mut rocket = Rocket {
            length: station,
            radius,
            area: PI * radius * radius,
            shoulders,
            outline,
            volume: Some(volume),
            lift: 1.0,
            engine_lean: [0.0; 2],
            rollers,
            escape_tower,
            capsule,
            drag: vec![],
            shape_drag: vec![],
            set_drag,
            drag_given: (!build.air.drag.is_empty()).then(|| [build.air.drag.clone(), build.air.drag_on.clone()]),
            drag_share: 1.0,
            rough,
            set_lift: [
                build.air.lift.iter().map(|r| (r.0, r.1)).collect(),
                build.air.lift.iter().map(|r| (r.0, r.2)).collect(),
            ],
            stages,
            parachutes,
            parachute_station,
            sections,
            sides: vec![],
        };
        let n = rocket.stages.len();
        let runs = (1..=n).map(|end| 0..end).chain((1..n).map(|i| i..i + 1));
        rocket.shape_drag = runs.map(|run| (run.clone(), crate::drag::table(&rocket, run))).collect();
        if !build.air.drag.is_empty() {
            // The first entry for the complete rocket wins.
            rocket.shape_drag.insert(0, (0..n, build.air.drag.clone()));
        }
        for s in &build.sides {
            self.stand_beside(&mut rocket, s, build.loose)?;
        }
        Ok(rocket)
    }

    fn stand_beside(&self, rocket: &mut Rocket, s: &SideBuild, loose: bool) -> Result<(), String> {
        let alone = Build { stages: vec![s.stage.clone()], loose, sides: vec![], air: AirTables::default() };
        let own = self.join(&alone)?;
        let low = &rocket.stages[rocket.stages.len() - 1];
        let front = rocket.length - s.up_m - own.length;
        if rocket.length - s.up_m <= low.front || front < 0.0 {
            return Err("side boosters must stand beside the lowest stage and end below the nose".into());
        }
        // They touch where the rocket beside them is widest.
        let base = rocket.length - s.up_m;
        let beside = rocket.outline.iter().filter(|p| p.0 >= front && p.0 <= base).map(|p| p.1);
        let widest = beside.chain([rocket.radius_at(front), rocket.radius_at(base)]).fold(0.0, f64::max);
        let off = widest + own.radius + s.gap_m;
        if off * libm::sin(PI / f64::from(s.count)) < own.radius * (1.0 - 1e-9) {
            return Err(format!("there is no room for {} side boosters this wide", s.count));
        }
        if let (Some(all), Some(one)) = (&mut rocket.volume, &own.volume) {
            all.add_all(one, f64::from(s.count));
        }
        let turn = s.turn_deg.to_radians();
        rocket.sides.push(Side {
            rocket: Box::new(own),
            count: s.count,
            front,
            off,
            turn,
            attached: true,
            keeps: 0.0,
        });
        Ok(())
    }

    /// Load a reference rocket from its file.
    pub fn vehicle(&self, text: &str) -> Result<Rocket, String> {
        let v: Vehicle = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let radius = v.diameter_m / 2.0;
        let mut dry: Vec<Lump> = v
            .components
            .iter()
            .map(|c| Lump {
                mass: c.mass_kg,
                station: c.station_front_m + c.cg_from_front_m,
                length: c.length_m,
                radius,
                hollow: true,
            })
            .collect();
        let fins = Fins { body_radius: radius, ..v.fins.shape };
        if v.fins.mass_kg > 0.0 {
            dry.push(fin_lump(&fins, v.fins.mass_kg));
        }
        if let Some(c) = &v.motor_case {
            let (mass, station, length) = (c.mass_kg, c.cg_from_nose_m, c.length_m);
            dry.push(Lump { mass, station, length, radius: c.radius_m, hollow: true });
        }
        let loads = v
            .propellant_loads
            .iter()
            .map(|l| Load {
                full: Lump {
                    mass: l.mass_kg,
                    station: l.cg_full_from_nose_m,
                    length: l.length_full_m,
                    radius: l.radius_m,
                    hollow: false,
                },
                settles: l.drains == "from_top",
            })
            .collect();
        let nose = v.components.first().ok_or("vehicle has no components")?.length_m;
        let nose_lift = Shoulder { stage: 0, station: nose / 2.0, change: radius * radius };
        let mut shoulders = vec![nose_lift];
        let mut outline = pointed_nose(nose, radius);
        for c in &v.components {
            if let Some(end) = c.aft_radius_m {
                let station = c.station_front_m + c.length_m / 3.0 * (1.0 + end / (radius + end));
                shoulders.push(Shoulder { stage: 0, station, change: end * end - radius * radius });
                outline.push((c.station_front_m, radius));
                outline.push((c.station_front_m + c.length_m, end));
            }
        }
        outline.push((v.length_m, outline[outline.len() - 1].1));
        let bay = v.components.iter().find(|c| c.kind == "recovery");
        Ok(Rocket {
            length: v.length_m,
            radius,
            area: v.reference_area_m2,
            shoulders,
            outline: tidy(outline),
            volume: None,
            lift: 1.0,
            engine_lean: [0.0; 2],
            rollers: vec![],
            escape_tower: None,
            capsule: false,
            drag: self.drag(&v.aero_table)?,
            shape_drag: vec![],
            set_drag: vec![],
            drag_given: None,
            drag_share: 1.0,
            rough: vec![],
            set_lift: [vec![], vec![]],
            stages: vec![Stage {
                engine: self.engine(&v.engine)?.clone(),
                dry,
                loads,
                fins: vec![fins],
                legs: vec![],
                brakes: vec![],
                front: 0.0,
                back: v.length_m,
                radius,
            }],
            parachutes: v.recovery,
            parachute_station: bay.map_or(nose, |c| c.station_front_m),
            sections: vec![],
            sides: vec![],
        })
    }
}

/// Exact, for people: 304.8 mm or 1.78 m.
fn width(m: f64) -> String {
    if m < 1.0 { format!("{} mm", (m * 1e6).round() / 1e3) } else { format!("{} m", (m * 1e6).round() / 1e6) }
}

fn one() -> u32 {
    1
}

fn full() -> f64 {
    1.0
}

/// Outline points must move strictly tailwards. A step becomes a very short cone.
fn tidy(points: Vec<(f64, f64)>) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = vec![];
    for (x, r) in points {
        match out.last() {
            Some(&(x0, r0)) if x <= x0 => {
                if r != r0 {
                    out.push((x0 + 1e-6, r));
                }
            }
            _ => out.push((x, r)),
        }
    }
    out
}

/// Width of a rounded nose grows roughly with the square root of the distance from its tip.
fn pointed_nose(length: f64, radius: f64) -> Vec<(f64, f64)> {
    (0..=16).map(|i| f64::from(i) / 16.0).map(|s| (s * length, radius * sqrt(s))).collect()
}

fn fin_lump(f: &Fins, mass: f64) -> Lump {
    Lump {
        mass,
        station: f.leading_edge + 0.6 * f.root,
        length: f.root,
        radius: f.body_radius + if f.tube { 0.5 } else { 0.42 } * f.span,
        hollow: true,
    }
}

impl Fins {
    /// Length of the line through mid-chord, root to tip.
    pub fn mid_line(&self) -> f64 {
        let run = self.sweep + self.tip / 2.0 - self.root / 2.0;
        sqrt(self.span * self.span + run * run)
    }
}

// ---- file formats ----

#[derive(Clone, Debug, Deserialize)]
struct Thrusters {
    count: u32,
    #[serde(rename = "thrust_N")]
    thrust_n: f64,
    total_impulse_ns: Option<f64>,
}

#[derive(Clone, Debug, Deserialize)]
struct Part {
    id: String,
    display: String,
    category: String,
    made_of: Vec<Piece>,
    length_m: f64,
    diameter_m: f64,
    attach_nodes: Vec<Node>,
    /// (distance from the front face, body radius)
    #[serde(default)]
    outline_m: Vec<(f64, f64)>,
    /// A smooth nose rather than a cone.
    #[serde(default)]
    pointed: bool,
    #[serde(default)]
    thrusters: Option<Thrusters>,
    #[serde(default)]
    tanks: Vec<Tank>,
    grain: Option<Grain>,
    engine: Option<String>,
    #[serde(default = "one")]
    count: u32,
    fins: Option<Fins>,
    legs: Option<Legs>,
    brakes: Option<Brakes>,
    /// Body diameter these fins are made for, if not their own.
    fits: Option<f64>,
    #[serde(default)]
    separates: bool,
    /// Free height inside, below and above its contents. Negative: they stick out. Missing: hollow.
    clear_m: Option<[f64; 2]>,
    #[serde(default)]
    recovery: Vec<Parachute>,
}

impl Part {
    /// How much of a body's length it is fixed to. Folded legs may reach further up.
    fn foot(&self) -> f64 {
        self.legs.map_or(self.length_m, |l| l.brace_m)
    }
}

/// One entry of a part's bill of materials.
#[derive(Clone, Debug, Deserialize)]
struct Piece {
    what: String,
    material: String,
    volume_m3: f64,
    at_m: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Tank {
    holds: String,
    material: String,
    volume_m3: f64,
    base_m: f64,
    length_m: f64,
    radius_m: f64,
}

/// Where a solid motor's propellant sits. How much there is comes from the engine preset.
#[derive(Clone, Debug, Deserialize)]
struct Grain {
    base_m: f64,
    length_m: f64,
    radius_m: f64,
}

#[derive(Deserialize)]
struct DensityFile {
    density_kg_m3: BTreeMap<String, f64>,
}

impl Part {
    fn node(&self, id: &str) -> Option<&Node> {
        self.attach_nodes.iter().find(|n| n.id == id)
    }
}

#[derive(Clone, Debug, Deserialize)]
struct Node {
    id: String,
    size_m: f64,
}

#[derive(Deserialize)]
struct PartFile {
    parts: Vec<Part>,
}

#[derive(Clone, Debug, Deserialize)]
struct DragTable {
    id: String,
    cd_vs_mach: Vec<(f64, f64)>,
}

#[derive(Deserialize)]
struct DragFile {
    tables: Vec<DragTable>,
}

#[derive(Deserialize)]
struct Vehicle {
    length_m: f64,
    diameter_m: f64,
    reference_area_m2: f64,
    engine: String,
    aero_table: String,
    components: Vec<Component>,
    fins: VehicleFins,
    propellant_loads: Vec<VehicleLoad>,
    recovery: Vec<Parachute>,
    motor_case: Option<MotorCase>,
}

#[derive(Deserialize)]
struct Component {
    kind: String,
    station_front_m: f64,
    length_m: f64,
    mass_kg: f64,
    cg_from_front_m: f64,
    aft_radius_m: Option<f64>,
}

#[derive(Deserialize)]
struct VehicleFins {
    #[serde(flatten)]
    shape: Fins,
    mass_kg: f64,
}

#[derive(Deserialize)]
struct VehicleLoad {
    mass_kg: f64,
    cg_full_from_nose_m: f64,
    length_full_m: f64,
    radius_m: f64,
    drains: String,
}

#[derive(Deserialize)]
struct MotorCase {
    mass_kg: f64,
    cg_from_nose_m: f64,
    length_m: f64,
    radius_m: f64,
}
