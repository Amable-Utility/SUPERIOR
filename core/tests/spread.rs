//! Many flights of one rocket with small differences.

use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog, Rocket};
use superior_core::spread::{Quantity, Shape, Spread, Trial, bell, draw, fly};
use superior_core::world::{Command, LaunchPad, World};

fn rocket() -> Rocket {
    let path = format!("{}/../assets/builds/first_flight.json", env!("CARGO_MANIFEST_DIR"));
    let build = Build::from_json(&std::fs::read_to_string(path).unwrap()).unwrap();
    Catalog::bundled().assemble(&build).unwrap()
}

fn sky() -> Environment {
    Environment::earth("light", 1400.0).unwrap()
}

fn pad() -> LaunchPad {
    LaunchPad {
        latitude_deg: 32.99,
        longitude_deg: -106.97,
        rail_length_m: 12.0,
        elevation_deg: 86.0,
        azimuth_deg: 90.0,
    }
}

fn one(t: Trial) -> superior_core::spread::Outcome {
    fly(t.world(rocket(), sky(), pad()), t)
}

const ALL: [Quantity; 17] = [
    Quantity::WindSpeed,
    Quantity::WindTurnDeg,
    Quantity::AirDensity,
    Quantity::RailTiltDeg,
    Quantity::RailTurnDeg,
    Quantity::DryWeight,
    Quantity::BalanceM,
    Quantity::Drag,
    Quantity::Lift,
    Quantity::Thrust,
    Quantity::Impulse,
    Quantity::EngineLeanDeg,
    Quantity::FinTurnDeg,
    Quantity::StagingLateS,
    Quantity::ParachuteLateS,
    Quantity::ParachuteDrag,
    Quantity::ParachuteFails,
];

#[test]
fn bell_curve_matches_printed_tables() {
    for (share, x) in
        [(0.5, 0.0), (0.841_344_746, 1.0), (0.975, 1.959_964), (0.995, 2.575_829), (0.001, -3.090_232)]
    {
        assert!((bell(share) - x).abs() < 1e-6, "{share}: {}", bell(share));
    }
}

#[test]
fn draws_have_the_asked_spread_and_do_not_disturb_each_other() {
    let wind = Spread { what: Quantity::WindSpeed, shape: Shape::Normal, size: 0.2 };
    let drag = Spread { what: Quantity::Drag, shape: Shape::Even, size: 0.1 };
    let push = Spread { what: Quantity::Thrust, shape: Shape::LogNormal, size: 0.3 };
    let lone = draw(&[wind], 5, 200).unwrap();
    let all = draw(&[drag, wind, push], 5, 200).unwrap();
    assert!(lone.iter().zip(&all).all(|(a, b)| a.wind_speed == b.wind_speed));
    assert!(lone != draw(&[wind], 6, 200).unwrap());
    let stats = |v: Vec<f64>| {
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        (mean, (v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / v.len() as f64).sqrt())
    };
    // One draw from each two-hundredth of the range leaves almost nothing to luck.
    for (got, want) in [
        (stats(all.iter().map(|t| t.wind_speed).collect()), (1.0, 0.2)),
        (stats(all.iter().map(|t| t.drag).collect()), (1.0, 0.1 / 3.0_f64.sqrt())),
    ] {
        assert!((got.0 - want.0).abs() < 0.002 && (got.1 - want.1).abs() < 0.03 * want.1, "{got:?} {want:?}");
    }
    assert!(all.iter().all(|t| t.thrust > 0.0));
    let failed = draw(&[Spread { what: Quantity::ParachuteFails, shape: Shape::Even, size: 0.1 }], 5, 200);
    assert_eq!(failed.unwrap().iter().filter(|t| t.parachute_fails).count(), 20);
}

/// No spread at all is the ordinary flight, to the last digit.
#[test]
fn nothing_different_is_the_planned_flight() {
    let t = Trial::default();
    let ours = one(t);
    let mut w = World::new(rocket(), sky(), pad());
    w.sync_in(&[Command::Ignite]);
    while w.summary().touchdown_speed_m_s.is_none() {
        w.step();
    }
    assert_eq!(ours.apogee_m, w.summary().apogee_m);
    assert_eq!(Some(ours.places[0].speed_m_s), w.summary().touchdown_speed_m_s);
}

/// Each difference pushes the flight the way it must.
#[test]
fn every_difference_does_what_it_says() {
    let plan = one(Trial::default());
    let d = Trial::default();
    let up = |t: Trial| one(t).apogee_m - plan.apogee_m;
    assert!(up(Trial { drag: 1.1, ..d }) < -1.0);
    assert!(up(Trial { impulse: 1.05, ..d }) > 10.0);
    assert!(up(Trial { air_density: 0.95, ..d }) > 1.0);
    assert!(up(Trial { dry_weight: 1.05, ..d }).abs() > 1.0);
    let far = |t: Trial| {
        let p = one(t).places[0];
        (p.east_m, p.north_m)
    };
    let (e, n) = far(d);
    println!("planned: {e:.0} m east, {n:.0} m north, {:.0} m up in {:.0} s", plan.apogee_m, plan.time_s);
    let calm = far(Trial { wind_speed: 0.05, ..d });
    let turned = far(Trial { wind_turn_deg: 180.0, ..d });
    assert!((e - turned.0).hypot(n - turned.1) > 1.5 * (e - calm.0).hypot(n - calm.1));
    let fast = one(Trial { parachute_fails: true, ..d }).places[0].speed_m_s;
    assert!(fast > 3.0 * plan.places[0].speed_m_s, "{fast}");
    assert!(one(Trial { parachute_late_s: 5.0, ..d }).time_s < plan.time_s);
    let weak = one(Trial { parachute_drag: 0.5, ..d }).places[0].speed_m_s;
    assert!((weak / plan.places[0].speed_m_s - 2.0_f64.sqrt()).abs() < 0.05, "{weak}");
    let (le, ln) = far(Trial { engine_lean_deg: [0.5, 0.0], ..d });
    assert!((le - e).hypot(ln - n) > 5.0);
    let (te, tn) = far(Trial { rail_turn_deg: 90.0, ..d });
    assert!(te < e && tn < n, "a rail turned from east to south: {te} {tn}");
}

#[test]
fn all_differences_at_once() {
    let spreads = ALL.map(|what| Spread { what, shape: Shape::Normal, size: 0.02 });
    let start = std::time::Instant::now();
    let n = 24;
    let all: Vec<_> = draw(&spreads, 1, n).unwrap().into_iter().map(one).collect();
    println!("{n} flights in {:.2} s", start.elapsed().as_secs_f64());
    assert!(all.iter().all(|o| o.lifted && o.places.len() == 1 && o.apogee_m > 100.0));
    assert!(draw(&[Spread { what: Quantity::Drag, shape: Shape::Normal, size: 3.0 }], 1, 5).is_err());
}
