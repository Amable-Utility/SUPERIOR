//! Parts a player makes: a sketch goes in, a part like those of the catalogue comes out, with every weight and
//! property worked out from its shape and material.
//!
//! Virtual parts for a game. Engines are the presets made larger or smaller, or a solid motor whose measured
//! thrust curve the player opened from a file.

use crate::brakes::Brakes;
use crate::drag;
use crate::legs::Legs;
use crate::propulsion::Class;
use crate::rocket::{Edge, Fins};
use core::f64::consts::PI;
use libm::{pow, sqrt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const G0: f64 = 9.80665;
const AIR: f64 = 1.225;
/// Speed the air properties are shown for, m/s.
const SHOWN_SPEED: f64 = 100.0;
/// A full tank keeps this share free for gas. Estimated.
const FILLED: f64 = 0.97;
/// Parachute cloth and lines per area of canopy, m. Same as the catalogue's recovery bay.
const CLOTH_M: f64 = 0.00023;
const LINES_M: f64 = 0.00011;
/// Packed cloth takes this much more room than its fibres. Estimated.
const PACKED: f64 = 2.5;
/// Points added between two that the player set, on a smooth shape.
const SMOOTH: usize = 8;

/// Handbook stiffness (Young's modulus), Pa. These are the materials a wall can be made of.
pub const STIFFNESS: [(&str, f64); 20] = [
    ("aluminum_6061_t6", 68.9e9),
    ("aluminum_2014", 73.1e9),
    ("aluminum_2219", 73.1e9),
    ("aluminum_5052", 70.3e9),
    ("aluminum_7075", 71.7e9),
    ("aluminum_lithium", 78.0e9),
    ("magnesium", 45.0e9),
    ("titanium", 113.8e9),
    ("stainless_304", 193.0e9),
    ("carbon_steel", 200.0e9),
    ("nickel_alloy", 200.0e9),
    ("copper", 117.0e9),
    ("carbon_sandwich", 45.0e9),
    ("fiberglass_panel", 22.0e9),
    ("carbon_fibre", 60.0e9),
    // Along the grain: Wood Handbook (US Forest Products Laboratory, 2010), tables 5-3a and 5-5a.
    ("balsa", 3.4e9),
    ("basswood", 10.1e9),
    ("birch", 13.9e9),
    // Estimated: typical values.
    ("cardboard", 4.0e9),
    ("abs_plastic", 2.3e9),
];

/// Stiffness against shear as a share of `STIFFNESS`. The same all round: 1 / (2 (1 + Poisson's ratio)).
pub fn shear_share(material: &str) -> f64 {
    match material {
        // Wood gives easily across its fibres: Wood Handbook 2010, table 5-1, the weaker of the two planes.
        "balsa" => 0.037,
        "basswood" => 0.046,
        "birch" => 0.068,
        // Woven at 0 and 90 degrees: only the resin holds against shear. Typical values, about 4 to 5 GPa.
        "carbon_fibre" | "carbon_sandwich" => 0.08,
        "fiberglass_panel" => 0.18,
        // Paper: 0.387 times the stiffness (Baum 1981).
        "cardboard" => 0.387,
        "abs_plastic" => 0.36,
        "titanium" => 0.37,
        _ => 0.38,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Nose,
    Tube,
    Tank,
    Engine,
    Recovery,
    Fins,
    /// A thick, hollow pair in one plane.
    Wings,
    Legs,
    /// Plates that open into the wind.
    Brakes,
    Capsule,
    /// The tower that pulls a capsule clear.
    Escape,
    Avionics,
    Payload,
    /// Small thrusters to turn with. For now they are weight only.
    Rcs,
}

impl Kind {
    /// May end in a point at the front.
    fn leads(self) -> bool {
        matches!(self, Kind::Nose | Kind::Capsule | Kind::Escape)
    }
    fn on_side(self) -> bool {
        matches!(self, Kind::Fins | Kind::Wings | Kind::Legs | Kind::Brakes)
    }
}

/// What the player draws and picks.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Sketch {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// (distance from the front, radius), front to back. Not used for fins.
    #[serde(default)]
    pub outline_m: Vec<(f64, f64)>,
    /// Round between the points instead of straight.
    #[serde(default)]
    pub smooth: bool,
    pub wall_m: f64,
    pub material: String,
    /// Colour on the outside, for the picture only.
    #[serde(default)]
    pub finish: String,
    /// What a tank is filled with.
    #[serde(default)]
    pub holds: String,
    #[serde(default)]
    pub engine: Option<Thruster>,
    #[serde(default)]
    pub fins: Option<Fins>,
    /// Any outline for a fin, in place of the four corners: (from the front, outwards), front to back. Both ends
    /// stand on the body.
    #[serde(default)]
    pub fin_outline_m: Vec<(f64, f64)>,
    /// Half an ellipse as deep as the foot and as high as the span.
    #[serde(default)]
    pub fin_round: bool,
    #[serde(default)]
    pub legs: Option<Legs>,
    #[serde(default)]
    pub brakes: Option<Brakes>,
    /// Body width the fins or legs are for.
    #[serde(default)]
    pub fits_m: f64,
    #[serde(default)]
    pub chute_m: f64,
    /// Each parachute by itself, in place of a main one and a small one to go with it.
    #[serde(default)]
    pub chutes: Vec<Canopy>,
    /// What it carries: instruments, an experiment, gas for its thrusters, or an escape rocket's propellant.
    #[serde(default)]
    pub load_kg: f64,
    #[serde(default)]
    pub crew: u32,
    /// Thickness of a capsule's heat shield.
    #[serde(default)]
    pub shield_m: f64,
    /// Cork glued over the outside, against the heat of fast air.
    #[serde(default)]
    pub cork_m: f64,
    /// Outside thickness of wings, whose walls are `wall_m`.
    #[serde(default)]
    pub thick_m: f64,
    /// Everything from here down drops off when it is empty.
    #[serde(default)]
    pub separates: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Thruster {
    /// The engine preset it is a larger or smaller copy of.
    pub like: String,
    /// Mouth of the nozzle for a liquid engine, width of the case for any other.
    pub exit_diameter_m: f64,
    pub count: u32,
    /// A real motor, as measured on a test stand. It keeps its own size, and `like` only lends its looks.
    #[serde(default)]
    pub motor: Option<Motor>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Motor {
    pub diameter_m: f64,
    pub length_m: f64,
    pub propellant_kg: f64,
    pub loaded_kg: f64,
    /// (seconds, newtons)
    pub curve: Vec<(f64, f64)>,
    /// Width of the nozzle's mouth, if the player knows it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_m: Option<f64>,
}

impl Motor {
    /// Mouth of the nozzle, m2. 0 if it is not known.
    pub fn exit_area(&self) -> f64 {
        self.exit_m.map_or(0.0, |d| PI * d * d / 4.0)
    }

    fn check(&self) -> Result<(), String> {
        let c = &self.curve;
        let steps = (2..=2000).contains(&c.len())
            && c[0].0 >= 0.0
            && c.windows(2).all(|w| w[0].0 < w[1].0)
            && c.iter().all(|p| p.0 <= 1000.0 && (0.0..=1e8).contains(&p.1))
            && c.iter().any(|p| p.1 > 0.0);
        if !steps {
            return Err("this motor has no usable thrust curve".into());
        }
        let sizes = (0.004..=12.0).contains(&self.diameter_m) && (0.01..=60.0).contains(&self.length_m);
        if !sizes
            || !(self.propellant_kg > 0.0 && self.loaded_kg > self.propellant_kg && self.loaded_kg < 1e7)
        {
            return Err("this motor's size or weight cannot be right".into());
        }
        if self.exit_m.is_some_and(|d| !(d > 0.0 && d <= 1.5 * self.diameter_m)) {
            return Err("this motor's nozzle cannot be that wide".into());
        }
        Ok(())
    }
}

/// One of several parachutes in a bay.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Canopy {
    #[serde(default)]
    pub diameter_m: f64,
    /// A streamer: length and width of the ribbon. Its drag factor counts on the whole flat ribbon.
    #[serde(default)]
    pub strip_m: Option<[f64; 2]>,
    /// A rotor that spins freely: number of blades, their length and width. Its drag factor is worked out, on the circle
    /// the blades sweep.
    #[serde(default)]
    pub rotor_m: Option<[f64; 3]>,
    /// A cloth wing that glides back to the pad: span and depth. Its drag factor is worked out.
    #[serde(default)]
    pub wing_m: Option<[f64; 2]>,
    pub cd: f64,
    /// Opens on the way down at this height above the ground. At the top of the flight if there is none.
    #[serde(default)]
    pub at_m: Option<f64>,
    /// Weight of its cloth and lines, if known.
    #[serde(default)]
    pub kg: Option<f64>,
}

/// Weight and thickness of rotor blades: a carbon shell, 9% of the width thick on average, half of it hollow.
const BLADE_THICK: f64 = 0.09 * 0.5;

/// Drag factor of a freely spinning rotor on the circle it sweeps, falling straight down.
///
/// An ideal one falls at 1.75 times the speed of the air it would push down in hovering (Leishman, Principles of
/// Helicopter Aerodynamics, on autorotation). Real blades also lose the work of their own friction. Balancing
/// that against weight times speed adds 0.75 (cd / cl) x tip speed, with both coefficients the same along the blade.
fn rotor_drag([blades, long, wide]: [f64; 3]) -> f64 {
    const LIFT: f64 = 0.6;
    const FRICTION: f64 = 0.03;
    let full = blades * wide / (PI * long);
    let tip = (12.0 / (full * LIFT)).sqrt();
    let falls = 1.75 + 0.75 * FRICTION / LIFT * tip;
    4.0 / (falls * falls)
}

/// The properties shown while modelling.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Facts {
    pub weight_kg: f64,
    /// Balance point above the lower face.
    pub balance_m: f64,
    pub material_m3: f64,
    /// Room inside the walls.
    pub empty_m3: f64,
    /// Widest cross-section.
    pub area_m2: f64,
    /// How far the middle sinks when it lies on its two ends, or for fins, how far a tip bends under their lift.
    pub bends_m: f64,
    /// Push along its length that folds the wall.
    pub folds_n: Option<f64>,
    /// Pull that tears it.
    pub tears_n: Option<f64>,
    /// Air drag at 100 m/s at sea level, as part of a longer rocket.
    pub drag_n: f64,
    /// Sideways push of fins at 100 m/s, turned 5 degrees into the wind.
    pub lift_n: Option<f64>,
    pub propellant_kg: Option<f64>,
    pub thrust_vacuum_n: Option<f64>,
    pub thrust_ground_n: Option<f64>,
    /// All nozzles together.
    pub nozzle_area_m2: Option<f64>,
    pub burns_s: Option<f64>,
    /// Push from below that one foot stands.
    pub foot_n: Option<f64>,
    /// Drag of open air brakes at 100 m/s at sea level.
    pub brakes_n: Option<f64>,
    /// Speed at sea level at which the air bends their arms.
    pub brakes_bend_m_s: Option<f64>,
    /// Heaviest rocket whose touchdown at 3 m/s its feet can soak up.
    pub soft_kg: Option<f64>,
    /// Heaviest load that still lands at 8 m/s.
    pub lands_kg: Option<f64>,
}

/// Performance of a preset, for scaling.
pub struct Preset {
    pub class: Class,
    /// Mouth of the nozzle for a liquid engine, cross-section of the case for any other.
    pub area_m2: f64,
    /// Room a motor needs. 0 for liquids.
    pub length_m: f64,
    pub propellant_kg: f64,
    pub burns_s: f64,
    pub thrust_vacuum_n: f64,
    pub thrust_ground_n: f64,
    /// What one engine is made of: (what, material, m3).
    pub made_of: Vec<(String, String, f64)>,
}

pub struct Materials<'a> {
    pub densities: &'a BTreeMap<String, f64>,
    pub strengths: &'a BTreeMap<String, f64>,
    pub buckling_share: f64,
}

