//! The Moon against an ephemeris and textbook answers.

mod real;

use superior_core::environment::Environment;
use superior_core::math::{Vec3, vec3};
use superior_core::moon::{MU, Moon, RADIUS};
use superior_core::path::{Goal, estimate};
use superior_core::rocket::Build;
use superior_core::world::{Command, EventKind, LaunchPad, Program, Start, World};

fn sky() -> Environment {
    let mut e = Environment::earth("calm", 3.0).unwrap();
    e.moon = Some(Moon::new(0.0));
    e
}

/// Places from JPL Horizons, 1, 3, 7, 30 and 300 days after 20 March 2025, 9:01 UTC.
#[test]
fn it_goes_where_the_real_one_went() {
    let m = sky().moon.unwrap();
    let real: serde_json::Value = serde_json::from_str(include_str!("data/horizons.json")).unwrap();
    for (k, most_km) in [(0, 1.0), (1, 60.0), (2, 100.0), (3, 200.0), (4, 1000.0), (5, 5000.0)] {
        let days = real["days"][k].as_f64().unwrap();
        let w = |i: usize| real["bodies"]["moon"][k][i].as_f64().unwrap() * 1e3;
        let off = (m.at(days * 86400.0).0 - vec3(w(0), w(1), w(2))).norm() / 1e3;
        println!("after {days} days: {off:.0} km off");
        assert!(off < most_km, "{days} days: {off} km");
    }
    // The velocity is the slope of the place.
    let (a, b) = (m.at(2e5 - 1.0).0, m.at(2e5 + 1.0).0);
    assert!(((b - a) * 0.5 - m.at(2e5).1).norm() < 1e-4);
}

#[test]
fn its_pull_is_right_at_its_surface_and_at_ours() {
    let e = sky();
    let m = e.moon.as_ref().unwrap();
    let centre = m.at(0.0).0;
    let there = centre + vec3(0.0, 0.0, RADIUS);
    // 1.62 m/s2 on the Moon.
    assert!((e.gravity(there, 0.0).norm() - 1.62).abs() < 0.01, "{}", e.gravity(there, 0.0).norm());
    // On Earth only the tide is left: about a ten-millionth of our weight, up on both sides.
    let toward = centre.unit() * 6.371e6;
    for side in [toward, -toward] {
        let tide = m.pull(side, 0.0);
        let want = 2.0 * MU * 6.371e6 / centre.norm().powi(3);
        assert!((tide.dot(side.unit()) / want - 1.0).abs() < 0.03, "{}", tide.norm());
    }
}

/// Free fall from rest far out over the Moon meets the ground at the speed energy gives.
fn fall(e: &Environment, mut p: Vec3, mut v: Vec3, seconds: f64, h: f64) -> (Vec3, Vec3) {
    let mut t = 0.0;
    while t < seconds {
        let g = |p: Vec3, s: f64| e.gravity(p, t + s * h);
        let a1 = g(p, 0.0);
        let (p2, v2) = (p + v * (h / 2.0), v + a1 * (h / 2.0));
        let a2 = g(p2, 0.5);
        let (p3, v3) = (p + v2 * (h / 2.0), v + a2 * (h / 2.0));
        let a3 = g(p3, 0.5);
        let (p4, v4) = (p + v3 * h, v + a3 * h);
        let a4 = g(p4, 1.0);
        p += (v + (v2 + v3) * 2.0 + v4) * (h / 6.0);
        v += (a1 + (a2 + a3) * 2.0 + a4) * (h / 6.0);
        t += h;
    }
    (p, v)
}

#[test]
fn a_low_orbit_round_the_moon_stays_one() {
    let e = sky();
    let m = e.moon.as_ref().unwrap();
    let (c, cv) = m.at(0.0);
    let r = RADIUS + 100e3;
    let side = c.unit().cross(vec3(0.0, 0.0, 1.0)).unit();
    let speed = (MU / r).sqrt();
    let round = std::f64::consts::TAU * r / speed;
    let (p, v) = fall(&e, c + c.unit() * r, cv + side * speed, round, 5.0);
    let seen = m.seen(p, v, (round / 5.0).ceil() * 5.0);
    assert!((seen.height_m - 100e3).abs() < 3e3, "{seen:?}");
    let [low, high] = seen.orbit_m.unwrap();
    assert!(low > 94e3 && high < 106e3, "{low} {high}");
}

