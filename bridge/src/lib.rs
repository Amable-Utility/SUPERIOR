//! What the browser app may ask of the core. One JSON question in, one JSON answer out.
//!
//! `web` holds the only unsafe code: it moves bytes in and out of WASM memory.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use superior_core::breakup::Solid;
use superior_core::drone::{Drone, Flight, Loading, Mode, Order, Sticks};
use superior_core::environment::Environment;
use superior_core::land::{Grid, Land, Mound};
use superior_core::maker::{Made, Sketch};
use superior_core::moon::Moon;
use superior_core::path::{Goal, Path, estimate};
use superior_core::rocket::{Build, Catalog};
use superior_core::sea::Sea;
use superior_core::spread::{Spread, draw, fly};
use superior_core::weather::Measured;
use superior_core::world::{Command, LaunchPad, Program, World};

/// Longest slice of flight one question may ask for, s.
const LONGEST_RUN_S: f64 = 300.0;
const MOST_FLIGHTS: usize = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Slot {
    /// The flight on screen.
    Live,
    /// A quick run in the background that shows where an edited path really leads.
    Test,
    /// The same for a rocket that is still being built. It has its own place, or the two would end each other.
    Draft,
}

#[derive(Clone, Debug, Deserialize)]
struct Site {
    latitude_deg: f64,
    longitude_deg: f64,
    altitude_m: f64,
    wind: String,
    /// Kind of ground, which decides the hills around the site. Left out: level.
    #[serde(default)]
    surface: String,
    /// A real place with measured heights, by the name they came in under with `Terrain`.
    #[serde(default)]
    terrain: Option<String>,
    /// The raised pad of a real place: half its top east and south, reach of its sides, height, m. `altitude_m` is its top.
    #[serde(default)]
    mound: Option<[f64; 4]>,
    /// `none`, `light`, `moderate` or `severe`.
    #[serde(default = "none")]
    gusts: String,
    /// Another number, another day.
    #[serde(default)]
    gust_seed: u32,
    /// Measured weather, in place of the average day.
    #[serde(default)]
    weather: Option<Measured>,
    /// Where on Earth the Sun stands highest at lift-off. It turns the sky, and with it the Moon. Left out: no Moon.
    #[serde(default)]
    sun_longitude_deg: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "ask", rename_all = "snake_case")]
enum Question {
    /// Dry weight of every part, and the densities behind them.
    Weights,
    /// Change how heavy a material is. None puts the real value back.
    SetDensity {
        material: String,
        kg_m3: Option<f64>,
    },
    /// Work out a part the player is drawing.
    Sketch {
        sketch: Sketch,
    },
    /// The player's own parts, all of them. They replace those from before.
    OwnParts {
        sketches: Vec<Sketch>,
    },
    Report {
        build: Build,
    },
    /// What each part does to the whole, at a Mach number.
    Effects {
        build: Build,
        mach: f64,
    },
    Estimate {
        build: Build,
        site: Site,
        azimuth_deg: f64,
        goal: Goal,
        limit_g: Option<f64>,
    },
    Curve {
        path: Path,
    },
    /// Measured heights round a site. `steps` is base64 of 16-bit numbers, low byte first: the change from the western
    /// neighbour, and in the first column from the northern one, in units of `unit_m`.
    Terrain {
        id: String,
        span_m: f64,
        cells: usize,
        unit_m: f64,
        pad_m: f64,
        steps: String,
    },
    /// Height of the land at places so far east and south of the site, m.
    Land {
        site: Site,
        at: Vec<[f64; 2]>,
    },
    Launch {
        slot: Slot,
        build: Build,
        site: Site,
        path: Option<Path>,
        limit_g: Option<f64>,
        /// The rail a rocket without steering is aimed by.
        rail_length_m: f64,
        elevation_deg: f64,
        azimuth_deg: f64,
        /// False leaves them packed: a crash test.
        #[serde(default = "yes")]
        parachutes: bool,
        #[serde(default)]
        program: Program,
    },
    /// Some of many flights with small differences. `total` and `seed` fix what every flight is like, so that several
    /// threads can share the work.
    Spread {
        build: Build,
        site: Site,
        path: Option<Path>,
        limit_g: Option<f64>,
        rail_length_m: f64,
        elevation_deg: f64,
        azimuth_deg: f64,
        #[serde(default)]
        program: Program,
        spreads: Vec<Spread>,
        seed: u32,
        total: usize,
        from: usize,
        count: usize,
    },
    Run {
        slot: Slot,
        seconds: f64,
    },
    Command {
        slot: Slot,
        command: Command,
    },
    /// Launch direction whose orbit leads past the Moon.
    MoonHeading {
        site: Site,
    },
    /// When to burn, and how much, to get from this orbit to the Moon. Null if there is no way.
    MoonTrip {
        slot: Slot,
    },
    /// When to brake to stay near the Moon.
    MoonStay {
        slot: Slot,
    },
    /// The path to come with the engine off.
    Ahead {
        slot: Slot,
        longest_s: f64,
    },
    /// The Sun and the planets from the rocket.
    Sky {
        slot: Slot,
    },
    /// The Sun's planets so many days after the start of the game's sky.
    SolarSystem {
        days: f64,
    },
    /// Where the rocket is among them.
    OnMap {
        slot: Slot,
    },
    /// Weigh a drone and work out how hard each fan has to work.
    DroneReport {
        loading: Loading,
        site: Site,
    },
    /// Put a drone on the ground, facing north, with a full battery.
    DroneReady {
        loading: Loading,
        site: Site,
        /// What stands around it.
        #[serde(default)]
        solids: Vec<Solid>,
    },
    DroneOrder {
        order: Order,
    },
    /// Fly on with the sticks held like this.
    DroneFly {
        seconds: f64,
        sticks: Sticks,
        mode: Mode,
    },
}