pub struct Made {
    /// In the catalogue's format.
    pub part: Value,
    pub facts: Facts,
    /// Engines are this many times the preset, by area. 1 for anything else.
    pub scale: f64,
}

/// Millionths of a metre, so that widths typed alike are alike.
fn tidy(x: f64) -> f64 {
    (x * 1e6).round() / 1e6
}

fn cone(length: f64, a: f64, b: f64) -> f64 {
    PI / 3.0 * length * (a * a + a * b + b * b)
}

/// The full outline: as drawn, or rounded. A round shape keeps the area, not the radius, on a smooth line, which
/// gives a nose a round tip.
fn full_outline(points: &[(f64, f64)], smooth: bool) -> Vec<(f64, f64)> {
    if !smooth || points.len() < 2 {
        return points.iter().map(|p| (tidy(p.0), tidy(p.1))).collect();
    }
    let sq: Vec<f64> = points.iter().map(|p| p.1 * p.1).collect();
    let run: Vec<f64> = points.windows(2).map(|w| w[1].0 - w[0].0).collect();
    let rise: Vec<f64> =
        run.iter().zip(sq.windows(2)).map(|(h, w)| if *h > 0.0 { (w[1] - w[0]) / h } else { 0.0 }).collect();
    let n = points.len();
    // Slopes that never overshoot a point (Fritsch and Carlson).
    let mut tilt = vec![0.0; n];
    tilt[0] = rise[0];
    tilt[n - 1] = rise[n - 2];
    for i in 1..n - 1 {
        let (a, b) = (rise[i - 1], rise[i]);
        tilt[i] = if a * b > 0.0 { 2.0 * a * b / (a + b) } else { 0.0 };
    }
    let mut out = vec![(tidy(points[0].0), tidy(points[0].1))];
    for i in 0..n - 1 {
        let h = run[i];
        if h <= 0.0 || sq[i] == sq[i + 1] {
            out.push((tidy(points[i + 1].0), tidy(points[i + 1].1)));
            continue;
        }
        for k in 1..=SMOOTH {
            let even = k as f64 / SMOOTH as f64;
            // A round tip needs its points close together at the very front.
            let u = if sq[i] == 0.0 { even * even } else { even };
            let (u2, u3) = (u * u, u * u * u);
            let v = (2.0 * u3 - 3.0 * u2 + 1.0) * sq[i]
                + (u3 - 2.0 * u2 + u) * h * tilt[i]
                + (3.0 * u2 - 2.0 * u3) * sq[i + 1]
                + (u3 - u2) * h * tilt[i + 1];
            let r = if k == SMOOTH { points[i + 1].1 } else { sqrt(v.max(0.0)) };
            out.push((tidy(points[i].0 + h * u), tidy(r)));
        }
    }
    out
}

