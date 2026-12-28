//! The player's own control rules: when something is so, do something. Each rule acts once.

use serde::{Deserialize, Serialize};

pub const MOST: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Watch {
    /// Since the first engine was told to light.
    TimeS,
    /// Above the launch pad.
    HeightM,
    ClimbMS,
    SpeedMS,
    Mach,
    /// Air pressure on it, Pa.
    PressurePa,
    FeltG,
    /// Left in the lowest stage, 0 to 1.
    Propellant,
    /// Seconds since something happened. Never true before it did.
    SinceBurnoutS,
    SinceStagingS,
    SinceTopS,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct When {
    pub what: Watch,
    /// False: below it.
    pub above: bool,
    pub value: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Act {
    Ignite,
    Shutdown,
    Throttle {
        level: f64,
    },
    /// Throttle so that this speed is kept, as far as the engine can.
    HoldSpeed {
        m_s: f64,
    },
    Stage,
    DeployParachute,
    /// Small thrusters turn it about its long axis this fast. 0 stops a spin.
    Spin {
        deg_s: f64,
    },
    /// Down on the engine, by itself.
    Land,
    /// Swing the landing legs out.
    Legs,
    /// Open the air brakes this far, 0 to 1.
    Brakes {
        level: f64,
    },
    /// Open them as far as it takes to turn round at this height above the pad.
    TopAt {
        m: f64,
    },
    /// The flight is over, wherever it is.
    End,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Rule {
    /// All of them have to be true.
    pub when: Vec<When>,
    pub act: Act,
}

/// What the rules can see.
#[derive(Clone, Copy, Debug, Default)]
pub struct Seen {
    pub time_s: f64,
    pub height_m: f64,
    pub climb_m_s: f64,
    pub speed_m_s: f64,
    pub mach: f64,
    pub pressure_pa: f64,
    pub felt_g: f64,
    pub propellant: f64,
    pub since_burnout_s: Option<f64>,
    pub since_staging_s: Option<f64>,
    pub since_top_s: Option<f64>,
}

impl When {
    fn holds(&self, s: &Seen) -> bool {
        let x = match self.what {
            Watch::TimeS => Some(s.time_s),
            Watch::HeightM => Some(s.height_m),
            Watch::ClimbMS => Some(s.climb_m_s),
            Watch::SpeedMS => Some(s.speed_m_s),
            Watch::Mach => Some(s.mach),
            Watch::PressurePa => Some(s.pressure_pa),
            Watch::FeltG => Some(s.felt_g),
            Watch::Propellant => Some(s.propellant),
            Watch::SinceBurnoutS => s.since_burnout_s,
            Watch::SinceStagingS => s.since_staging_s,
            Watch::SinceTopS => s.since_top_s,
        };
        x.is_some_and(|x| if self.above { x >= self.value } else { x <= self.value })
    }
}

/// The list of one flight, and which of them have acted.
#[derive(Clone, Debug, Default)]
pub struct Rules {
    list: Vec<Rule>,
    done: Vec<bool>,
}

impl Rules {
    pub fn new(list: Vec<Rule>) -> Result<Self, String> {
        if list.len() > MOST {
            return Err(format!("at most {MOST} rules"));
        }
        for r in &list {
            if r.when.is_empty() || r.when.len() > 4 {
                return Err("a rule needs between one and four conditions".into());
            }
            let number = match r.act {
                Act::Throttle { level } => level,
                Act::HoldSpeed { m_s } => m_s,
                Act::Spin { deg_s } => deg_s,
                Act::Brakes { level } => level,
                Act::TopAt { m } => m,
                _ => 0.0,
            };
            if !number.is_finite() || r.when.iter().any(|w| !w.value.is_finite()) {
                return Err("a rule holds something that is not a number".into());
            }
        }
        Ok(Self { done: vec![false; list.len()], list })
    }

    pub fn waiting(&self) -> bool {
        self.done.contains(&false)
    }

    /// Whether a rule could still light the engine.
    pub fn may_light(&self) -> bool {
        self.list.iter().zip(&self.done).any(|(r, done)| !done && r.act == Act::Ignite)
    }

    /// Those that act now, in the order they were written.
    pub fn due(&mut self, seen: &Seen) -> Vec<(usize, Act)> {
        let mut out = vec![];
        for (i, r) in self.list.iter().enumerate() {
            if !self.done[i] && r.when.iter().all(|w| w.holds(seen)) {
                self.done[i] = true;
                out.push((i, r.act));
            }
        }
        out
    }
}