fn made(m: Made) -> Value {
    json!({ "part": m.part, "facts": m.facts, "scale": m.scale })
}

fn none() -> String {
    "none".into()
}

fn yes() -> bool {
    true
}

pub struct Bridge {
    drone: Option<Flight>,
    catalog: Catalog,
    real: BTreeMap<String, f64>,
    worlds: BTreeMap<Slot, World>,
}

impl Default for Bridge {
    fn default() -> Self {
        let catalog = Catalog::bundled();
        Self { real: catalog.densities.clone(), catalog, worlds: BTreeMap::new(), drone: None }
    }
}

fn to_json(v: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// Heights from the steps between them.
fn unpack(text: &str, across: usize, unit_m: f64) -> Result<Vec<f32>, String> {
    let (mut bytes, mut bits, mut held) = (Vec::with_capacity(text.len() * 3 / 4), 0_u32, 0);
    for c in text.bytes().filter(|c| *c != b'=') {
        let six = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("that map of the land is broken".into()),
        };
        (bits, held) = (bits << 6 | u32::from(six), held + 6);
        if held >= 8 {
            held -= 8;
            bytes.push((bits >> held) as u8);
        }
    }
    let (mut out, mut first, mut last) = (Vec::with_capacity(bytes.len() / 2), 0_i64, 0_i64);
    for (k, b) in bytes.chunks_exact(2).enumerate() {
        let step = i64::from(i16::from_le_bytes([b[0], b[1]]));
        if k % across == 0 {
            first += step;
            last = first;
        } else {
            last += step;
        }
        out.push((last as f64 * unit_m) as f32);
    }
    Ok(out)
}

fn environment(s: &Site) -> Result<Environment, String> {
    if !(s.latitude_deg.abs() <= 90.0 && s.longitude_deg.abs() <= 360.0 && s.altitude_m.abs() < 9000.0) {
        return Err("that launch site is not on Earth".into());
    }
    let mut e = Environment::earth(&s.wind, s.altitude_m)?;
    let (lat, lon, level) = (s.latitude_deg, s.longitude_deg, s.altitude_m);
    if let Some(id) = &s.terrain {
        let mound = s.mound.map_or(Mound::default(), |[x, z, spread, high]| Mound { half: [x, z], spread, high });
        e.land = Land::measured(&e.planet, lat, lon, level, id, mound);
        e.sea = Sea::measured(&e.planet, lat, lon, level, id, mound);
        if e.land.is_none() {
            return Err("the map of that place has not arrived yet".into());
        }
    } else {
        e.land = Land::around(&e.planet, lat, lon, level, &s.surface);
        e.sea = Some(Sea::around(&e.planet, lat, lon, level, &s.surface));
    }
    e.moon = s.sun_longitude_deg.filter(|l| l.is_finite()).map(|l| Moon::new(l));
    if let Some(m) = &s.weather {
        e.measure(m)?;
    }
    e.stir(&s.gusts, s.gust_seed, s.latitude_deg, s.longitude_deg)?;
    Ok(e)
}

impl Bridge {
    /// Answers `{"ok": ...}` or `{"error": "plain words"}`.
    pub fn answer(&mut self, question: &str) -> String {
        let out = serde_json::from_str(question).map_err(|e| e.to_string()).and_then(|q| self.reply(q));
        match out {
            Ok(v) => json!({ "ok": v }),
            Err(e) => json!({ "error": e }),
        }
        .to_string()
    }

