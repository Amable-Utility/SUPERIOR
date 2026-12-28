//! Hills: gentle, the same every time, and solid.

use superior_core::drone::{Drone, Flight, Loading, Mode, Order, Phase, Sticks};
use superior_core::environment::Environment;
use superior_core::land::{Grid, HIGHEST, Land, Mound};
use superior_core::rocket::{Build, Catalog};
use superior_core::sea::Sea;
use superior_core::world::{Command, EventKind, LaunchPad, World};

const SITE: (f64, f64, f64) = (32.940664, -106.921705, 1401.0);

fn desert() -> Environment {
    let mut e = Environment::earth("calm", SITE.2).unwrap();
    e.land = Land::around(&e.planet, SITE.0, SITE.1, SITE.2, "desert_soil");
    e
}

#[test]
fn the_land_is_level_at_the_site_and_never_steep() {
    let planet = desert().planet;
    assert!(Land::around(&planet, 28.6, -80.6, 3.0, "coast").is_none());
    for (surface, lat, level) in [("desert_soil", 32.94, 1500.0), ("dry_lakebed", 42.98, 3300.0)] {
        let l = Land::around(&planet, lat, -106.9, 1300.0, surface).unwrap();
        let (mut top, mut steep) = (0.0_f64, 0.0_f64);
        for k in 0..60 {
            let a = f64::from(k) * 0.1047;
            let at = |d: f64| l.rise(d * a.cos(), d * a.sin());
            let mut last = at(0.0);
            for i in 1..1600 {
                let d = f64::from(i) * 10.0;
                let h = at(d);
                assert!(d > level || h < 1e-9, "{surface} is not level at {d} m");
                steep = steep.max((h - last).abs() / 10.0);
                top = top.max(h);
                last = h;
            }
            assert_eq!(last, 0.0, "{surface} does not end level");
        }
        assert!(top > 60.0 && top < HIGHEST, "{surface}: highest {top} m");
        assert!(steep < 0.45, "{surface}: slope {steep}");
    }
}

#[test]
fn a_rocket_comes_down_on_the_hill_not_in_it() {
    let text = format!("{}/../assets/builds/two_step.json", env!("CARGO_MANIFEST_DIR"));
    let build = Build::from_json(&std::fs::read_to_string(text).unwrap()).unwrap();
    let mut seen = 0;
    for azimuth_deg in [0.0, 60.0, 130.0, 200.0, 280.0] {
        let e = desert();
        let pad = LaunchPad {
            latitude_deg: SITE.0,
            longitude_deg: SITE.1,
            rail_length_m: 9.8,
            elevation_deg: 72.0,
            azimuth_deg,
        };
        let mut w = World::new(Catalog::bundled().assemble(&build).unwrap(), e.clone(), pad);
        w.sync_in(&[superior_core::world::Command::Ignite]);
        while !w.finished() && w.time() < 4000.0 {
            w.step();
        }
        for b in w.sync_out().bodies.iter().filter(|b| b.down) {
            let (height, rise) =
                (e.planet.locate(b.position_planet_m).0 - SITE.2, e.rise(b.position_planet_m));
            // The tail of the complete rocket can be a few metres off the ground when it lies on its side.
            assert!((height - rise).abs() < 12.0, "azimuth {azimuth_deg}: at {height} m, ground at {rise} m");
            seen += usize::from(rise > 10.0);
        }
    }
    assert!(seen > 0, "none of them came down on a hill");
}

#[test]
fn the_drone_keeps_its_height_over_hills_and_lands_on_them() {
    let l = Loading { battery: "long".into(), battery_at: [0.0, 0.01], cargo_kg: 0.0, cargo_at: [0.0, 0.0] };
    let e = desert();
    let land = e.land.unwrap();
    let mut f = Flight::new(Drone::new(&l).unwrap(), e, SITE.0, SITE.1);
    let stick = |throttle, pitch| Sticks { throttle, yaw: 0.0, pitch, roll: 0.0 };
    f.order(Order::TakeOff);
    f.run(6.0, stick(0.0, 0.0), Mode::Steady);
    // Higher than any hill, then north until the ground below is well above the start.
    f.run(60.0, stick(1.0, 0.0), Mode::Steady);
    let top = f.look().height_m;
    let mut far = f.look();
    for _ in 0..600 {
        f.run(1.0, stick(0.0, 1.0), Mode::Steady);
        far = f.look();
        if land.rise(far.position.x, far.position.z) > 20.0 {
            break;
        }
    }
    assert!(land.rise(far.position.x, far.position.z) > 20.0, "no hill that way");
    assert!((far.height_m - top).abs() < 8.0, "it followed the ground: {top} to {} m", far.height_m);
    f.order(Order::Land);
    f.run(200.0, stick(0.0, 0.0), Mode::Steady);
    let down = f.look();
    let ground = land.rise(down.position.x, down.position.z);
    assert!(matches!(down.phase, Phase::Off | Phase::Idle), "{:?} {:?}", down.phase, down.events);
    assert!((down.height_m - ground).abs() < 0.05, "at {} m, ground at {ground} m", down.height_m);
}

