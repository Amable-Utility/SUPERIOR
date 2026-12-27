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
