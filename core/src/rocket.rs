//! Turn a player's build, or a reference vehicle file, into something that can fly.
//! Stations run from the nose tip towards the tail, as in the asset files.

use crate::math::interp;
use crate::propulsion::{Class, Engine, EngineFile};
use core::f64::consts::PI;
use libm::{log, sqrt};
use serde::{Deserialize, Serialize};
use std::ops::Range;

const PARTS_JSON: &str = include_str!("../../assets/parts/catalogue.json");
const ENGINES_JSON: &str = include_str!("../../assets/propulsion/engines.json");
const DRAG_JSON: &str = include_str!("../../assets/aero/drag.json");
/// Player builds borrow this table until drag is worked out from their parts.
const BUILD_DRAG: &str = "hyak1";
const G0: f64 = 9.80665;

/// Everything a build can refer to.
#[derive(Clone, Debug)]
pub struct Catalog {
    parts: Vec<Part>,
    engines: Vec<Engine>,
    drag: Vec<DragTable>,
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
    fn at(&self, share_left: f64) -> Lump {
        let mut l = self.full;
        l.mass *= share_left;
        if self.settles {
            l.station += l.length * (1.0 - share_left) / 2.0;
            l.length *= share_left;
        }
        l
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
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
}

#[derive(Clone, Copy, Debug)]
pub struct BoatTail {
    pub station: f64,
    pub length: f64,
    pub end_radius: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Parachute {
    #[serde(rename = "diameter_m")]
    pub diameter: f64,
    pub cd: f64,
    pub deploy: Deploy,
    /// The same canopy opening further, not a second one.
    #[serde(rename = "replaces_previous", default)]
    pub replaces: bool,
}

impl Parachute {
    pub fn drag_area(&self) -> f64 {
        self.cd * PI * self.diameter * self.diameter / 4.0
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
    pub front: f64,
    pub back: f64,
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
    pub nose: f64,
    pub boat_tail: Option<BoatTail>,
    pub drag: Vec<(f64, f64)>,
    pub stages: Vec<Stage>,
    pub parachutes: Vec<Parachute>,
    /// Where the parachute lines are attached.
    pub parachute_station: f64,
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
    /// Mass properties of a run of stages. `left` is the propellant remaining in every stage, kg.
    pub fn mass(&self, stages: Range<usize>, left: &[f64]) -> MassProperties {
        let lumps = stages.flat_map(|i| {
            let s = &self.stages[i];
            let full = s.propellant();
            let share = if full > 0.0 { left[i] / full } else { 0.0 };
            s.dry.iter().copied().chain(s.loads.iter().map(move |l| l.at(share)))
        });
        mass_properties(lumps)
    }

    pub fn full_tanks(&self) -> Vec<f64> {
        self.stages.iter().map(Stage::propellant).collect()
    }

    /// What the builder screen shows, stage by stage in firing order.
    pub fn report(&self) -> Report {
        let air = [101_325.0, 0.0];
        let full = self.full_tanks();
        let mut delta_v = 0.0;
        let mut stages = vec![];
        for i in (0..self.stages.len()).rev() {
            let s = &self.stages[i];
            let loaded = self.mass(0..i + 1, &full);
            let mut after = full.clone();
            after[i] *= s.engine.residual;
            let empty = self.mass(0..i + 1, &after);
            let (_, cp) = crate::aero::centre_of_pressure(self, 0..i + 1, 0.0);
            delta_v += s.engine.exhaust_speed() * log(loaded.mass / empty.mass);
            // Shortly after ignition; the first stage pushes against sea-level air.
            let thrust = s.engine.thrust(0.34, 1.0, air[usize::from(!stages.is_empty())]);
            stages.push(StageReport {
                stage: i,
                ignition_mass_kg: loaded.mass,
                burnout_mass_kg: empty.mass,
                twr: thrust / (loaded.mass * G0),
                cg_from_nose_m: loaded.station,
                cp_from_nose_m: cp,
                static_margin_cal: (cp - loaded.station) / (2.0 * self.radius),
                static_margin_cal_burnout: (cp - empty.station) / (2.0 * self.radius),
                inertia_transverse_kg_m2: loaded.transverse,
            });
        }
        Report { length_m: self.length, ideal_delta_v_m_s: delta_v, firing_order: stages }
    }

    pub fn drag_coefficient(&self, mach: f64) -> f64 {
        interp(&self.drag, mach)
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub length_m: f64,
    pub ideal_delta_v_m_s: f64,
    pub firing_order: Vec<StageReport>,
}

#[derive(Clone, Debug, Serialize)]
pub struct StageReport {
    pub stage: usize,
    pub ignition_mass_kg: f64,
    pub burnout_mass_kg: f64,
    pub twr: f64,
    pub cg_from_nose_m: f64,
    pub cp_from_nose_m: f64,
    pub static_margin_cal: f64,
    pub static_margin_cal_burnout: f64,
    pub inertia_transverse_kg_m2: f64,
}

// ---- builds: assets/builds/*.json ----

#[derive(Clone, Debug, Deserialize)]
pub struct Build {
    pub stages: Vec<BuildStage>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct BuildStage {
    /// Part ids, nose to tail.
    pub stack: Vec<String>,
    #[serde(default)]
    pub surface: Vec<SurfacePart>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SurfacePart {
    pub part: String,
    /// Index into `stack`.
    pub on: i64,
    pub offset_y_m: f64,
}

impl Build {
    pub fn from_json(text: &str) -> Result<Self, String> {
        serde_json::from_str(text).map_err(|e| e.to_string())
    }
}

impl Catalog {
    pub fn bundled() -> Self {
        Self::from_json(PARTS_JSON, ENGINES_JSON, DRAG_JSON).expect("bundled catalogue is valid")
    }

    pub fn from_json(parts: &str, engines: &str, drag: &str) -> Result<Self, String> {
        let err = |e: serde_json::Error| e.to_string();
        let parts: PartFile = serde_json::from_str(parts).map_err(err)?;
        let engines: EngineFile = serde_json::from_str(engines).map_err(err)?;
        let drag: DragFile = serde_json::from_str(drag).map_err(err)?;
        Ok(Self {
            parts: parts.parts,
            engines: engines.engines.into_iter().map(Engine::try_from).collect::<Result<_, _>>()?,
            drag: drag.tables,
        })
    }

    fn part(&self, id: &str) -> Option<&Part> {
        self.parts.iter().find(|p| p.id == id)
    }

    pub fn engine(&self, id: &str) -> Result<&Engine, String> {
        self.engines.iter().find(|e| e.id == id).ok_or_else(|| format!("unknown engine: {id}"))
    }

    fn drag(&self, id: &str) -> Result<Vec<(f64, f64)>, String> {
        let t = self.drag.iter().find(|t| t.id == id);
        t.map(|t| t.cd_vs_mach.clone()).ok_or_else(|| format!("unknown drag table: {id}"))
    }

    /// Problems in plain words. Empty means the rocket can fly.
    pub fn check(&self, build: &Build) -> Vec<String> {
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
            let bottom = upper.node("bottom");
            match (bottom, lower.node("top")) {
                (_, None) => errors.push(format!("nothing can sit on top of {}", lower.id)),
                (Some(a), Some(b)) if a.size_m != b.size_m => {
                    errors.push(format!("{} and {} have different diameters", upper.id, lower.id));
                }
                (None, Some(_)) if !(upper.category == "engine" && lower.separates) => {
                    errors
                        .push(format!("{} has no bottom node; put an interstage under an engine", upper.id));
                }
                _ => {}
            }
        }
        if flat.first().is_none_or(|p| p.category != "nose") {
            errors.push("the first part must be a nose".into());
        }
        for (i, stage) in build.stages.iter().enumerate() {
            let parts: Vec<&Part> = stage.stack.iter().map(part).collect();
            let engines: Vec<&&Part> = parts.iter().filter(|p| p.category == "engine").collect();
            let class = match engines[..] {
                [e] => e.engine.as_ref().and_then(|id| self.engine(id).ok()).map(Engine::class),
                _ => None,
            };
            match class {
                None => errors.push(format!("stage {} needs exactly one engine", i + 1)),
                Some(Class::Liquid) => {
                    for kind in ["fuel", "oxidizer"] {
                        if !parts.iter().any(|p| p.holds.as_deref() == Some(kind)) {
                            errors.push(format!("stage {} needs a {kind} tank", i + 1));
                        }
                    }
                }
                Some(Class::Electric) if i + 1 == build.stages.len() => {
                    errors.push("an electric engine cannot lift off".into());
                }
                _ => {}
            }
            for s in &stage.surface {
                let host = usize::try_from(s.on).ok().and_then(|k| parts.get(k));
                let p = part(&s.part);
                match host {
                    None => errors.push(format!("{} is attached to a part that does not exist", p.id)),
                    Some(h) if s.offset_y_m < 0.0 || s.offset_y_m + p.length_m > h.length_m + 1e-9 => {
                        errors.push(format!("{} hangs off {}", p.id, h.id));
                    }
                    Some(_) if p.fins.is_none() => {
                        errors.push(format!("{} cannot be attached to a side", p.id));
                    }
                    _ => {}
                }
            }
        }
        if !flat.iter().any(|p| !p.recovery.is_empty()) {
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
        let mut stages = vec![];
        let mut recovery = None;
        for bs in &build.stages {
            let (mut dry, mut loads, mut fins, mut fronts) = (vec![], vec![], vec![], vec![]);
            let front = station;
            let mut engine = None;
            for id in &bs.stack {
                let p = part(id)?;
                if let Some(e) = &p.engine {
                    engine = Some(self.engine(e)?.clone());
                }
            }
            let engine = engine.ok_or("a stage has no engine")?;
            for id in &bs.stack {
                let p = part(id)?;
                let middle = station + p.length_m / 2.0;
                let (length, radius) = (p.length_m, p.diameter_m / 2.0);
                fronts.push(station);
                dry.push(Lump { mass: p.dry_mass_kg, station: middle, length, radius, hollow: true });
                if let Some(mass) = p.propellant_capacity_kg {
                    let full =
                        Lump { mass, station: middle, length: length * 0.92, radius: 0.146, hollow: false };
                    loads.push(Load { full, settles: true });
                }
                if p.category == "engine" && matches!(engine.class(), Class::Solid | Class::Hybrid) {
                    let mass = engine.propellant_kg;
                    let full =
                        Lump { mass, station: middle, length: length * 0.85, radius: 0.05, hollow: false };
                    loads.push(Load { full, settles: false });
                }
                if !p.recovery.is_empty() && recovery.is_none() {
                    recovery = Some((station, p.recovery.clone()));
                }
                station += length;
            }
            if engine.class() == Class::Liquid {
                // Fill no more than the engine preset is rated to burn.
                let held: f64 = loads.iter().map(|l| l.full.mass).sum();
                let share = (engine.propellant_kg / held).min(1.0);
                loads.iter_mut().for_each(|l| l.full.mass *= share);
            }
            for s in &bs.surface {
                let p = part(&s.part)?;
                let on = usize::try_from(s.on).map_err(|e| e.to_string())?;
                let host = part(&bs.stack[on])?;
                let mut f = p.fins.ok_or("only fins can be attached to a side")?;
                f.leading_edge = fronts[on] + host.length_m - s.offset_y_m - p.length_m;
                dry.push(fin_lump(&f, p.dry_mass_kg, p.diameter_m / 2.0));
                fins.push(f);
            }
            stages.push(Stage { engine, dry, loads, fins, front, back: station });
        }
        let (parachute_station, parachutes) = recovery.ok_or("no recovery bay")?;
        let nose = part(&build.stages[0].stack[0])?;
        let radius = nose.diameter_m / 2.0;
        Ok(Rocket {
            length: station,
            radius,
            area: PI * radius * radius,
            nose: nose.length_m,
            boat_tail: None,
            drag: self.drag(BUILD_DRAG)?,
            stages,
            parachutes,
            parachute_station,
        })
    }

    /// Load a reference rocket from `assets/vehicles`.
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
        if v.fins.mass_kg > 0.0 {
            dry.push(fin_lump(&v.fins.shape, v.fins.mass_kg, radius));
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
        let boat_tail = v.components.iter().find_map(|c| {
            c.aft_radius_m.map(|end_radius| BoatTail {
                station: c.station_front_m,
                length: c.length_m,
                end_radius,
            })
        });
        let bay = v.components.iter().find(|c| c.kind == "recovery");
        Ok(Rocket {
            length: v.length_m,
            radius,
            area: v.reference_area_m2,
            nose,
            boat_tail,
            drag: self.drag(&v.aero_table)?,
            stages: vec![Stage {
                engine: self.engine(&v.engine)?.clone(),
                dry,
                loads,
                fins: vec![v.fins.shape],
                front: 0.0,
                back: v.length_m,
            }],
            parachutes: v.recovery,
            parachute_station: bay.map_or(nose, |c| c.station_front_m),
        })
    }
}

fn fin_lump(f: &Fins, mass: f64, body_radius: f64) -> Lump {
    Lump {
        mass,
        station: f.leading_edge + 0.6 * f.root,
        length: f.root,
        radius: body_radius + 0.42 * f.span,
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
struct Part {
    id: String,
    category: String,
    dry_mass_kg: f64,
    length_m: f64,
    diameter_m: f64,
    attach_nodes: Vec<Node>,
    propellant_capacity_kg: Option<f64>,
    holds: Option<String>,
    engine: Option<String>,
    fins: Option<Fins>,
    #[serde(default)]
    separates: bool,
    #[serde(default)]
    recovery: Vec<Parachute>,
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