/// A wall of even thickness along an outline: its volume, its balance point from the front, and the room inside.
fn hollow(outline: &[(f64, f64)], wall: f64) -> (f64, f64, f64) {
    let (mut metal, mut moment, mut inside) = (0.0, 0.0, 0.0);
    for w in outline.windows(2) {
        let ((x0, a), (x1, b)) = (w[0], w[1]);
        let dx = x1 - x0;
        if dx < 1e-9 {
            // A flat face.
            let v = PI * (a * a - b * b).abs() * wall;
            metal += v;
            moment += v * x0;
            continue;
        }
        // Measured across a slope, the wall is thicker sideways.
        let side = wall * sqrt(dx * dx + (b - a) * (b - a)) / dx;
        const N: usize = 8;
        for k in 0..N {
            let at = |u: f64| a + (b - a) * u;
            let (u0, u1) = (k as f64 / N as f64, (k + 1) as f64 / N as f64);
            let (p, q) = (at(u0), at(u1));
            // Where the walls meet, near a pointed tip, the room ends inside this slice.
            let (low, high) = (p.min(q) - side, p.max(q) - side);
            let open = if high <= 0.0 {
                0.0
            } else if low < 0.0 {
                high / (high - low)
            } else {
                1.0
            };
            let room = cone(open * dx / N as f64, low.max(0.0), high.max(0.0));
            let v = cone(dx / N as f64, p, q) - room;
            metal += v;
            moment += v * (x0 + dx * (u0 + u1) / 2.0);
            inside += room;
        }
    }
    (metal, moment / metal, inside)
}

/// How far the middle sinks when the part lies on its two ends, by adding up the bend along its length.
fn sag(outline: &[(f64, f64)], wall: f64, stiffness: f64, mass: f64) -> f64 {
    const N: usize = 200;
    let (x0, length) = (outline[0].0, outline[outline.len() - 1].0 - outline[0].0);
    let (dx, w) = (length / N as f64, mass * G0 / length);
    let (mut tilt, mut down, mut middle) = (0.0, 0.0, 0.0);
    for i in 0..N {
        let x = (i as f64 + 0.5) * dx;
        let r = crate::math::interp(outline, x0 + x).max(2.0 * wall);
        let inner = (r - wall).max(0.0);
        let bend = w * x * (length - x) / 2.0 / (stiffness * PI / 4.0 * (pow(r, 4.0) - pow(inner, 4.0)));
        down += tilt * dx + bend * dx * dx / 2.0;
        tilt += bend * dx;
        if i + 1 == N / 2 {
            middle = down;
        }
    }
    // Both ends rest at the same height: take off the straight line between them.
    down / 2.0 - middle
}

impl Sketch {
    fn problems(&self) -> Result<(), String> {
        let good = |x: f64, low: f64, high: f64| x.is_finite() && (low..=high).contains(&x);
        if !self.id.starts_with("own_") || self.id.len() > 40 {
            return Err("an own part needs an id that starts with own_".into());
        }
        if self.name.trim().is_empty() || self.name.len() > 120 {
            return Err("give the part a name".into());
        }
        if !good(self.wall_m, 0.0002, 0.5) {
            return Err("a wall must be between 0.2 mm and 50 cm thick".into());
        }
        if self.kind == Kind::Legs {
            return self.check_legs();
        }
        if self.kind == Kind::Brakes {
            return self.check_brakes();
        }
        if self.kind.on_side() {
            let f = self.fins.as_ref().ok_or("draw the fins first")?;
            if !(1..=8).contains(&f.count) || !good(f.root, 0.005, 20.0) || !good(f.tip, 0.0, 20.0) {
                return Err("fins need a base between 5 mm and 20 m, and at most 8 of them".into());
            }
            if self.kind == Kind::Wings
                && !(good(self.thick_m, 0.001, 5.0) && self.wall_m * 2.0 < self.thick_m)
            {
                return Err("wings need a skin thinner than half their thickness".into());
            }
            if !good(f.cant_deg, -20.0, 20.0) {
                return Err("fins can lean up to 20 degrees".into());
            }
            if f.tube {
                let ring = self.fits_m / 2.0 + f.span / 2.0;
                if f.count > 1 && 2.0 * ring * libm::sin(PI / f64::from(f.count)) < f.span * (1.0 - 1e-6) {
                    return Err("these tubes do not fit around the body. Use fewer, or narrower ones".into());
                }
                if self.wall_m >= f.span / 2.0 {
                    return Err("the wall is thicker than the tube".into());
                }
            }
            if !self.fin_outline_m.is_empty() {
                check_fin(&self.fin_outline_m)?;
            }
            if !good(f.span, 0.003, 15.0) || !good(f.sweep, -20.0, 20.0) || !good(self.fits_m, 0.008, 20.0) {
                return Err("these fins are too large or too small".into());
            }
            return Ok(());
        }
        let p = &self.outline_m;
        if !(2..=24).contains(&p.len()) || !p.iter().all(|p| good(p.0, 0.0, 60.0) && good(p.1, 0.0, 10.0)) {
            return Err("a part can be up to 60 m long and 20 m wide".into());
        }
        if p[0].0 != 0.0 || p.windows(2).any(|w| w[1].0 < w[0].0) || p[p.len() - 1].0 < 0.005 {
            return Err("the outline must run from front to back".into());
        }
        let widest = p.iter().map(|p| p.1).fold(0.0, f64::max);
        if widest < 0.004 || p[p.len() - 1].1 < 0.004 || (!self.kind.leads() && p[0].1 < 0.004) {
            return Err("the ends must be at least 8 mm wide, to join the next part".into());
        }
        if self.wall_m >= widest {
            return Err("the wall is thicker than the part".into());
        }
        if !good(self.load_kg, 0.0, 1e6)
            || !good(self.shield_m, 0.0, 1.0)
            || !good(self.cork_m, 0.0, 0.1)
            || self.crew > 20
        {
            return Err("a part can carry up to 1,000 t and 20 people".into());
        }
        Ok(())
    }

