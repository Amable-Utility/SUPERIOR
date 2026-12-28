//! Engine presets: thrust and propellant use. Performance only.

use crate::math::interp;
use serde::Deserialize;

/// A Hall thruster cannot run in denser air than this.
const ELECTRIC_MAX_PRESSURE_PA: f64 = 0.01;

#[derive(Clone, Debug)]
pub struct Engine {
    pub id: String,
    pub propellant_kg: f64,
    /// Share of the propellant left behind at burnout.
    pub residual: f64,
    pub throttle: [f64; 2],
    pub restarts: u32,
    /// How far the nozzle can swivel to steer. 0 if it is fixed.
    pub gimbal_deg: f64,
    /// Identical engines side by side. Thrust and flow below are for one of them.
    pub count: u32,
    /// Published size of a motor's case.
    pub case: Option<Case>,
    pub kind: Kind,
}

#[derive(Clone, Copy, Debug)]
pub struct Case {
    pub diameter_m: f64,
    pub length_m: f64,
    /// Without propellant.
    pub hardware_kg: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    Solid,
    Liquid,
    Hybrid,
    Electric,
    None,
}

#[derive(Clone, Debug)]
pub enum Kind {
    /// A capsule that rides without an engine of its own.
    None,
    /// Thrust history, with the impulse delivered by each point.
    Solid {
        curve: Vec<(f64, f64)>,
        impulse: Vec<f64>,
    },
    /// Liquid or hybrid. `gross` is thrust before the outside pressure pushes back.
    Fluid {
        gross_n: f64,
        exit_area_m2: f64,
        flow_kg_s: f64,
        hybrid: bool,
    },
    Electric {
        thrust_n: f64,
        flow_kg_s: f64,
    },
}

impl Engine {
    pub fn none() -> Self {
        Self {
            id: "none".into(),
            propellant_kg: 0.0,
            residual: 0.0,
            throttle: [1.0, 1.0],
            restarts: 0,
            gimbal_deg: 0.0,
            count: 1,
            case: None,
            kind: Kind::None,
        }
    }

    pub fn class(&self) -> Class {
        match self.kind {
            Kind::None => Class::None,
            Kind::Solid { .. } => Class::Solid,
            Kind::Fluid { hybrid: true, .. } => Class::Hybrid,
            Kind::Fluid { .. } => Class::Liquid,
            Kind::Electric { .. } => Class::Electric,
        }
    }

    /// The same engine made larger or smaller: thrust and flow grow with the area of its nozzle. A liquid engine
    /// burns until its tanks are empty. The others carry their propellant, which grows with their volume, so a
    /// larger one also burns longer.
    pub fn scaled(&self, id: &str, area: f64) -> Self {
        let long = area.sqrt();
        let liquid = self.class() == Class::Liquid;
        let propellant_kg = if liquid { f64::INFINITY } else { self.propellant_kg * area * long };
        let mut out = Self { id: id.into(), propellant_kg, case: None, ..self.clone() };
        match &mut out.kind {
            Kind::Fluid { gross_n, exit_area_m2, flow_kg_s, .. } => {
                *gross_n *= area;
                *exit_area_m2 *= area;
                *flow_kg_s *= area;
            }
            Kind::Solid { curve, impulse } => {
                curve.iter_mut().for_each(|p| *p = (p.0 * long, p.1 * area));
                impulse.iter_mut().for_each(|i| *i *= area * long);
            }
            Kind::Electric { thrust_n, flow_kg_s } => {
                *thrust_n *= area;
                *flow_kg_s *= area;
            }
            Kind::None => {}
        }
        out
    }

    /// A solid motor with the thrust curve measured on a test stand.
    pub fn measured(&self, id: &str, propellant_kg: f64, curve: &[(f64, f64)]) -> Self {
        let mut curve = curve.to_vec();
        if curve[0].0 > 0.0 {
            curve.insert(0, (0.0, 0.0));
        }
        let impulse = add_up(&curve);
        Self {
            id: id.into(),
            propellant_kg,
            residual: 0.0,
            gimbal_deg: 0.0,
            case: None,
            kind: Kind::Solid { curve, impulse },
            ..self.clone()
        }
    }

    /// Thrust of one engine of the cluster.
    pub fn thrust(&self, burn_time_s: f64, throttle: f64, ambient_pa: f64) -> f64 {
        match &self.kind {
            Kind::None => 0.0,
            Kind::Solid { curve, .. } if burn_time_s < self.burn_time() => interp(curve, burn_time_s),
            Kind::Solid { .. } => 0.0,
            Kind::Fluid { gross_n, exit_area_m2, .. } => {
                (gross_n * throttle - ambient_pa * exit_area_m2).max(0.0)
            }
            Kind::Electric { thrust_n, .. } if ambient_pa < ELECTRIC_MAX_PRESSURE_PA => thrust_n * throttle,
            Kind::Electric { .. } => 0.0,
        }
    }