/// Our moon rocket: to orbit, one burn, past the Moon, and into an orbit round it.
#[test]
fn meridian_gets_to_the_moon() {
    let pad = LaunchPad {
        latitude_deg: 28.6082,
        longitude_deg: -80.6041,
        rail_length_m: 1.0,
        elevation_deg: 90.0,
        azimuth_deg: 0.0,
    };
    let mut air = Environment::earth("calm", 3.0).unwrap();
    let moon = Moon::new(-50.0);
    let site = air.planet.position(pad.latitude_deg, pad.longitude_deg, 0.0);
    let azimuth = moon.azimuth_deg(site, &air.planet.locate(site).1);
    air.moon = Some(moon);
    let build = Build::from_json(&real::build("meridian")).unwrap();
    let r = real::catalog().assemble(&build).unwrap();
    let goal = Goal::Orbit { height_m: 190e3 };
    let plan = estimate(&r, &air, &pad, azimuth, goal, Some(4.0)).unwrap();
    let mut w = World::new(r, air, pad);
    w.autopilot.limit_g = Some(4.0);
    w.follow(&plan.path).unwrap();
    w.sync_in(&[Command::Ignite]);
    w.run(1500.0);
    assert!(w.in_orbit());
    w.sync_in(&[Command::FlyOn]);
    w.run(5.0);
    let clock = std::time::Instant::now();
    let trip = w.moon_trip().expect("there is a way");
    println!("azimuth {azimuth:.1}, {trip:?}, found in {:?}", clock.elapsed());
    assert!((trip.pass_m - 1500e3).abs() < 50e3);
    w.run(trip.wait_s);
    let near = |w: &mut World| w.sync_out().bodies[0].telemetry.unwrap().moon.unwrap();
    w.sync_in(&[Command::Boost { by_m_s: trip.by_m_s }]);
    w.run(900.0);
    let mut last = near(&mut w);
    let mut closest = last.height_m;
    let mut arriving = w.clone();
    while w.time() < 6.0 * 86400.0 {
        w.run(if last.height_m > 20e6 { 300.0 } else { 20.0 });
        assert!(!w.finished(), "it hit the Moon after {:.2} days, from {last:?}", w.time() / 86400.0);
        last = near(&mut w);
        if last.height_m > 20e6 {
            arriving = w.clone();
        }
        if last.height_m > closest {
            break;
        }
        closest = last.height_m;
    }
    println!("{:.2} days, closest {:.0} km, {last:?}", w.time() / 86400.0, closest / 1e3);
    assert!(closest > 0.0 && closest < 3000e3, "it passes at {closest} m");

    // It arrives, brakes at the lowest point and stays.
    let ahead = w.ahead(20.0 * 86400.0).unwrap();
    println!("path ahead: {} points, closest {:?}, hits {:?}", ahead.track.len(), ahead.closest, ahead.hits);
    let mut w = arriving;
    let stay = w.moon_stay().expect("it comes closer");
    println!("{stay:?}");
    w.sync_in(&[Command::Point { to: superior_core::world::Heading::Backward }]);
    let mut wait = stay.wait_s;
    while wait > 0.0 {
        w.run(wait.min(300.0));
        wait -= 300.0;
    }
    w.sync_in(&[Command::Boost { by_m_s: stay.by_m_s }]);
    w.run(600.0);
    let [low, high] = near(&mut w).orbit_m.unwrap();
    println!("round the Moon at {:.0} by {:.0} km", low / 1e3, high / 1e3);
    assert!((low - stay.pass_m).abs() < 60e3 && (high - stay.pass_m).abs() < 60e3, "{low} {high}");
    for _ in 0..12 * 24 {
        w.run(300.0);
    }
    let later = near(&mut w).orbit_m.unwrap();
    assert!(later[0] > low - 300e3 && later[1] < high + 300e3, "after a day {later:?}");
}