    /// Work everything out. `preset` finds an engine by its id.
    pub fn make(&self, m: &Materials, preset: impl Fn(&str) -> Option<Preset>) -> Result<Made, String> {
        self.problems()?;
        let density =
            |id: &str| m.densities.get(id).copied().ok_or_else(|| format!("unknown material: {id}"));
        let stiff = STIFFNESS.iter().find(|s| s.0 == self.material).ok_or("a wall cannot be made of that")?.1;
        let strength = *m.strengths.get(&self.material).ok_or("a wall cannot be made of that")?;
        if self.kind == Kind::Brakes {
            return self.make_brakes(density(&self.material)?, strength);
        }
        if self.kind == Kind::Legs {
            return self.make_legs(density(&self.material)?, stiff, strength);
        }
        if self.kind.on_side() {
            return self.make_fins(density(&self.material)?, stiff);
        }
        let outline = full_outline(&self.outline_m, self.smooth);
        let length = outline[outline.len() - 1].0;
        let (front, back) = (outline[0].1, outline[outline.len() - 1].1);
        let widest = outline.iter().map(|p| p.1).fold(0.0, f64::max);
        let (metal, balance, mut inside) = hollow(&outline, self.wall_m);
        let mut made: Vec<Value> = vec![];
        let mut put = |what: &str, material: &str, m3: f64, at: f64| {
            made.push(json!({ "what": what, "material": material, "volume_m3": m3, "at_m": at }));
        };
        put("shell", &self.material, metal, length - balance);
        if self.cork_m > 0.0 {
            put("cork cover", "cork", metal / self.wall_m * self.cork_m, length - balance);
        }
        // A square ring, three walls thick, at each end that joins another part.
        let ring = |r: f64| 2.0 * PI * r * 9.0 * self.wall_m * self.wall_m;
        // A part that ends in a point carries nothing in front.
        let open_top = !self.kind.leads() || (self.kind != Kind::Nose && front >= 0.01);
        if open_top {
            put("coupling rings", &self.material, ring(front), length);
        }
        put("coupling rings", &self.material, ring(back), 0.0);

        let mut facts = Facts { area_m2: PI * widest * widest, ..Facts::default() };
        let mut part = json!({
            "id": self.id, "display": self.name.trim(), "family": "Your own parts",
            "category": match self.kind {
                Kind::Nose => "nose", Kind::Tube => "structure", Kind::Tank => "tank", Kind::Engine => "engine",
                Kind::Recovery => "recovery", Kind::Fins => "fins", Kind::Wings => "wings", Kind::Legs => "legs", Kind::Brakes => "brakes",
                Kind::Capsule => "capsule", Kind::Escape => "escape", Kind::Avionics => "avionics",
                Kind::Payload => "payload", Kind::Rcs => "rcs",
            },
            "length_m": length, "diameter_m": tidy(2.0 * widest), "outline_m": outline,
            "model": format!("own/{}", self.id), "provenance": "Made by you. Weights are volume times density.",
        });
        let mut scale = 1.0;
        match self.kind {
            Kind::Tank => {
                // Domes half as deep as they are wide would be round; these are flatter, as on real tanks.
                let deep = |r: f64| (r * core::f64::consts::FRAC_1_SQRT_2).min(0.45 * length);
                for (r, foot) in [(back, true), (front, false)] {
                    let (r, h) = ((r - self.wall_m).max(0.0), deep(r));
                    // Skin of half a flattened ball (Knud Thomsen).
                    let p = 1.6075;
                    let skin =
                        2.0 * PI * pow((pow(r * r, p) + 2.0 * pow(r * h, p)) / 3.0, 1.0 / p) * self.wall_m;
                    put("dome", &self.material, skin, if foot { h * 0.4 } else { length - h * 0.4 });
                    // The corner between dome and wall stays empty.
                    inside -= PI * r * r * h / 3.0 + skin;
                }
                if inside <= 0.0 {
                    return Err("there is no room left inside this tank".into());
                }
                let role = match self.holds.as_str() {
                    "kerosene" | "alcohol" | "liquid_hydrogen" | "udmh" | "hydrazine_fuel" => "fuel",
                    "liquid_oxygen" | "nitrogen_tetroxide" | "nitric_acid" => "oxidizer",
                    _ => return Err("choose what the tank holds".into()),
                };
                let (volume, tall) = (inside * FILLED, length - 2.0 * self.wall_m);
                facts.propellant_kg = Some(volume * density(&self.holds)?);
                part["tanks"] = json!([{ "holds": role, "material": self.holds, "volume_m3": volume,
                    "base_m": self.wall_m, "length_m": tall, "radius_m": sqrt(volume / tall / PI) }]);
            }
            Kind::Engine => {
                let t = self.engine.as_ref().ok_or("choose an engine")?;
                let mut e = preset(&t.like).ok_or("choose an engine")?;
                let real = t.motor.is_some();
                if let Some(m) = &t.motor {
                    m.check()?;
                    if e.class != Class::Solid || (t.exit_diameter_m - m.diameter_m).abs() > 1e-9 {
                        return Err("a measured motor keeps its own width".into());
                    }
                    let hardware = (m.loaded_kg - m.propellant_kg) / density("aluminum_6061_t6")?;
                    let most = m.curve.iter().map(|p| p.1).fold(0.0, f64::max);
                    e = Preset {
                        class: Class::Solid,
                        area_m2: PI * m.diameter_m * m.diameter_m / 4.0,
                        length_m: m.length_m,
                        propellant_kg: m.propellant_kg,
                        burns_s: m.curve[m.curve.len() - 1].0,
                        thrust_vacuum_n: most,
                        thrust_ground_n: most,
                        made_of: vec![("motor hardware".into(), "aluminum_6061_t6".into(), hardware)],
                    };
                }
                let area = PI * t.exit_diameter_m * t.exit_diameter_m / 4.0;
                scale = area / e.area_m2;
                if !(0.02..=9.0).contains(&scale) {
                    return Err(
                        "this engine can be made between a seventh and three times its real width".into()
                    );
                }
                let long = e.length_m * sqrt(scale);
                if long > length + 1e-6 {
                    return Err(format!(
                        "this motor is {long:.2} m long at that width. Make the part longer, or the motor narrower"
                    ));
                }
                if !(1..=37).contains(&t.count) {
                    return Err("an engine part can hold 1 to 37 engines".into());
                }
                let spots = spread(t.count, t.exit_diameter_m, back).ok_or_else(|| {
                    format!("{} nozzles this wide do not fit under this part. Make it wider, or the nozzles smaller", t.count)
                })?;
                // The same shape made larger: thrust grows with the area, weight with the volume.
                let (n, cube) = (f64::from(t.count), scale * sqrt(scale));
                for (what, material, m3) in &e.made_of {
                    put(what, material, m3 * n * cube, length * 0.5);
                }
                facts.thrust_vacuum_n = Some(e.thrust_vacuum_n * scale * n);
                facts.thrust_ground_n = Some(e.thrust_ground_n * scale * n);
                let liquid = e.class == Class::Liquid;
                // The nozzle of a motor is narrower than its case.
                let mouth = tidy(t.exit_diameter_m * if e.class == Class::Solid { 0.7 } else { 1.0 });
                // The files say nothing about a nozzle that sticks out.
                let below = if real { 0.0 } else { tidy(mouth * if liquid { 0.6 } else { 0.3 }) };
                if liquid {
                    facts.nozzle_area_m2 = Some(area * n);
                } else {
                    let kg = e.propellant_kg * cube;
                    facts.propellant_kg = Some(kg * n);
                    facts.burns_s = Some(e.burns_s * sqrt(scale));
                    part["mouth_m"] = json!(mouth);
                    if e.class == Class::Electric {
                        let m3 = kg * n / density("xenon")?;
                        let tall = long.max(length * 0.5);
                        part["tanks"] = json!([{ "holds": "xenon", "material": "xenon", "volume_m3": m3,
                            "base_m": 0.0, "length_m": tall, "radius_m": sqrt(m3 / tall / PI) }]);
                    } else {
                        part["grain"] =
                            json!({ "base_m": 0.0, "length_m": long, "radius_m": t.exit_diameter_m * 0.45 });
                    }
                }
                part["engine"] = json!(self.id);
                part["count"] = json!(t.count);
                part["nozzles_m"] = json!(spots);
                part["overhang_m"] = json!(below);
                part["clear_m"] = json!([-below, 0.0]);
            }
            Kind::Recovery => {
                let small = tidy(self.chute_m / 2.0);
                let mut chutes = self.chutes.clone();
                if chutes.is_empty() {
                    if !(0.2..=60.0).contains(&self.chute_m) {
                        return Err("a parachute can be 20 cm to 60 m wide".into());
                    }
                    chutes = vec![
                        Canopy {
                            diameter_m: small,
                            cd: 0.785,
                            strip_m: None,
                            rotor_m: None,
                            wing_m: None,
                            at_m: None,
                            kg: None,
                        },
                        Canopy {
                            diameter_m: self.chute_m,
                            cd: 2.2,
                            strip_m: None,
                            rotor_m: None,
                            wing_m: None,
                            at_m: Some(500.0),
                            kg: None,
                        },
                    ];
                }
                for c in &mut chutes {
                    let Some([long, wide]) = c.strip_m else { continue };
                    if !(0.05..=100.0).contains(&long) || !(0.01..=5.0).contains(&wide) || wide > long {
                        return Err("a streamer can be 5 cm to 100 m long and 1 cm to 5 m wide".into());
                    }
                    // The round cloth of the same area.
                    c.diameter_m = (4.0 * long * wide / PI).sqrt();
                }
                for c in &mut chutes {
                    let Some([span, chord]) = c.wing_m else { continue };
                    if !(0.3..=60.0).contains(&span) || !(1.5..=6.0).contains(&(span / chord)) {
                        return Err(
                            "a gliding wing is 30 cm to 60 m wide, and 1.5 to 6 times as wide as deep".into(),
                        );
                    }
                    c.diameter_m = (4.0 * span * chord / PI).sqrt();
                    c.cd = crate::world::glide::factors([span, chord], 0.0)[1];
                    (c.strip_m, c.rotor_m) = (None, None);
                }
                let mut blades = 0.0;
                for c in &mut chutes {
                    let Some([n, long, wide]) = c.rotor_m else { continue };
                    if !(2.0..=8.0).contains(&n)
                        || n.fract() != 0.0
                        || !(0.05..=30.0).contains(&long)
                        || !(0.02 * long..=0.25 * long).contains(&wide)
                    {
                        return Err(
                            "a rotor has 2 to 8 blades, 5 cm to 30 m long and 2 to 25% as wide".into()
                        );
                    }
                    if long > length {
                        return Err("the folded blades are longer than the part. Make it longer, or the blades shorter".into());
                    }
                    (c.diameter_m, c.cd, c.kg, c.strip_m) =
                        (2.0 * long, rotor_drag([n, long, wide]), None, None);
                    blades += n * long * wide * wide * BLADE_THICK;
                }
                let good = |c: &Canopy| {
                    (0.03..=60.0).contains(&c.diameter_m)
                        && (0.01..=5.0).contains(&c.cd)
                        && c.at_m.is_none_or(|m| (1.0..=100_000.0).contains(&m))
                };
                if chutes.len() > 6 || !chutes.iter().all(good) {
                    return Err("up to 6 parachutes, each 3 cm to 60 m wide".into());
                }
                // They open in this order: at the top first, then the highest.
                let height = |c: &Canopy| c.at_m.unwrap_or(f64::MAX);
                chutes.sort_by(|a, b| height(b).total_cmp(&height(a)));
                let round = |c: &Canopy| PI / 4.0 * c.diameter_m * c.diameter_m;
                let nylon = density("ripstop_nylon")?;
                let known: f64 =
                    chutes.iter().filter_map(|c| c.kg).map(|kg| kg.clamp(0.0, 1e4) / nylon).sum();
                let cloth: f64 = chutes
                    .iter()
                    .filter(|c| c.kg.is_none() && c.rotor_m.is_none())
                    // Cells: an upper and a lower cloth, and ribs between them.
                    .map(|c| round(c) * if c.wing_m.is_some() { 2.5 } else { 1.0 })
                    .sum();
                // A streamer hangs on one short line, which weighs next to nothing.
                let lines: f64 = chutes
                    .iter()
                    .filter(|c| c.kg.is_none() && c.strip_m.is_none() && c.rotor_m.is_none())
                    .map(round)
                    .sum();
                if (cloth * CLOTH_M + lines * LINES_M + known + 2.0 * blades) * PACKED > inside {
                    return Err(
                        "the parachutes do not fit inside. Make the part larger, or the parachute smaller"
                            .into(),
                    );
                }
                put("parachutes", "ripstop_nylon", cloth * CLOTH_M + known, length / 2.0);
                if blades > 0.0 {
                    put("rotor blades", "carbon_fibre", blades, length / 2.0);
                }
                if lines > 0.0 {
                    put("lines", "aramid_cord", lines * LINES_M, length / 2.0);
                }
                let pull: f64 = chutes.iter().map(|c| round(c) * c.wing_m.map_or(c.cd, |_| 0.55)).sum();
                facts.lands_kg = Some(0.5 * AIR * 64.0 * pull / G0);
                let last = chutes.len() - 1;
                part["recovery"] = json!(
                    chutes
                        .iter()
                        .enumerate()
                        .map(|(i, c)| {
                            let deploy = match c.at_m {
                                None => json!({ "event": "apogee" }),
                                Some(m) => json!({ "event": "descent_below_agl", "altitude_m": m }),
                            };
                            json!({ "id": if i == last { "main" } else { "drogue" }, "diameter_m": c.diameter_m,
                                "cd": c.cd, "deploy": deploy, "strip_m": c.strip_m, "rotor_m": c.rotor_m, "wing_m": c.wing_m })
                        })
                        .collect::<Vec<_>>()
                );
            }
            Kind::Capsule => {
                let people = f64::from(self.crew);
                // About what an early one-seat capsule gave its pilot.
                if inside < people {
                    return Err("each of the crew needs a cubic metre. Make the capsule larger".into());
                }
                if !(0.2..=60.0).contains(&self.chute_m) {
                    return Err("a parachute can be 20 cm to 60 m wide".into());
                }
                put("heat shield", "ablator", PI * back * back * self.shield_m, 0.0);
                put("crew in suits", "people", people * 0.1, length * 0.3);
                put(
                    "instruments and life support",
                    "electronics",
                    self.load_kg / density("electronics")?,
                    length * 0.3,
                );
                let small = tidy(self.chute_m / 4.0);
                let cloth = PI / 4.0 * (self.chute_m * self.chute_m + small * small);
                put("parachutes", "ripstop_nylon", cloth * CLOTH_M, length * 0.8);
                put("lines", "aramid_cord", cloth * LINES_M, length * 0.8);
                let used = cloth * (CLOTH_M + LINES_M) * PACKED + self.load_kg / density("electronics")?;
                if used + people * 0.1 > inside {
                    return Err(
                        "all of this does not fit inside. Make the capsule larger, or carry less".into()
                    );
                }
                let pull = 0.75 * PI / 4.0 * self.chute_m * self.chute_m;
                facts.lands_kg = Some(0.5 * AIR * 64.0 * pull / G0);
                part["crew"] = json!(self.crew);
                part["recovery"] = json!([
                    { "id": "drogue", "diameter_m": small, "cd": 0.7, "deploy": { "event": "descent_below_agl", "altitude_m": 6400.0 } },
                    { "id": "main", "diameter_m": self.chute_m, "cd": 0.75,
                      "deploy": { "event": "descent_below_agl", "altitude_m": 3000.0 } },
                ]);
            }
            Kind::Escape | Kind::Avionics | Kind::Payload | Kind::Rcs => {
                let (what, material) = match self.kind {
                    Kind::Escape => ("escape propellant", "solid_propellant"),
                    Kind::Avionics => ("flight computer, radios and battery", "electronics"),
                    Kind::Payload => ("experiment", "electronics"),
                    _ => ("gas bottles and valves", "titanium"),
                };
                let m3 = self.load_kg / density(material)?;
                if m3 > inside {
                    return Err("this load does not fit inside. Make the part larger, or carry less".into());
                }
                if self.kind == Kind::Rcs {
                    // Cold gas: per weight of bottles and valves, as much as in the small ring of the catalogue.
                    part["thrusters"] = json!({ "count": 8, "thrust_N": 0.63 * self.load_kg, "total_impulse_ns": 208.0 * self.load_kg });
                }
                put(what, material, m3, length * if self.kind == Kind::Escape { 0.75 } else { 0.5 });
            }
            _ => {}
        }
        let mut nodes = vec![];
        if open_top {
            nodes.push(json!({ "id": "top", "position_m": [0, length, 0], "direction": [0, 1, 0], "size_m": tidy(2.0 * front) }));
        }
        if self.kind != Kind::Engine {
            nodes.push(json!({ "id": "bottom", "position_m": [0, 0, 0], "direction": [0, -1, 0], "size_m": tidy(2.0 * back) }));
        }
        part["attach_nodes"] = json!(nodes);
        if self.separates && !self.kind.leads() {
            part["separates"] = json!(true);
        }
        let (mut mass, mut moment, mut volume) = (0.0, 0.0, 0.0);
        for p in &made {
            let (v, at) = (p["volume_m3"].as_f64().unwrap_or(0.0), p["at_m"].as_f64().unwrap_or(0.0));
            let kg = v * density(p["material"].as_str().unwrap_or(""))?;
            (mass, moment, volume) = (mass + kg, moment + kg * at, volume + v);
        }
        part["made_of"] = json!(made);
        facts.weight_kg = mass;
        facts.balance_m = moment / mass;
        facts.material_m3 = volume;
        facts.empty_m3 = inside;
        facts.bends_m = sag(&outline, self.wall_m, stiff, mass);
        // The weakest cut is the narrowest one that carries a neighbour. A nose carries nothing at its tip.
        let thin = if !open_top { back } else { outline.iter().map(|p| p.1).fold(f64::MAX, f64::min) };
        let cut = PI * (thin * thin - pow((thin - self.wall_m).max(0.0), 2.0));
        facts.tears_n = Some(cut * strength);
        facts.folds_n = Some(cut * strength * m.buckling_share);
        let push = 0.5 * AIR * SHOWN_SPEED * SHOWN_SPEED;
        facts.drag_n =
            push * drag::body_area(&outline, length.max(10.0 * widest), false, SHOWN_SPEED / 340.3);
        Ok(Made { part, facts, scale })
    }