    fn reply(&mut self, q: Question) -> Result<Value, String> {
        match q {
            Question::Weights => {
                let parts: BTreeMap<&str, (f64, f64)> =
                    self.catalog.ids().filter_map(|id| Some((id, self.catalog.weigh(id)?))).collect();
                Ok(json!({ "parts": parts, "densities": self.catalog.densities, "real": self.real }))
            }
            Question::SetDensity { material, kg_m3 } => {
                let real = *self.real.get(&material).ok_or("unknown material")?;
                let value = kg_m3.unwrap_or(real);
                if !(1.0..=25_000.0).contains(&value) {
                    return Err("a density must be between 1 and 25,000 kg per cubic metre".into());
                }
                self.catalog.densities.insert(material, value);
                Ok(Value::Null)
            }
            Question::Sketch { sketch } => Ok(made(self.catalog.make(&sketch)?)),
            Question::OwnParts { sketches } => {
                let all = self.catalog.keep_own(&sketches).into_iter();
                Ok(all.map(|m| m.map_or_else(|e| json!({ "error": e }), made)).collect())
            }
            Question::Report { build } => {
                let rocket = self.catalog.assemble(&build).map_err(|e| e.join("; "))?;
                to_json(rocket.report())
            }
            Question::Effects { build, mach } => {
                let rocket = self.catalog.assemble(&build).map_err(|e| e.join("; "))?;
                to_json(superior_core::effects::effects(&rocket, mach.clamp(0.0, 10.0)))
            }
            Question::Estimate { build, site, azimuth_deg, goal, limit_g } => {
                let rocket = self.catalog.assemble(&build).map_err(|e| e.join("; "))?;
                let pad = pad(&site, 1.0, 90.0, azimuth_deg);
                to_json(estimate(&rocket, &environment(&site)?, &pad, azimuth_deg, goal, limit_g)?)
            }
            Question::Curve { path } => {
                let points: Vec<[f64; 2]> = path.curve()?.points.iter().map(|p| p.at).collect();
                to_json(points)
            }
            Question::Terrain { id, span_m, cells, unit_m, pad_m, steps } => {
                Grid::learn(&id, span_m, cells, pad_m, &unpack(&steps, cells + 1, unit_m)?)?;
                Ok(Value::Null)
            }
            Question::Land { site, at } => {
                let e = environment(&site)?;
                let (foot, turn) = e.site(site.latitude_deg, site.longitude_deg);
                let high = |[x, z]: [f64; 2]| e.rise(foot + turn.east * x - turn.north * z);
                to_json(at.into_iter().map(high).collect::<Vec<f64>>())
            }
            Question::Launch {
                slot,
                build,
                site,
                path,
                limit_g,
                rail_length_m,
                elevation_deg,
                azimuth_deg,
                parachutes,
                program,
            } => {
                let rocket = self.catalog.assemble(&build).map_err(|e| e.join("; "))?;
                let mut world = World::new(
                    rocket,
                    environment(&site)?,
                    pad(&site, rail_length_m, elevation_deg, azimuth_deg),
                );
                world.autopilot.limit_g = limit_g;
                world.autopilot.parachutes = parachutes;
                world.program(&program)?;
                if let Some(p) = path {
                    world.follow(&p)?;
                }
                self.worlds.insert(slot, world);
                self.look(slot)
            }
            Question::Spread {
                build,
                site,
                path,
                limit_g,
                rail_length_m,
                elevation_deg,
                azimuth_deg,
                program,
                spreads,
                seed,
                total,
                from,
                count,
            } => {
                if !(1..=MOST_FLIGHTS).contains(&total) || from + count > total {
                    return Err(format!("between 1 and {MOST_FLIGHTS} flights"));
                }
                let rocket = self.catalog.assemble(&build).map_err(|e| e.join("; "))?;
                let trials = draw(&spreads, seed, total)?;
                let mut all = vec![];
                for (i, t) in trials.into_iter().enumerate().skip(from).take(count) {
                    // Every flight has its own gusts, as every day does.
                    let day = Site { gust_seed: site.gust_seed.wrapping_add(i as u32), ..site.clone() };
                    let pad = pad(&site, rail_length_m, elevation_deg, azimuth_deg);
                    let mut world = t.world(rocket.clone(), environment(&day)?, pad);
                    world.autopilot.limit_g = limit_g;
                    world.program(&program)?;
                    if let Some(p) = &path {
                        world.follow(p)?;
                    }
                    all.push(fly(world, t));
                }
                to_json(all)
            }
            Question::Run { slot, seconds } => {
                let world = self.worlds.get_mut(&slot).ok_or("nothing is on the pad")?;
                if !(0.0..=LONGEST_RUN_S).contains(&seconds) {
                    return Err("that is too long to run at once".into());
                }
                world.run(seconds);
                self.look(slot)
            }
            Question::Command { slot, command } => {
                self.worlds.get_mut(&slot).ok_or("nothing is on the pad")?.sync_in(&[command]);
                Ok(Value::Null)
            }
            Question::MoonHeading { site } => {
                let e = environment(&site)?;
                let at = e.planet.position(site.latitude_deg, site.longitude_deg, site.altitude_m);
                to_json(e.moon.as_ref().map(|m| m.azimuth_deg(at, &e.planet.locate(at).1)))
            }
            Question::MoonTrip { slot } => {
                to_json(self.worlds.get(&slot).ok_or("nothing is on the pad")?.moon_trip())
            }
            Question::MoonStay { slot } => {
                to_json(self.worlds.get(&slot).ok_or("nothing is on the pad")?.moon_stay())
            }
            Question::Sky { slot } => to_json(self.worlds.get(&slot).ok_or("nothing is on the pad")?.sky()),
            Question::OnMap { slot } => to_json(self.worlds.get(&slot).and_then(World::on_map)),
            Question::SolarSystem { days } => {
                if !(-73_000.0..=9_000.0).contains(&days) {
                    return Err("the paths of the planets are known from 1825 to 2049".into());
                }
                to_json(superior_core::planets::map(days * 86_400.0))
            }
            Question::Ahead { slot, longest_s } => {
                to_json(self.worlds.get(&slot).ok_or("nothing is on the pad")?.ahead(longest_s.min(2e6)))
            }
            Question::DroneReport { loading, site } => {
                let env = environment(&site)?;
                to_json(Drone::new(&loading)?.report(env.air(env.ground_m).density_kg_m3))
            }
            Question::DroneReady { loading, site, solids } => {
                let mut flight = Flight::new(
                    Drone::new(&loading)?,
                    environment(&site)?,
                    site.latitude_deg,
                    site.longitude_deg,
                );
                flight.surround(solids);
                to_json(self.drone.insert(flight).look())
            }
            Question::DroneOrder { order } => {
                self.drone.as_mut().ok_or("no drone is out")?.order(order);
                Ok(Value::Null)
            }
            Question::DroneFly { seconds, sticks, mode } => {
                let flight = self.drone.as_mut().ok_or("no drone is out")?;
                let all = [sticks.throttle, sticks.yaw, sticks.pitch, sticks.roll];
                if !(0.0..=LONGEST_RUN_S).contains(&seconds) || !all.iter().all(|s| s.abs() <= 1.0) {
                    return Err("that is not a stick position".into());
                }
                flight.run(seconds, sticks, mode);
                to_json(flight.look())
            }
        }
    }

