//! Parts made by the player against plain formulas and against the catalogue.

use core::f64::consts::PI;
use superior_core::environment::Environment;
use superior_core::maker::Sketch;
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, LaunchPad, World};

fn sketch(more: &str) -> Sketch {
    serde_json::from_str(&format!(r#"{{"id":"own_a","name":"Test","material":"aluminum_6061_t6",{more}}}"#))
        .unwrap()
}

#[track_caller]
fn close(got: f64, want: f64, share: f64) {
    assert!((got / want - 1.0).abs() < share, "{got} is not {want}");
}

#[test]
fn a_plain_tube_follows_the_formulas() {
    let c = Catalog::bundled();
    let m = c.make(&sketch(r#""kind":"tube","outline_m":[[0,0.5],[4,0.5]],"wall_m":0.002"#)).unwrap();
    let wall = PI * (0.25 - 0.498 * 0.498) * 4.0;
    close(m.facts.empty_m3, PI * 0.498 * 0.498 * 4.0, 1e-9);
    close(m.part["made_of"][0]["volume_m3"].as_f64().unwrap(), wall, 1e-9);
    close(m.facts.balance_m, 2.0, 1e-9);
    close(m.facts.weight_kg, m.facts.material_m3 * 2700.0, 1e-9);
    // 5 w L^4 / (384 E I), the textbook beam on two supports.
    let i = PI / 4.0 * (0.5_f64.powi(4) - 0.498_f64.powi(4));
    close(m.facts.bends_m, 5.0 * m.facts.weight_kg * 9.80665 / 4.0 * 256.0 / (384.0 * 68.9e9 * i), 1e-3);
}

#[test]
fn a_cone_weighs_what_its_skin_does() {
    let c = Catalog::bundled();
    let m = c.make(&sketch(r#""kind":"nose","outline_m":[[0,0],[2,0.5]],"wall_m":0.001"#)).unwrap();
    let skin = PI * 0.5 * (4.0_f64 + 0.25).sqrt() * 0.001;
    close(m.part["made_of"][0]["volume_m3"].as_f64().unwrap(), skin, 0.005);
    // The balance point of a cone's skin is a third of the way up.
    close(m.facts.balance_m, 2.0 / 3.0, 0.02);
}

/// The catalogue's fuel tank has published dimensions. The same outline must hold as much and weigh about the same.
#[test]
fn a_catalogue_tank_can_be_made_again() {
    let c = Catalog::bundled();
    let wall = 0.0031759; // 5.7974 L of metal around a tube 0.3048 m wide and 1.92712 m long
    let m = c
        .make(&sketch(&format!(
            r#""kind":"tank","holds":"alcohol","outline_m":[[0,0.1524],[1.92712,0.1524]],"wall_m":{wall}"#
        )))
        .unwrap();
    let (real, _) = c.weigh("tank_fuel").unwrap();
    println!(
        "{:.2} kg, catalogue {real:.2} kg; holds {:.4} m3, catalogue 0.1076",
        m.facts.weight_kg,
        m.part["tanks"][0]["volume_m3"].as_f64().unwrap()
    );
    close(m.facts.weight_kg, real, 0.12);
    close(m.part["tanks"][0]["volume_m3"].as_f64().unwrap(), 0.107558, 0.2);
}

/// An engine of the preset's own size must be the preset, and one twice as wide push four times as hard.
#[test]
fn engines_scale_with_their_nozzle() {
    let c = Catalog::bundled();
    let one = |d: f64| {
        let text = format!(
            r#""kind":"engine","outline_m":[[0,2],[3,2]],"wall_m":0.005,"engine":{{"like":"a7","exit_diameter_m":{d},"count":1}}"#
        );
        c.make(&sketch(&text)).unwrap()
    };
    let d = (0.44097_f64 * 4.0 / PI).sqrt();
    close(one(d).facts.thrust_vacuum_n.unwrap(), 394_680.85, 1e-5);
    close(one(2.0 * d).facts.thrust_vacuum_n.unwrap(), 4.0 * 394_680.85, 1e-5);
}

#[test]
fn nonsense_is_refused_in_plain_words() {
    let c = Catalog::bundled();
    for bad in [
        r#""kind":"tube","outline_m":[[0,0.5]],"wall_m":0.002"#,
        r#""kind":"tube","outline_m":[[0,0.5],[-1,0.5]],"wall_m":0.002"#,
        r#""kind":"tube","outline_m":[[0,0.5],[1,0.5]],"wall_m":0.6"#,
        r#""kind":"tank","holds":"glass","outline_m":[[0,0.5],[1,0.5]],"wall_m":0.002"#,
        r#""kind":"fins","wall_m":0.002"#,
        r#""kind":"recovery","chute_m":30,"outline_m":[[0,0.1],[0.3,0.1]],"wall_m":0.002"#,
        r#""kind":"engine","outline_m":[[0,0.5],[1,0.5]],"wall_m":0.002,"engine":{"like":"a7","exit_diameter_m":0.7,"count":9}"#,
    ] {
        let e = c.make(&sketch(bad)).err().unwrap();
        assert!(!e.contains("missing field"), "{e}");
    }
}

/// A rocket of nothing but own parts stands, flies and comes back under its own parachute.
#[test]
fn a_rocket_of_own_parts_flies() {
    let mut c = Catalog::bundled();
    let all: Vec<Sketch> = serde_json::from_str(
        r#"[
        {"id":"own_nose","name":"Nose","kind":"nose","material":"aluminum_6061_t6","wall_m":0.002,"smooth":true,"outline_m":[[0,0],[1.5,0.25]]},
        {"id":"own_bay","name":"Bay","kind":"recovery","material":"aluminum_6061_t6","wall_m":0.002,"chute_m":6,"outline_m":[[0,0.25],[1,0.25]]},
        {"id":"own_ox","name":"Oxygen","kind":"tank","material":"aluminum_6061_t6","wall_m":0.003,"holds":"liquid_oxygen","outline_m":[[0,0.25],[2,0.25]]},
        {"id":"own_fuel","name":"Fuel","kind":"tank","material":"aluminum_6061_t6","wall_m":0.003,"holds":"alcohol","outline_m":[[0,0.25],[2,0.25]]},
        {"id":"own_engine","name":"Engine","kind":"engine","material":"aluminum_6061_t6","wall_m":0.003,"outline_m":[[0,0.25],[1,0.25]],"engine":{"like":"liquid_lfe_14kn","exit_diameter_m":0.27,"count":1}},
        {"id":"own_fins","name":"Fins","kind":"fins","material":"aluminum_6061_t6","wall_m":0.005,"fits_m":0.5,"fins":{"count":4,"root_chord_m":0.9,"tip_chord_m":0.4,"span_m":0.5,"sweep_length_m":0.4}}
        ]"#,
    )
    .unwrap();
    for r in c.keep_own(&all) {
        let m = r.unwrap();
        println!("{} {:?}", m.part["id"], m.facts);
    }
    let build = Build::from_json(
        r#"{"stages":[{"stack":["own_nose","own_bay","own_ox","own_fuel","own_engine"],"surface":[{"part":"own_fins","on":4,"offset_y_m":0.02}]}]}"#,
    )
    .unwrap();
    let rocket = c.assemble(&build).unwrap();
    let report = rocket.report();
    println!("{:?}", report.firing_order);
    assert!(report.firing_order[0].twr > 1.5 && report.firing_order[0].static_margin_cal > 1.0);
    let pad = LaunchPad {
        latitude_deg: 32.94,
        longitude_deg: -106.92,
        rail_length_m: 9.8,
        elevation_deg: 86.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(rocket, Environment::earth("light", 1401.0).unwrap(), pad);
    w.sync_in(&[Command::Ignite]);
    while !w.finished() && w.time() < 4000.0 {
        w.step();
    }
    println!("{:?} after {:.0} s", w.summary(), w.time());
    assert!(w.finished() && w.summary().apogee_m > 5000.0);
    // Own parts can be taken away again.
    c.keep_own(&[]);
    assert!(c.assemble(&build).is_err());
}

/// A copy of a motor at its own size is that motor. Twice as wide: four times the push, eight times the impulse.
#[test]
fn motors_scale_with_their_volume() {
    let c = Catalog::bundled();
    for (like, d, long, n, kg, burns) in [
        ("solid_n2501", 0.098, 1.01, 3438.0, 8.699, 6.188),
        ("solid_m1850", 0.075, 0.923, 2394.0, 3.962, 4.1),
        ("solid_n3800", 0.098, 1.239, 4728.0, 8.449, 4.7),
        ("hybrid_5kn", 0.14, 1.3, 5215.5, 33.0, 14.25),
        ("electric_hall_1350w", 0.1, 0.1, 0.083, 5.0, 5.0 / 5.29e-6),
    ] {
        let one = |k: f64| {
            let text = format!(
                r#""kind":"engine","outline_m":[[0,0.4],[{},0.4]],"wall_m":0.002,"engine":{{"like":"{like}","exit_diameter_m":{},"count":1}}"#,
                long * k,
                d * k
            );
            c.make(&sketch(&text)).unwrap_or_else(|e| panic!("{like}: {e}")).facts
        };
        let (a, b) = (one(1.0), one(2.0));
        close(a.thrust_vacuum_n.unwrap(), n, 0.001);
        close(a.propellant_kg.unwrap(), kg, 1e-6);
        close(a.burns_s.unwrap(), burns, 0.001);
        close(b.thrust_vacuum_n.unwrap(), 4.0 * n, 0.001);
        close(b.propellant_kg.unwrap(), 8.0 * kg, 1e-6);
        close(b.burns_s.unwrap(), 2.0 * burns, 0.001);
    }
}

/// Every kind that holds something weighs its shell plus what it holds.
#[test]
fn parts_weigh_what_they_carry() {
    let c = Catalog::bundled();
    for kind in ["avionics", "payload", "rcs", "escape", "capsule"] {
        let one = |kg: f64| {
            let more = format!(
                r#""kind":"{kind}","outline_m":[[0,0.4],[1.5,0.9]],"wall_m":0.003,"chute_m":10,"crew":1,"shield_m":0.03,"load_kg":{kg}"#
            );
            c.make(&sketch(&more)).unwrap_or_else(|e| panic!("{kind}: {e}"))
        };
        close(one(200.0).facts.weight_kg - one(50.0).facts.weight_kg, 150.0, 1e-6);
        assert_eq!(one(5.0).part["category"], kind);
    }
    let w = c.make(&sketch(r#""kind":"wings","fits_m":1,"thick_m":0.2,"wall_m":0.002,"fins":{"count":4,"root_chord_m":2,"tip_chord_m":1,"span_m":2,"sweep_length_m":1}"#)).unwrap();
    close(w.facts.weight_kg, 2.0 * (2.0 * 3.0 * 0.002 + 2.0 * 0.196 * 0.002) * 2700.0, 1e-9);
    assert_eq!(w.part["fins"]["planar"], true);
}

/// With loose fitting, parts of any width join, the step stays in the outline and costs drag.
#[test]
fn loose_builds_join_any_width() {
    let c = Catalog::bundled();
    let stack = r#""stages":[{"stack":["nose_von_karman","recovery_bay","redstone_tank_fuel","redstone_tank_oxidizer","engine_a7"],"surface":[{"part":"fins_large","on":2,"offset_y_m":0.1}]}]"#;
    let tight = Build::from_json(&format!("{{{stack}}}")).unwrap();
    assert!(c.check(&tight).iter().any(|e| e.contains("different diameters")));
    assert!(c.check(&tight).iter().any(|e| e.contains("made for a different diameter")));
    let loose = Build::from_json(&format!(r#"{{"loose":true,{stack}}}"#)).unwrap();
    let r = c.assemble(&loose).unwrap();
    close(r.stages[0].fins[0].body_radius, 0.89, 1e-9);
    assert!(r.outline.windows(2).any(|w| w[1].1 - w[0].1 > 0.7 && w[1].0 - w[0].0 < 1e-5));
    // A flat face this wide pushes much harder than a pointed nose.
    println!("Cd at Mach 0.5: {}", r.drag_coefficient(&(0..1), 0.5));
    assert!(r.drag_coefficient(&(0..1), 0.5) > 0.6);
}

/// A motor from a test stand keeps its own weight and thrust curve, and several parachutes open where they are told to.
#[test]
fn a_measured_motor_and_three_parachutes() {
    let mut c = Catalog::bundled();
    let all: Vec<Sketch> = serde_json::from_str(
        r#"[
        {"id":"own_n","name":"Nose","kind":"nose","material":"abs_plastic","wall_m":0.002,"smooth":true,"outline_m":[[0,0],[0.3,0.03]]},
        {"id":"own_b","name":"Bay","kind":"recovery","material":"cardboard","wall_m":0.002,"chutes":[{"diameter_m":0.9,"cd":0.8,"at_m":80},{"diameter_m":0.3,"cd":0.8},{"diameter_m":0.4,"cd":1.5,"at_m":200,"kg":0.05}],"outline_m":[[0,0.03],[0.5,0.03]]},
        {"id":"own_e","name":"Motor","kind":"engine","material":"cardboard","wall_m":0.002,"outline_m":[[0,0.03],[0.4,0.03]],"engine":{"like":"solid_n2501","exit_diameter_m":0.038,"count":1,"motor":{"name":"T1","maker":"","diameter_m":0.038,"length_m":0.3,"propellant_kg":0.2,"loaded_kg":0.4,"curve":[[0.1,300],[1,300],[1.2,0]]}}},
        {"id":"own_f","name":"Fins","kind":"fins","material":"birch","wall_m":0.003,"fits_m":0.06,"fins":{"count":3,"root_chord_m":0.12,"tip_chord_m":0.06,"span_m":0.06,"sweep_length_m":0.05}}
        ]"#,
    )
    .unwrap();
    for r in c.keep_own(&all) {
        r.unwrap();
    }
    let build = Build::from_json(
        r#"{"stages":[{"stack":["own_n","own_b","own_e"],"surface":[{"part":"own_f","on":2,"offset_y_m":0.0}]}]}"#,
    )
    .unwrap();
    let rocket = c.assemble(&build).unwrap();
    let first = &rocket.report().firing_order[0];
    println!("{first:?}");
    // Straight lines by hand: 15 + 270 + 30 newton seconds.
    let engine = c.engine("own_e").unwrap();
    close(engine.thrust(0.55, 1.0, 0.0), 300.0, 1e-9);
    close(engine.thrust(1.1, 1.0, 101_325.0), 150.0, 1e-9);
    let pad = LaunchPad {
        latitude_deg: 32.94,
        longitude_deg: -106.92,
        rail_length_m: 2.0,
        elevation_deg: 88.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(rocket, Environment::earth("calm", 1401.0).unwrap(), pad);
    let full = w.sync_out().bodies[0].mass_kg;
    w.sync_in(&[Command::Ignite]);
    while w.time() < 2.0 {
        w.step();
    }
    close(full - w.sync_out().bodies[0].mass_kg, 0.2, 1e-6);
    while !w.finished() && w.time() < 400.0 {
        w.step();
    }
    println!("{:?} after {:.0} s", w.summary(), w.time());
    assert!(w.finished() && w.summary().apogee_m > 300.0);
    // The speed on the way down under all three: weight against drag. The body itself brakes a little too.
    let area = PI / 4.0 * (0.8 * 0.9 * 0.9 + 0.8 * 0.3 * 0.3 + 1.5 * 0.4 * 0.4);
    let hand = (2.0 * (full - 0.2) * 9.795 / (1.069 * area)).sqrt();
    close(w.summary().touchdown_speed_m_s.unwrap(), hand, 0.03);
    // An overhanging or empty motor is refused in words.
    for bad in ["\"length_m\":0.5", "\"propellant_kg\":0.5"] {
        let text = serde_json::to_string(&all[2]).unwrap();
        let key = bad.split(':').next().unwrap();
        let was = if key.contains("length") { "\"length_m\":0.3" } else { "\"propellant_kg\":0.2" };
        assert!(text.contains(was), "{text}");
        assert!(c.make(&serde_json::from_str::<Sketch>(&text.replace(was, bad)).unwrap()).is_err(), "{bad}");
    }
}