    fn check_brakes(&self) -> Result<(), String> {
        let b = self.brakes.as_ref().ok_or("draw the air brakes first")?;
        let good = |x: f64, low: f64, high: f64| x.is_finite() && (low..=high).contains(&x);
        if !(2..=12).contains(&b.count) {
            return Err("a set of air brakes has 2 to 12 plates".into());
        }
        if !good(self.fits_m, 0.008, 20.0) || !good(b.wide_m, 0.003, 10.0) || !good(b.tall_m, 0.005, 10.0) {
            return Err("these air brakes are too large or too small".into());
        }
        if b.wide_m * f64::from(b.count) > PI * self.fits_m {
            return Err("these plates do not fit around the body. Use fewer, or narrower ones".into());
        }
        Ok(())
    }

    fn make_brakes(&self, density: f64, strength: f64) -> Result<Made, String> {
        let b = *self.brakes.as_ref().ok_or("draw the air brakes first")?;
        let (n, t) = (f64::from(b.count), self.wall_m);
        // Behind every plate two ribs run from the hinge to the lower edge, a wall thick and a twelfth of the plate deep.
        let deep = b.tall_m / 12.0;
        let plates = n * b.wide_m * b.tall_m * t;
        let ribs = n * 2.0 * b.tall_m * deep * t;
        // The push of the air spreads evenly over a plate and bends the ribs most at the hinge, where half of it is held
        // by an arm in the middle.
        let push = |v: f64| 0.5 * AIR * v * v * b.drag_m2(1.0, v / 340.3) / n;
        let holds = 2.0 * t * deep * deep / 6.0 * strength;
        let bends = |v: f64| push(v) * b.tall_m / 8.0 > holds;
        let (mut slow, mut fast) = (0.0, 3000.0);
        for _ in 0..40 {
            let v = 0.5 * (slow + fast);
            if bends(v) { fast = v } else { slow = v }
        }
        let volume = plates + ribs;
        let facts = Facts {
            weight_kg: volume * density,
            balance_m: b.tall_m / 2.0,
            material_m3: volume,
            area_m2: n * b.wide_m * b.tall_m,
            brakes_n: Some(push(SHOWN_SPEED) * n),
            brakes_bend_m_s: Some(slow),
            ..Facts::default()
        };
        let part = json!({
            "id": self.id, "display": self.name.trim(), "family": "Your own parts", "category": "brakes",
            "length_m": tidy(b.tall_m), "diameter_m": tidy(self.fits_m), "fits": tidy(self.fits_m),
            "model": format!("own/{}", self.id), "provenance": "Made by you. Weights are volume times density.",
            "made_of": [{ "what": "plates", "material": self.material, "volume_m3": plates, "at_m": b.tall_m / 2.0 },
                { "what": "ribs", "material": self.material, "volume_m3": ribs, "at_m": b.tall_m / 2.0 }],
            "attach_nodes": [{ "id": "surface", "position_m": [self.fits_m / 2.0, 0, 0], "direction": [-1, 0, 0], "size_m": 0 }],
            "brakes": b,
        });
        Ok(Made { part, facts, scale: 1.0 })
    }

