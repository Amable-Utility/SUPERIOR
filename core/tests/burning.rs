//! What a running engine changes: how it starts, the suction its jet takes away, thinner air outside, and the player's
//! own code.

use superior_core::drag::filled;
use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog, Rocket};
use superior_core::world::{Command, Event, EventKind, LaunchPad, Program, World};

const SOLID: &str = include_str!("../../assets/builds/first_flight.json");
const HYBRID: &str = include_str!("../../assets/builds/hybrid_hauler.json");
const TWO: &str = include_str!("../../assets/builds/two_step.json");

fn close(what: &str, a: f64, b: f64, tolerance: f64) {
    assert!((a - b).abs() <= tolerance * b.abs().max(1e-12), "{what}: {a}, expected {b}");
}

fn rocket(c: &Catalog, text: &str) -> Rocket {
    c.assemble(&Build::from_json(text).unwrap()).unwrap()
}

fn on_pad(r: Rocket, code: &str) -> Result<World, String> {
    let pad = LaunchPad {
        latitude_deg: 32.99,
        longitude_deg: -106.97,
        rail_length_m: 9.0,
        elevation_deg: 88.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(r, Environment::earth("calm", 1400.0).unwrap(), pad);
    w.program(&Program { code: code.into(), ..Program::default() })?;
    w.sync_in(&[Command::Ignite]);
    Ok(w)
}

fn to_end(mut w: World) -> (World, Vec<Event>) {
    let mut seen = vec![];
    while !w.finished() && w.time() < 1500.0 {
        w.run(0.5);
        seen.extend(w.sync_out().events);
    }
    (w, seen)
}

#[test]
fn an_engine_fed_from_tanks_takes_time_to_start() {
    let c = Catalog::bundled();
    let e = c.engine("hybrid_5kn").unwrap();
    let full = e.thrust(10.0, 1.0, 0.0);
    close("half way", e.thrust(0.3, 1.0, 0.0), full / 2.0, 1e-9);
    close("up", e.thrust(0.6, 1.0, 0.0), full, 1e-9);
    // What is used by any time is the flow added up.
    for t in [0.2, 0.6, 3.0] {
        let n = 10_000;
        let sum: f64 = (0..n).map(|i| e.flow_at((f64::from(i) + 0.5) * t / f64::from(n), 1.0)).sum();
        close("used", sum * t / f64::from(n), e.flow(1.0) * e.at_full_flow(t), 1e-4);
        close("lasts", e.lasts(e.flow(1.0) * e.at_full_flow(t)), t, 1e-9);
    }
    // In flight it burns as long as the report says.
    let r = rocket(&c, HYBRID);
    let says = r.report().firing_order[0].burn_time_s;
    let (_, seen) = to_end(on_pad(r, "").unwrap());
    let out = seen.iter().find(|e| matches!(e.kind, EventKind::Burnout { .. })).unwrap().time_s;
    println!("burns {out} s, the report says {says} s");
    close("burn", out, says, 0.002);
}

#[test]
fn a_jet_fills_its_share_of_the_blunt_end() {
    let c = Catalog::bundled();
    let r = rocket(&c, SOLID);
    // Behind a motor of 98 mm under a tube of 305 mm, as much suction as its share of the area.
    let whole = core::f64::consts::PI * 0.1524 * 0.1524 * (0.12 + 0.13 * 0.25);
    close("suction", filled(&r, &(0..1), 1.0, 0.5), whole * (0.098f64 / 0.3048).powi(2), 1e-6);
    // Never more than there is.
    close("limit", filled(&r, &(0..1), 50.0, 0.5), whole, 1e-6);
    // A table of the player's says itself what burning changes.
    let with = |air: &str| {
        rocket(&c, &SOLID.replacen("\"stages\":", &format!("\"air\": {air}, \"stages\":"), 1))
    };
    assert_eq!(filled(&with(r#"{"drag":[[0,0.5],[2,0.5]]}"#), &(0..1), 1.0, 0.5), 0.0);
    let both = with(r#"{"drag":[[0,0.5],[2,0.5]],"drag_on":[[0,0.4],[2,0.4]]}"#);
    close("table", filled(&both, &(0..1), 1.0, 0.5), 0.1 * both.frontal_area(0..1), 1e-9);
    let top = |r: Rocket| to_end(on_pad(r, "").unwrap()).0.summary().apogee_m;
    let (off, on) = (top(with(r#"{"drag":[[0,0.5],[2,0.5]]}"#)), top(both));
    println!("with the engine-off table {off:.0} m, with both {on:.0} m");
    assert!(on > off);
}

#[test]
fn a_motor_pushes_harder_in_thin_air_when_its_nozzle_is_known() {
    let c = Catalog::bundled();
    let e = c.engine("solid_n2501").unwrap();
    let curve = [(0.0, 0.0), (0.1, 2000.0), (3.0, 2000.0), (3.2, 0.0)];
    let plain = e.measured("a", 4.0, &curve, 0.0);
    let known = e.measured("b", 4.0, &curve, 0.002);
    assert_eq!(plain.thrust(1.0, 1.0, 0.0), 2000.0);
    close("on the ground", known.thrust(1.0, 1.0, 101_325.0), 2000.0, 1e-12);
    close("in space", known.thrust(1.0, 1.0, 0.0), 2000.0 + 101_325.0 * 0.002, 1e-12);
    assert_eq!(known.thrust(3.2, 1.0, 0.0), 0.0);
}

#[test]
fn own_code_flies_the_rocket() {
    let c = Catalog::bundled();
    // Hold 60 m/s with a small controller of its own, then switch off at 600 m.
    let code = "aim = 60\nif height < 600\n  wrong = aim - speed\n  sum = limit(sum + wrong * step, -20, 20)\n  \
                throttle = 75 + 4 * wrong + 2 * sum\nelse\n  shutdown\nend\nif since_top > 2\n  end_flight\nend";
    let heavy = HYBRID.replacen("\"stack\":", "\"set_stage\": {\"dry_kg\": 230}, \"stack\":", 1);
    let mut w = on_pad(rocket(&c, &heavy), code).unwrap();
    let (mut speeds, mut events) = (vec![], vec![]);
    while !w.finished() && w.time() < 600.0 {
        w.run(0.1);
        let s = w.sync_out();
        if let Some(t) = s.bodies[0].telemetry.as_ref().filter(|t| (450.0..600.0).contains(&t.height_m))
            && s.bodies[0].engine_on
        {
            speeds.push(t.speed_m_s);
        }
        events.extend(s.events);
    }
    let off = events.iter().find(|e| matches!(e.kind, EventKind::EngineStop { .. }));
    let top = events.iter().find(|e| matches!(e.kind, EventKind::Apogee { .. })).unwrap();
    println!("{:?} to {:?}\n{off:?} top {} end {}", speeds.first(), speeds.last(), top.time_s, w.time());
    assert!(!speeds.is_empty() && speeds.iter().all(|v| (v - 60.0).abs() < 7.0)
        && (speeds[speeds.len() - 1] - 60.0).abs() < 2.0);
    assert!(off.is_some() && (w.time() - top.time_s - 2.0).abs() < 0.2);
    // Stages wait for it too, and mistakes are said before the start.
    let mut w = on_pad(rocket(&c, TWO), "if since_burnout > 4\n  stage\nend").unwrap();
    w.autopilot.staging = false;
    let (_, seen) = to_end(w);
    let at = |f: fn(&EventKind) -> bool| seen.iter().find(|e| f(&e.kind)).unwrap().time_s;
    let wait = at(|k| matches!(k, EventKind::Separation { .. })) - at(|k| matches!(k, EventKind::Burnout { .. }));
    println!("dropped {wait} s after burnout");
    assert!((wait - 4.0).abs() < 0.05);
    assert!(on_pad(rocket(&c, TWO), "stage now").err().unwrap().contains("line 1"));
}