    fn look(&mut self, slot: Slot) -> Result<Value, String> {
        let world = self.worlds.get_mut(&slot).ok_or("nothing is on the pad")?;
        let mut v = to_json(world.sync_out())?;
        v["on_path"] = to_json(world.place_on_path())?;
        v["finished"] = world.finished().into();
        v["in_orbit"] = world.in_orbit().into();
        Ok(v)
    }
}

fn pad(s: &Site, rail_length_m: f64, elevation_deg: f64, azimuth_deg: f64) -> LaunchPad {
    LaunchPad {
        latitude_deg: s.latitude_deg,
        longitude_deg: s.longitude_deg,
        rail_length_m,
        elevation_deg,
        azimuth_deg,
    }
}

#[cfg(target_arch = "wasm32")]
mod web {
    use super::Bridge;
    use std::cell::RefCell;

    thread_local! {
        static BRIDGE: RefCell<Bridge> = RefCell::default();
        static BYTES: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    /// Make room for a question of this many bytes and say where to write it.
    #[unsafe(no_mangle)]
    pub extern "C" fn room(len: usize) -> *mut u8 {
        BYTES.with_borrow_mut(|b| {
            b.clear();
            b.resize(len, 0);
            b.as_mut_ptr()
        })
    }

    /// Answer the question in the buffer. Returns the answer's length; `answer_at` says where it is.
    #[unsafe(no_mangle)]
    pub extern "C" fn answer() -> usize {
        BYTES.with_borrow_mut(|b| {
            let question = String::from_utf8_lossy(b).into_owned();
            *b = BRIDGE.with_borrow_mut(|x| x.answer(&question)).into_bytes();
            b.len()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn answer_at() -> *const u8 {
        BYTES.with_borrow(|b| b.as_ptr())
    }
}