    fn check_legs(&self) -> Result<(), String> {
        let l = self.legs.as_ref().ok_or("draw the legs first")?;
        let good = |x: f64, low: f64, high: f64| x.is_finite() && (low..=high).contains(&x);
        if !(3..=8).contains(&l.count) {
            return Err("a rocket stands on 3 to 8 legs".into());
        }
        if !good(self.fits_m, 0.008, 20.0)
            || !good(l.reach_m, 0.01, 20.0)
            || !good(l.drop_m, 0.0, 20.0)
            || !good(l.brace_m, 0.01, 20.0)
        {
            return Err("these legs are too large or too small".into());
        }
        if !good(l.tube_m, 0.002, 1.0) || self.wall_m * 2.0 > l.tube_m {
            return Err("the wall is thicker than the tube".into());
        }
        if !good(l.pad_m, l.tube_m, 5.0) {
            return Err("a foot must be at least as wide as its tube".into());
        }
        if !good(l.stroke_m, 0.0, 2.0) {
            return Err("a foot can give way by up to 2 m".into());
        }
        Ok(())
    }

    fn make_legs(&self, density: f64, stiff: f64, strength: f64) -> Result<Made, String> {
        let mut l = *self.legs.as_ref().ok_or("draw the legs first")?;
        l.body_radius = self.fits_m / 2.0;
        [l.holds_n, l.side_n] = l.strength(self.wall_m, strength, stiff);
        let (n, length, [a, b]) = (f64::from(l.count), l.length(), l.tubes());
        let area = crate::legs::tube(l.tube_m, self.wall_m).0;
        // The cartridge is a tube like the others, long enough to fold up by its stroke. The plate is three walls thick.
        let tubes = n * area * (2.0 * a + b + 1.4 * l.stroke_m);
        let plates = n * PI / 4.0 * l.pad_m * l.pad_m * 3.0 * self.wall_m;
        // Folded, everything stands up along the body with the feet on top.
        let at = |up: f64, out: f64| if l.folds { up } else { out };
        let made = [
            ("leg tubes", tubes, at(length / 2.0, (l.brace_m / 2.0 - l.drop_m) / 2.0)),
            ("foot plates", plates, at(length, -l.drop_m)),
        ];
        let volume = tubes + plates;
        let balance = made.iter().map(|m| m.1 * m.2).sum::<f64>() / volume;
        let one = crate::math::vec3(0.0, SHOWN_SPEED, 0.0);
        let work = n * l.gives_n() * l.stroke_m;
        let facts = Facts {
            weight_kg: volume * density,
            balance_m: balance,
            material_m3: volume,
            area_m2: n * l.tube_m * (2.0 * a + b),
            drag_n: -l.air(AIR, one, crate::math::Vec3::ZERO, 0.0).0.y,
            foot_n: Some(l.holds_n),
            // The feet also carry its weight while they give way.
            soft_kg: Some(work / (4.5 + 9.81 * l.stroke_m)),
            ..Facts::default()
        };
        let part = json!({
            "id": self.id, "display": self.name.trim(), "family": "Your own parts", "category": "legs",
            "length_m": tidy(length), "diameter_m": tidy(self.fits_m), "fits": tidy(self.fits_m),
            "model": format!("own/{}", self.id), "provenance": "Made by you. Weights are volume times density.",
            "made_of": made.map(|(what, m3, at)| json!({ "what": what, "material": self.material, "volume_m3": m3, "at_m": at })),
            "attach_nodes": [{ "id": "surface", "position_m": [self.fits_m / 2.0, 0, 0], "direction": [-1, 0, 0], "size_m": 0 }],
            "legs": l,
        });
        Ok(Made { part, facts, scale: 1.0 })
    }

