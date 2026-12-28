//! Air brakes: their drag, and turning round where they were told to.

use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::rules::{Act, Rule, Watch, When};
use superior_core::world::{Command, LaunchPad, Program, World};

const PLATES: &str = r#"{"id":"own_brakes","name":"Brakes","kind":"brakes","wall_m":0.003,"material":"aluminum_7075","fits_m":0.3048,
 "brakes":{"count":4,"wide_m":0.12,"tall_m":0.12}}"#;

fn fly(act: Option<Act>, wind: &str) -> (f64, f64) {
    let mut c = Catalog::bundled();
    for m in c.keep_own(&[serde_json::from_str(PLATES).unwrap()]) {
        println!("{:?}", m.unwrap().facts);
    }
    let stages: serde_json::Value =
        serde_json::from_str(include_str!("../../assets/builds/first_flight.json")).unwrap();
    let mut b = stages["build"].clone();
    if b.is_null() {
        b = stages;
    }
    let host =
        b["stages"][0]["stack"].as_array().unwrap().iter().position(|p| p == "avionics_bay").unwrap_or(1);
    b["stages"][0]["surface"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({ "part": "own_brakes", "on": host, "offset_y_m": 0.02 }));
    let r = c.assemble(&Build::from_json(&b.to_string()).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: 32.99,
        longitude_deg: -106.97,
        rail_length_m: 9.0,
        elevation_deg: 86.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(r, Environment::earth(wind, 1400.0).unwrap(), pad);
    let when = |what, value| vec![When { what, above: true, value }];
    let rules = act.map(|act| Rule { when: when(Watch::TimeS, 0.1), act }).into_iter().collect();
    w.program(&Program { rules, ..Program::default() }).unwrap();
    w.sync_in(&[Command::Ignite]);
    let mut most = 0.0_f64;
    while w.summary().touchdown_speed_m_s.is_none() && w.time() < 600.0 {
        w.run(0.1);
        most = most.max(w.sync_out().bodies[0].brakes);
    }
    (w.summary().apogee_m, most)
}

#[test]
fn it_turns_round_where_it_was_told_to() {
    let (free, shut) = fly(None, "calm");
    let (least, open) = fly(Some(Act::Brakes { level: 1.0 }), "calm");
    println!("free {free:.0} m, open {least:.0} m");
    assert!(shut == 0.0 && open == 1.0 && least < 0.9 * free);
    for (wind, share) in [("calm", 0.95), ("calm", 0.85), ("light", 0.9)] {
        let want = free * share;
        let (top, _) = fly(Some(Act::TopAt { m: want }), wind);
        println!("{wind}: told {want:.0} m, turned round at {top:.1} m");
        assert!((top - want).abs() < 10.0);
    }
}

/// Air brakes before the fins in the list change nothing for the fins, and shut ones add only their weight.
#[test]
fn the_list_of_parts_keeps_its_fins() {
    let mut c = Catalog::bundled();
    c.keep_own(&[serde_json::from_str(PLATES).unwrap()]);
    let of = |surface: &str| {
        let b = format!(
            r#"{{"stages":[{{"stack":["nose_von_karman","avionics_bay","recovery_bay","engine_solid"],"surface":[{surface}]}}]}}"#
        );
        superior_core::effects::effects(&c.assemble(&Build::from_json(&b).unwrap()).unwrap(), 0.5)
    };
    let fins = r#"{"part":"fins_small","on":3,"offset_y_m":0.03}"#;
    let (plain, with) =
        (of(fins), of(&format!(r#"{{"part":"own_brakes","on":1,"offset_y_m":0.02}},{fins}"#)));
    assert_eq!(with.len(), plain.len() + 1);
    let sum = |l: &[superior_core::effects::Effect], f: fn(&superior_core::effects::Effect) -> f64| {
        l.iter().map(f).sum::<f64>()
    };
    assert!((sum(&with, |e| e.cd) - sum(&plain, |e| e.cd)).abs() < 1e-9);
    assert!((sum(&with, |e| e.lift) - sum(&plain, |e| e.lift)).abs() < 1e-9);
    assert!((sum(&with, |e| e.mass_kg) - sum(&plain, |e| e.mass_kg) - 0.566).abs() < 0.01);
}