/// A made-up island: sea in the west, a lake at sea level inland, and a wall 800 m high in the east.
fn island() -> Environment {
    let n = 101;
    let heights: Vec<f32> = (0..n * n)
        .map(|k| {
            let (r, c) = (k / n, k % n);
            match c {
                0..40 => 0.0,
                55..58 if (20..24).contains(&r) => 0.0,
                0..60 => 6.0,
                _ => 806.0,
            }
        })
        .collect();
    Grid::learn("island", 20_000.0, 100, 6.0, &heights).unwrap();
    let mut e = Environment::earth("calm", 6.0).unwrap();
    e.land = Land::measured(&e.planet, 22.0, -160.0, 6.0, "island", Mound::default());
    e.sea = Sea::measured(&e.planet, 22.0, -160.0, 6.0, "island", Mound::default());
    e
}

#[test]
fn measured_land_has_its_own_heights_and_shore() {
    let e = island();
    let land = e.land.unwrap();
    assert_eq!(land.rise(0.0, 0.0), 0.0);
    assert!((land.rise(4000.0, 300.0) - 800.0).abs() < 0.01);
    assert!((land.highest() - 800.0).abs() < 0.01);
    assert_eq!(land.rise(9_999.0, 0.0).round(), 0.0, "the edge joins the level planet");
    assert_eq!(land.rise(30_000.0, 0.0), 0.0);
    let (foot, c) = e.site(22.0, -160.0);
    let place = |east: f64, south: f64| foot + c.east * east - c.north * south;
    assert!(e.over_sea(place(-4000.0, 0.0)) && !e.over_sea(place(500.0, 0.0)));
    assert!((e.rise(place(-4000.0, 0.0)) + 6.0).abs() < 0.01, "the sea lies 6 m below the pad");
    // Low land that does not touch the sea stays land.
    assert!(!e.over_sea(place(1200.0, -5600.0)));
    assert!(Grid::learn("broken", 20_000.0, 100, 0.0, &[0.0; 5]).is_err());
}

#[test]
fn a_rocket_can_fly_into_a_mountain_on_its_way_up() {
    let text = format!("{}/../assets/builds/first_flight.json", env!("CARGO_MANIFEST_DIR"));
    let build = Build::from_json(&std::fs::read_to_string(text).unwrap()).unwrap();
    let e = island();
    let pad = LaunchPad {
        latitude_deg: 22.0,
        longitude_deg: -160.0,
        rail_length_m: 9.8,
        elevation_deg: 38.0,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(Catalog::bundled().assemble(&build).unwrap(), e, pad);
    w.sync_in(&[Command::Ignite]);
    let mut climb = 0.0;
    for _ in 0..240 * 120 {
        w.step();
        let s = w.sync_out();
        if s.events.iter().any(|e| matches!(e.kind, EventKind::Touchdown { .. })) {
            break;
        }
        climb = s.bodies[0].telemetry.map_or(climb, |t| t.climb_m_s);
    }
    let [east, _] = w.from_pad(0);
    println!("met the wall {east:.0} m out after {:.1} s, still climbing at {climb:.0} m/s", w.time());
    assert!(climb > 5.0 && (1750.0..2100.0).contains(&east));
}

#[test]
fn the_pad_can_stand_on_a_mound() {
    let mut e = island();
    let m = Mound { half: [70.0, 66.0], spread: 13.0, high: 8.0 };
    e.land = Land::measured(&e.planet, 22.0, -160.0, 14.0, "island", m);
    e.sea = Sea::measured(&e.planet, 22.0, -160.0, 14.0, "island", m);
    let land = e.land.unwrap();
    assert_eq!(land.rise(69.0, -65.0), 0.0);
    assert!((land.rise(76.5, 0.0) + 4.0).abs() < 1e-9, "half way down its side");
    assert!((land.rise(0.0, 200.0) + 8.0).abs() < 1e-9, "the yard");
    assert!((land.rise(4000.0, 300.0) - 792.0).abs() < 0.01);
    let (foot, c) = e.site(22.0, -160.0);
    let out = foot + c.east * 8.0 - c.east * 4000.0;
    assert!(e.over_sea(out) && (e.rise(out) + 14.0).abs() < 0.01, "the sea lies 14 m below the top");
}