    /// Fixed burn time of a solid motor; endless for the others.
    pub fn burn_time(&self) -> f64 {
        match &self.kind {
            Kind::Solid { curve, .. } => curve[curve.len() - 1].0,
            _ => f64::INFINITY,
        }
    }

    /// Propellant flow of one engine that draws from a tank.
    pub fn flow(&self, throttle: f64) -> f64 {
        match self.kind {
            Kind::None | Kind::Solid { .. } => 0.0,
            Kind::Fluid { flow_kg_s, .. } | Kind::Electric { flow_kg_s, .. } => flow_kg_s * throttle,
        }
    }

    /// Share of a solid motor burnt after this long. Propellant falls as impulse is delivered.
    pub fn burnt_share(&self, burn_time_s: f64) -> f64 {
        let Kind::Solid { curve, impulse } = &self.kind else { return 0.0 };
        let total = impulse[impulse.len() - 1];
        let i = curve.partition_point(|p| p.0 <= burn_time_s);
        if i == 0 {
            return 0.0;
        }
        if i == curve.len() {
            return 1.0;
        }
        let part = (burn_time_s - curve[i - 1].0) * (curve[i - 1].1 + interp(curve, burn_time_s)) / 2.0;
        (impulse[i - 1] + part) / total
    }

    /// Effective exhaust speed in vacuum, for delta-v.
    pub fn exhaust_speed(&self) -> f64 {
        match &self.kind {
            Kind::None => 0.0,
            Kind::Solid { impulse, .. } => impulse[impulse.len() - 1] / self.propellant_kg,
            Kind::Fluid { gross_n, flow_kg_s, .. } => gross_n / flow_kg_s,
            Kind::Electric { thrust_n, flow_kg_s } => thrust_n / flow_kg_s,
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct EngineFile {
    pub engines: Vec<Record>,
}

#[derive(Deserialize)]
pub(crate) struct Record {
    id: String,
    #[serde(rename = "type")]
    class: Class,
    /// Missing means the tanks decide.
    propellant_mass_kg: Option<f64>,
    loaded_mass_kg: Option<f64>,
    diameter_m: Option<f64>,
    length_m: Option<f64>,
    #[serde(default)]
    gimbal_deg: f64,
    #[serde(default)]
    residual_fraction: f64,
    throttle: [f64; 2],
    restarts: u32,
    #[serde(rename = "thrust_curve_s_N", default)]
    curve: Vec<(f64, f64)>,
    #[serde(default)]
    mass_flow_kg_s: f64,
    #[serde(default)]
    exhaust_velocity_m_s: f64,
    #[serde(default)]
    exit_pressure_pa: f64,
    #[serde(default)]
    exit_area_m2: f64,
    #[serde(default)]
    efficiency: f64,
    #[serde(rename = "thrust_vacuum_N", default)]
    thrust_vacuum_n: f64,
}

/// Push delivered up to each point of a thrust curve, N s.
fn add_up(curve: &[(f64, f64)]) -> Vec<f64> {
    let mut sum = 0.0;
    let mut out = vec![0.0];
    for w in curve.windows(2) {
        sum += (w[1].0 - w[0].0) * (w[0].1 + w[1].1) / 2.0;
        out.push(sum);
    }
    out
}

impl TryFrom<Record> for Engine {
    type Error = String;

    fn try_from(r: Record) -> Result<Self, String> {
        let case = match (r.diameter_m, r.length_m, r.loaded_mass_kg, r.propellant_mass_kg) {
            (Some(diameter_m), Some(length_m), Some(full), Some(fuel)) => {
                Some(Case { diameter_m, length_m, hardware_kg: full - fuel })
            }
            _ => None,
        };
        let kind = match r.class {
            Class::Solid => {
                if r.curve.len() < 2 || !r.curve.windows(2).all(|w| w[0].0 < w[1].0) {
                    return Err(format!("engine {} has a bad thrust curve", r.id));
                }
                let impulse = add_up(&r.curve);
                Kind::Solid { curve: r.curve, impulse }
            }
            Class::Liquid | Class::Hybrid => Kind::Fluid {
                gross_n: r.efficiency
                    * (r.mass_flow_kg_s * r.exhaust_velocity_m_s + r.exit_pressure_pa * r.exit_area_m2),
                exit_area_m2: r.exit_area_m2,
                flow_kg_s: r.mass_flow_kg_s,
                hybrid: r.class == Class::Hybrid,
            },
            Class::None => Kind::None,
            Class::Electric => Kind::Electric { thrust_n: r.thrust_vacuum_n, flow_kg_s: r.mass_flow_kg_s },
        };
        Ok(Self {
            id: r.id,
            propellant_kg: r.propellant_mass_kg.unwrap_or(f64::INFINITY),
            residual: r.residual_fraction,
            throttle: r.throttle,
            restarts: r.restarts,
            gimbal_deg: r.gimbal_deg,
            count: 1,
            case,
            kind,
        })
    }
}