    fn make_fins(&self, density: f64, stiff: f64) -> Result<Made, String> {
        let mut f = *self.fins.as_ref().ok_or("draw the fins first")?;
        let wings = self.kind == Kind::Wings;
        f.thickness = if wings { self.thick_m } else { self.wall_m };
        if wings {
            (f.planar, f.count, f.tube) = (true, 2, false);
        }
        f.body_radius = self.fits_m / 2.0;
        let free = !self.fin_outline_m.is_empty();
        if f.tube {
            (f.tip, f.sweep) = (f.root, 0.0);
        } else if free || self.fin_round {
            let corners = if free { self.fin_outline_m.clone() } else { half_ellipse(f.root, f.span) };
            let same = same_as(&corners);
            f = Fins { root: same.root, tip: same.tip, sweep: same.sweep, span: same.span, ..f };
        }
        let foot = if free {
            self.fin_outline_m[self.fin_outline_m.len() - 1].0
        } else {
            self.fins.as_ref().map_or(f.root, |f| f.root)
        };
        let n = f64::from(f.count);
        // A tube is its skin rolled out flat.
        let one = if f.tube { PI * (f.span - self.wall_m) * f.root } else { f.span * (f.root + f.tip) / 2.0 };
        // Wings are two skins and a spar near a third of their depth.
        let spar = f.span * (self.thick_m - 2.0 * self.wall_m).max(0.0) * self.wall_m;
        let volume = n * if wings { 2.0 * one * self.wall_m + spar } else { one * self.wall_m };
        // From the foot of the leading edge to the rearmost corner. The balance point is the middle of the plate.
        let sum = f.root + f.tip;
        let middle = (f.root * f.root + f.root * f.tip + f.tip * f.tip + f.sweep * (f.root + 2.0 * f.tip))
            / (3.0 * sum);
        let push = 0.5 * AIR * SHOWN_SPEED * SHOWN_SPEED;
        let slope = crate::aero::fin_lift_area(&f, SHOWN_SPEED / 340.3);
        let lift = push * slope * 5.0_f64.to_radians();
        // One fin as a plate held at its foot, with its share of the lift spread evenly. Two of four face the wind.
        let facing = (n / 2.0).max(1.0);
        let hole = if wings { f.thickness - 2.0 * self.wall_m } else { 0.0 };
        let inertia = sum / 2.0 * (pow(f.thickness, 3.0) - pow(hole, 3.0)) / 12.0;
        let facts = Facts {
            weight_kg: volume * density,
            balance_m: foot - middle,
            material_m3: volume,
            area_m2: n * f.thickness * if f.tube { PI * f.span } else { f.span },
            bends_m: if f.tube { 0.0 } else { lift / facing * pow(f.span, 3.0) / (8.0 * stiff * inertia) },
            drag_n: push * drag::fin_area(&f, 10.0 * self.fits_m, SHOWN_SPEED / 340.3),
            lift_n: Some(lift),
            ..Facts::default()
        };
        let part = json!({
            "id": self.id, "display": self.name.trim(), "family": "Your own parts", "category": if wings { "wings" } else { "fins" },
            "length_m": tidy(foot), "diameter_m": tidy(self.fits_m), "fits": tidy(self.fits_m),
            "model": format!("own/{}", self.id), "provenance": "Made by you. Weights are volume times density.",
            "made_of": [{ "what": if wings { "skins and spars" } else { "plates" }, "material": self.material, "volume_m3": volume, "at_m": foot - middle }],
            "attach_nodes": [{ "id": "surface", "position_m": [self.fits_m / 2.0, 0, 0], "direction": [-1, 0, 0], "size_m": 0 }],
            "fins": { "count": f.count, "root_chord_m": f.root, "tip_chord_m": f.tip, "span_m": f.span,
                "sweep_length_m": f.sweep, "thickness_m": f.thickness, "cant_deg": f.cant_deg, "edge": f.edge, "tube": f.tube, "planar": f.planar },
        });
        Ok(Made { part, facts, scale: 1.0 })
    }
}