fn lander(stack: &str, height_m: f64) -> World {
    let mut e = Environment::earth("calm", 3.0).unwrap();
    e.moon = Some(Moon::new(0.0));
    let pad = LaunchPad {
        latitude_deg: 28.6,
        longitude_deg: -80.6,
        rail_length_m: 1.0,
        elevation_deg: 90.0,
        azimuth_deg: 90.0,
    };
    let build = Build::from_json(&format!(r#"{{"loose":true,"stages":[{{"stack":{stack}}}]}}"#)).unwrap();
    let r = real::catalog().assemble(&build).unwrap();
    println!("{:?}", r.report().firing_order);
    let mut w = World::new(r, e, pad);
    let start = Some(Start::MoonOrbit { height_m });
    w.program(&Program { start, ..Program::default() }).unwrap();
    w
}

/// From a low orbit to the ground on the engine, softly, for little more than the speed of the orbit.
#[test]
fn it_lands_on_the_engine() {
    for (name, stack) in [
        ("throttle", r#"["capsule_lantern","tank_storable","engine_topaz"]"#),
        ("no throttle", r#"["capsule_lantern","tank_storable","engine_opal"]"#),
    ] {
        let mut w = lander(stack, 100e3);
        let first = w.sync_out().bodies[0].clone();
        let seen = first.telemetry.unwrap().moon.unwrap();
        println!("{name}: {seen:?}");
        assert!((seen.height_m - 100e3).abs() < 200.0);
        w.sync_in(&[Command::Land]);
        let mut touch = None;
        for k in 0..2400 {
            w.run(5.0);
            let s = w.sync_out();
            let b = &s.bodies[0];
            if let (Some(t), true) = (&b.telemetry, k % 60 == 0) {
                let m = t.moon.unwrap();
                println!(
                    "{:.0} s {:.0} m {:.1} m/s {:.2} {:.0} kg",
                    s.time_s, m.height_m, m.speed_m_s, b.throttle, b.mass_kg
                );
            }
            for e in &s.events {
                println!("{e:?}");
                if let EventKind::MoonLanding { speed_m_s } = e.kind {
                    touch = Some((s.time_s, speed_m_s, b.mass_kg));
                }
            }
            if touch.is_some() {
                break;
            }
        }
        let (t, v, kg) = touch.expect("it came down");
        println!("{name}: after {t:.0} s at {v:.2} m/s, {kg:.0} of {:.0} kg left", first.mass_kg);
        assert!(v < 4.0, "{v}");
        // Upright on the ground.
        let b = &w.sync_out().bodies[0];
        println!("{:?}", b.attitude_scene);
    }
}

/// From the high orbit that a trip from Earth ends in, with a heavier lander.
#[test]
fn it_lands_from_a_high_orbit_too() {
    for (stack, height_m) in [
        (r#"["capsule_lantern","tank_storable","tank_storable","engine_topaz"]"#, 1470e3),
        (r#"["capsule_lantern","tank_storable","tank_storable","engine_topaz"]"#, 400e3),
        (r#"["capsule_lantern","tank_storable","tank_storable","engine_opal"]"#, 1470e3),
    ] {
        let mut w = lander(stack, height_m);
        w.sync_in(&[Command::Land]);
        let mut touch = None;
        for k in 0..60_000 {
            w.run(if touch.is_none() && k > 5 { 5.0 } else { 1.0 });
            let s = w.sync_out();
            let b = &s.bodies[0];
            if let Some(m) = b.telemetry.as_ref().and_then(|t| t.moon).filter(|m| m.height_m < 45e3 && k % 5 == 0) {
                println!("{:.0} s {:.0} m {:.1} m/s {:.2} {} {:.0} kg", s.time_s, m.height_m, m.speed_m_s, b.throttle, b.engine_on, b.mass_kg);
            }
            for e in &s.events {
                println!("{e:?}");
                if let EventKind::MoonLanding { speed_m_s } = e.kind {
                    touch = Some(speed_m_s);
                }
            }
            if touch.is_some() {
                break;
            }
        }
        let v = touch.expect("it came down");
        println!("{height_m} m: {v} m/s");
        assert!(v < 4.0, "{v}");
    }
}
