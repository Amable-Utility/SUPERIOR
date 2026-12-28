//! Flying on in orbit, and fins that flutter. Checked against textbook formulas.

mod real;

use superior_core::atmosphere::Atmosphere;
use superior_core::environment::Environment;
use superior_core::path::{Goal, estimate};
use superior_core::rocket::{Build, Catalog, Fins, Rocket};
use superior_core::world::{Command, EventKind, Heading, LaunchPad, World};

fn rocket(id: &str) -> Rocket {
    real::catalog().assemble(&Build::from_json(&real::build(id)).unwrap()).unwrap()
}

/// The the moon rocket in a low orbit, with its third stage still attached.
fn in_orbit() -> World {
    let pad = LaunchPad {
        latitude_deg: 28.6082,
        longitude_deg: -80.6041,
        rail_length_m: 1.0,
        elevation_deg: 90.0,
        azimuth_deg: 0.0,
    };
    let air = Environment::earth("calm", 3.0).unwrap();
    let r = rocket("ref_moon");
    let plan = estimate(&r, &air, &pad, 72.0, Goal::Orbit { height_m: 185e3 }, Some(4.0)).unwrap();
    let mut w = World::new(r, air, pad);
    w.autopilot.limit_g = Some(4.0);
    w.follow(&plan.path).unwrap();
    w.sync_in(&[Command::Ignite]);
    w.run(1500.0);
    assert!(w.in_orbit() && w.finished());
    w.take_events();
    w
}

fn orbit(w: &mut World) -> [f64; 2] {
    w.sync_out().bodies[0].telemetry.unwrap().orbit_m
}

#[test]
fn flying_on_in_orbit_and_home_again() {
    let mut w = in_orbit();
    let start = orbit(&mut w);
    // Without the player's word nothing moves on.
    let t = w.time();
    w.run(10.0);
    assert_eq!(w.time(), t);

    // Long steps end up where short ones do.
    let mut short = w.clone();
    for x in [&mut w, &mut short] {
        x.sync_in(&[Command::FlyOn]);
        x.run(5.0);
        assert!(!x.finished());
    }
    let end = w.time() + 300.0;
    w.run(300.0);
    while short.time() < end - 1e-6 {
        short.step();
    }
    let far = |w: &mut World| w.sync_out().bodies[0].position_planet_m;
    let off = (far(&mut w) - far(&mut short)).norm();
    println!("long steps are {off:.2} m from short ones after 300 s and 2,340 km");
    assert!(off < 20.0);

    // Once around: the same orbit, but for the thin air and the bulge of the planet.
    w.run(5400.0);
    let later = orbit(&mut w);
    println!("{start:?} then {later:?}");
    assert!((later[0] - start[0]).abs() < 12e3 && (later[1] - start[1]).abs() < 12e3);

    // A burn of 100 m/s forward, against the formula for the size of an orbit.
    let s = w.sync_out().bodies[0].clone();
    let here = s.telemetry.unwrap();
    let mu = 3.986_004_418e14;
    let r = s.position_planet_m.norm();
    let half = 6_371e3 + (later[0] + later[1]) / 2.0;
    let v = (mu * (2.0 / r - 1.0 / half)).sqrt();
    let want = 1.0 / (2.0 / r - (v + 100.0) * (v + 100.0) / mu);
    w.sync_in(&[Command::Point { to: Heading::Forward }]);
    w.run(200.0);
    w.sync_in(&[Command::Boost { by_m_s: 100.0 }]);
    w.run(120.0);
    assert!(w.take_events().iter().any(|e| e.kind == EventKind::BoostEnd));
    let up = orbit(&mut w);
    println!(
        "at {:.0} km: {up:?}; mean height by hand {:.1} km",
        here.altitude_m / 1e3,
        (want - 6_371e3) / 1e3
    );
    assert!(((up[0] + up[1]) / 2.0 - (want - 6_371e3)).abs() < 12e3);

    // The third stage may be lit no more. Drop it, turn round and come down with the service module.
    w.sync_in(&[Command::Stage, Command::Point { to: Heading::Backward }]);
    w.run(200.0);
    w.sync_in(&[Command::Boost { by_m_s: 160.0 }]);
    w.run(300.0);
    let down = orbit(&mut w);
    println!("on the way down: {down:?}");
    assert!(down[0] < 80e3);
    while w.sync_out().bodies[0].stages[1] > 1 {
        w.sync_in(&[Command::Stage]);
        w.step();
    }
    let mut seen = vec![];
    for _ in 0..600 {
        w.run(20.0);
        seen.extend(w.take_events().into_iter().filter(|e| e.body == 0));
        if w.sync_out().bodies[0].down {
            break;
        }
    }
    println!("{seen:?}\n{:?}", w.summary());
    assert!(seen.iter().any(|e| e.kind == EventKind::Entry));
    // Checked by hand: two drogues and three mains hold up what is left, service module and propellant included.
    let end = w.sync_out().bodies[0].clone();
    let round = |d: f64| std::f64::consts::PI * d * d / 4.0;
    let canopies = 2.0 * 0.7 * round(5.03) + 3.0 * 0.75 * round(25.45);
    let by_hand = (2.0 * end.mass_kg * 9.8 / (1.225 * canopies)).sqrt();
    let hit = w.summary().touchdown_speed_m_s.unwrap();
    println!(
        "{:.0} kg, {:.0} kg of it propellant, lands at {hit:.2} m/s; by hand {by_hand:.2}",
        end.mass_kg, end.propellant_kg
    );
    assert!((hit / by_hand - 1.0).abs() < 0.05);
}

/// The same formula as printed in 1958, in pounds and inches, with its own rounded number.
#[test]
fn flutter_speed_follows_the_report() {
    let fins: Fins = serde_json::from_str(
        r#"{"count":3,"root_chord_m":0.254,"tip_chord_m":0.127,"span_m":0.1524,"sweep_length_m":0.1,"thickness_m":0.0047625}"#,
    )
    .unwrap();
    let fins = Fins { shear_pa: Some(26.2e9), ..fins };
    let air = Atmosphere::earth().at(3000.0);
    let (slender, taper, thin) = (6.0 * 6.0 / (6.0 * 7.5), 0.5, 0.1875_f64 / 7.5);
    let bottom = 39.3 * f64::powi(slender, 3) / (thin.powi(3) * (slender + 2.0)) * (taper + 1.0) / 2.0
        * air.pressure_pa
        / 101_325.0;
    let hand = air.speed_of_sound_m_s * (26.2e9 / 6894.757 / bottom).sqrt();
    let ours = fins.flutter_speed(&air).unwrap();
    println!("{ours:.1} m/s, by the report {hand:.1}");
    assert!((ours / hand - 1.0).abs() < 1e-3);
    // Hollow fins have no answer, and thicker plates hold longer.
    assert!(Fins { shear_pa: None, ..fins }.flutter_speed(&air).is_none());
    assert!(Fins { thickness: 0.006, ..fins }.flutter_speed(&air).unwrap() > ours);
}

/// What the ready-made rockets do is printed, not tuned.
#[test]
fn ready_made_rockets_and_their_flutter_speed() {
    for id in [
        "first_flight",
        "space_shot",
        "two_step",
        "hybrid_hauler",
        "ref_suborbital",
        "ref_moon",
        "lantern",
        "meridian",
        "tandem",
    ] {
        for s in rocket(id).report().firing_order {
            println!("{id} stage {}: {:?} m/s", s.stage, s.flutter_m_s.map(f64::round));
        }
    }
}