fn half_ellipse(foot: f64, high: f64) -> Vec<(f64, f64)> {
    let turn = |i: u32| PI * f64::from(i) / 48.0;
    (0..=48)
        .map(|i| {
            (foot / 2.0 * (1.0 - libm::cos(turn(i))), if i == 48 { 0.0 } else { high * libm::sin(turn(i)) })
        })
        .collect()
}

fn check_fin(p: &[(f64, f64)]) -> Result<(), String> {
    let n = p.len();
    if !(3..=24).contains(&n) || !p.iter().all(|p| p.0.abs() <= 20.0 && (0.0..=15.0).contains(&p.1)) {
        return Err("a fin can have 3 to 24 corners, all of them outside the body".into());
    }
    if p[0] != (0.0, 0.0) || p[n - 1].1 != 0.0 || p[n - 1].0 < 0.005 {
        return Err("a fin must start and end on the body, front to back".into());
    }
    // No two sides may cross.
    let side =
        |a: (f64, f64), b: (f64, f64), c: (f64, f64)| (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
    for i in 0..n - 1 {
        for j in i + 2..n - 1 {
            let (a, b, c, d) = (p[i], p[i + 1], p[j], p[j + 1]);
            if side(a, b, c) * side(a, b, d) < 0.0 && side(c, d, a) * side(c, d, b) < 0.0 {
                return Err("the outline of this fin crosses itself".into());
            }
        }
    }
    Ok(())
}

/// The four-sided fin that flies like a fin of any outline: same area and span, same mean chord in the same place.
/// This is how Barrowman's method treats other shapes, too.
fn same_as(p: &[(f64, f64)]) -> Fins {
    const N: usize = 400;
    let span = p.iter().map(|p| p.1).fold(0.0, f64::max);
    let (mut area, mut square, mut front, mut out) = (0.0, 0.0, 0.0, 0.0);
    for i in 0..N {
        let y = span * (i as f64 + 0.5) / N as f64;
        let mut cuts: Vec<f64> = p
            .windows(2)
            .filter(|w| (w[0].1 > y) != (w[1].1 > y))
            .map(|w| w[0].0 + (w[1].0 - w[0].0) * (y - w[0].1) / (w[1].1 - w[0].1))
            .collect();
        cuts.sort_by(f64::total_cmp);
        let chord: f64 = cuts.chunks_exact(2).map(|c| c[1] - c[0]).sum();
        area += chord;
        square += chord * chord;
        front += chord * cuts.first().copied().unwrap_or(0.0);
        out += chord * y;
    }
    let (mean, even) = (square / area, area / N as f64);
    let mut lean = sqrt((3.0 * (mean / even - 1.0)).clamp(0.0, 1.0));
    if out / area > span / 2.0 {
        lean = -lean;
    }
    let (root, tip) = (even * (1.0 + lean), even * (1.0 - lean));
    let sweep = front / area * 3.0 * (root + tip) / (root + 2.0 * tip);
    Fins {
        count: 1,
        root,
        tip,
        span,
        sweep,
        leading_edge: 0.0,
        body_radius: 0.0,
        thickness: 0.0,
        planar: false,
        cant_deg: 0.0,
        tube: false,
        set_drag_m2: None,
        edge: Edge::Rounded,
        rough_m: None,
        shear_pa: None,
    }
}

/// Places for equal nozzles under a round part: one in the middle, then rings around it. None if they do not fit.
fn spread(count: u32, wide: f64, radius: f64) -> Option<Vec<[f64; 2]>> {
    if count == 1 {
        // A single large nozzle may stick out past the body, as on many upper stages.
        return Some(vec![[0.0, 0.0]]);
    }
    let gap = wide * 1.06;
    let ring = |n: u32| if n == 1 { 0.0 } else { gap / 2.0 / libm::sin(PI / f64::from(n)) };
    let mut best: Option<Vec<u32>> = None;
    let mut size = f64::MAX;
    // Try every split into at most four rings, the inner ones smaller.
    let mut stack = vec![(count, vec![])];
    while let Some((left, rings)) = stack.pop() {
        if left == 0 {
            let r = reach(&rings, gap, ring);
            if r < size {
                (best, size) = (Some(rings), r);
            }
            continue;
        }
        if rings.len() == 4 {
            continue;
        }
        let least = rings.last().map_or(1, |l: &u32| l + 1);
        for n in least..=left {
            let mut next = rings.clone();
            next.push(n);
            stack.push((left - n, next));
        }
    }
    // Half of an outer nozzle may stand outside the body.
    if size > radius {
        return None;
    }
    let (mut out, mut last) = (vec![], -gap);
    for n in best? {
        let r = if n == 1 { 0.0 } else { ring(n).max(last + gap) };
        last = r;
        for k in 0..n {
            let a = 2.0 * PI * (f64::from(k) + 0.5) / f64::from(n);
            out.push([tidy(r * libm::cos(a)), tidy(r * libm::sin(a))]);
        }
    }
    Some(out)
}

/// Distance from the middle to the centres of the outermost ring.
fn reach(rings: &[u32], gap: f64, ring: impl Fn(u32) -> f64) -> f64 {
    let mut last = -gap;
    for &n in rings {
        last = if n == 1 { 0.0 } else { ring(n).max(last + gap) };
    }
    last
}
