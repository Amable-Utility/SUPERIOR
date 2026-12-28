//! Side boosters and pods.

use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog, Rocket};
use superior_core::world::{Command, Event, EventKind, LaunchPad, World};

fn build(sides: &str) -> Build {
    let first: serde_json::Value =
        serde_json::from_str(include_str!("../../assets/builds/first_flight.json")).unwrap();
    let stages = first.get("stages").unwrap_or(&first["build"]["stages"]).to_string();
    Build::from_json(&format!(r#"{{"stages":{stages},"sides":[{sides}]}}"#)).unwrap()
}

/// The same rocket as the main one, beside it.
fn boosters(count: u32, extra: &str) -> Build {
    let one = &build("").stages[0].stack;
    let fins = r#"[{"part":"fins_small","on":3,"offset_y_m":0.03}]"#;
    let stack = serde_json::to_string(one).unwrap();
    build(&format!(r#"{{"stack":{stack},"surface":{fins},"count":{count}{extra}}}"#))
}

fn rocket(b: &Build) -> Rocket {
    Catalog::bundled().assemble(b).unwrap()
}

fn fly(r: Rocket) -> (World, Vec<Event>) {
    let pad = LaunchPad {
        latitude_deg: 32.99,
        longitude_deg: -106.97,
        rail_length_m: 9.0,
        elevation_deg: 86.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(r, Environment::earth("calm", 1400.0).unwrap(), pad);
    w.sync_in(&[Command::Ignite]);
    let mut seen = vec![];
    while !w.finished() && w.time() < 900.0 {
        w.run(1.0);
        seen.extend(w.take_events());
    }
    (w, seen)
}

#[test]
fn weights_and_push_add_up() {
    let (one, three) = (rocket(&build("")), rocket(&boosters(2, "")));
    let (a, b) = (one.report(), three.report());
    let side = &b.sides[0];
    let (f, g) = (&a.firing_order[0], &b.firing_order[0]);
    println!("{side:?}\n{f:?}\n{g:?}");
    assert!((g.ignition_mass_kg - f.ignition_mass_kg - 2.0 * side.mass_kg).abs() < 1e-9);
    assert!((b.volume.unwrap().total_kg - g.ignition_mass_kg).abs() < 1e-6);
    assert!((g.thrust_n - 3.0 * f.thrust_n).abs() < 1e-6);
    // Three equal motors burn together, so the speed gained is that of one rocket with the weights added.
    let ve = one.stages[0].engine.exhaust_speed();
    let burnt = 3.0 * f.propellant_kg * (1.0 - one.stages[0].engine.residual);
    let by_hand = ve * (g.ignition_mass_kg / (g.ignition_mass_kg - burnt)).ln();
    println!("{} m/s, by hand {by_hand}", b.ideal_delta_v_m_s);
    assert!((b.ideal_delta_v_m_s / by_hand - 1.0).abs() < 1e-6);
}

/// Boosters pushed out to a distance hold back turning as points of mass would.
#[test]
fn the_balance_follows_the_rule_of_parallel_axes() {
    let near = rocket(&boosters(4, ""));
    let far = rocket(&boosters(4, r#","gap_m":2.0"#));
    let (a, b) = [&near, &far].map(|r| r.mass(0..1, &r.full_tanks())).into();
    let m = near.sides[0].rocket.mass(0..1, &near.sides[0].rocket.full_tanks()).mass;
    let moved = far.sides[0].off.powi(2) - near.sides[0].off.powi(2);
    assert!((far.sides[0].off - near.sides[0].off - 2.0).abs() < 1e-12);
    assert!((b.axial - a.axial - 4.0 * m * moved).abs() < 1e-6 * b.axial);
    assert!((b.transverse - a.transverse - 2.0 * m * moved).abs() < 1e-6 * b.transverse);
    assert!((b.station - a.station).abs() < 1e-12 && (b.mass - a.mass).abs() < 1e-9);
}

#[test]
fn boosters_burn_drop_and_land() {
    let (alone, _) = fly(rocket(&build("")));
    let (w, seen) = fly(rocket(&boosters(2, "")));
    println!("alone {:?}\nwith {:?}\n{seen:?}", alone.summary(), w.summary());
    let when = |f: &dyn Fn(&EventKind) -> bool| seen.iter().find(|e| f(&e.kind)).map(|e| e.time_s);
    let out = when(&|k| matches!(k, EventKind::SideBurnout { .. })).unwrap();
    let away = when(&|k| matches!(k, EventKind::SidesAway { .. })).unwrap();
    assert!(away > out && away < out + 1.0);
    assert!(w.finished());
    // All three open their parachutes.
    let landed = seen.iter().filter(|e| matches!(e.kind, EventKind::Touchdown { .. }));
    let mut bodies: Vec<usize> = landed.map(|e| e.body).collect();
    bodies.sort_unstable();
    assert_eq!(bodies, [0, 1, 2]);
    // Three equal rockets side by side are pushed and held back three times as hard, so they fly as one does.
    let (a, b) = (alone.summary(), w.summary());
    for (one, three) in [
        (a.apogee_m, b.apogee_m),
        (a.max_speed_m_s, b.max_speed_m_s),
        (a.rail_exit_speed_m_s, b.rail_exit_speed_m_s),
    ] {
        assert!((three / one - 1.0).abs() < 0.01, "{one} {three}");
    }
    let mut together = w.rocket().clone();
    together.sides[0].attached = true;
    let margin = |r: &Rocket| r.report().firing_order[0].static_margin_cal;
    assert!((margin(&together) - margin(alone.rocket())).abs() < 1e-9);
}

#[test]
fn a_pod_stays_on_and_a_bad_set_is_refused() {
    let stack = &build("").stages[0].stack;
    let pod = format!(r#"{{"stack":["{}"],"count":3,"up_m":0.3}}"#, stack[0]);
    let (w, seen) = fly(rocket(&build(&pod)));
    println!("{:?}", w.summary());
    assert!(!seen.iter().any(|e| matches!(e.kind, EventKind::SideBurnout { .. })));
    // It only comes off when the rocket meets the ground.
    let away = seen.iter().find(|e| matches!(e.kind, EventKind::SidesAway { .. })).unwrap();
    assert!(away.time_s > w.summary().apogee_time_s);

    let c = Catalog::bundled();
    assert!(c.assemble(&boosters(1, "")).unwrap_err()[0].contains("2 to 8"));
    assert!(c.assemble(&boosters(8, "")).unwrap_err()[0].contains("no room"));
    assert!(c.assemble(&boosters(2, r#","up_m":9.0"#)).is_err());
}
