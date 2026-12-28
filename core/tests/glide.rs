//! A cloth wing takes the rocket back to the pad.

use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, EventKind, LaunchPad, Program, Start, World};

type Flown = (World, f64, f64, Vec<(f64, f64)>);

fn fly(wind: &str, start: Option<Start>, wing: bool) -> Flown {
    fly_from(wind, start, wing, 60.0, 0.0)
}

fn fly_from(wind: &str, start: Option<Start>, wing: bool, azimuth_deg: f64, ground: f64) -> Flown {
    let mut c = Catalog::bundled();
    let chute = if wing { r#"{"cd":1.0,"wing_m":[5.5,1.9]}"# } else { r#"{"cd":0.8,"diameter_m":3.6}"# };
    let bay = format!(
        r#"{{"id":"own_bay","name":"Bay","kind":"recovery","outline_m":[[0,0.1524],[0.7,0.1524]],"wall_m":0.002,
        "material":"aluminum_6061_t6","chute_m":1,"chutes":[{chute}]}}"#
    );
    let made = c.keep_own(&[serde_json::from_str(&bay).unwrap()]);
    assert!(made[0].is_ok(), "{:?}", made[0].as_ref().err());
    let build = r#"{"stages":[{"stack":["nose_von_karman","avionics_bay","own_bay","engine_solid"],
        "surface":[{"part":"fins_small","on":3,"offset_y_m":0.03}]}]}"#;
    let r = c.assemble(&Build::from_json(build).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: 33.0,
        longitude_deg: -107.0,
        rail_length_m: 9.0,
        elevation_deg: 87.0,
        azimuth_deg,
    };
    let mut w = World::new(r, Environment::earth(wind, ground).unwrap(), pad);
    w.program(&Program { start, ..Program::default() }).unwrap();
    w.sync_in(&[Command::Ignite]);
    let (mut speed, mut path) = (f64::NAN, vec![]);
    while !w.finished() && w.time() < 3000.0 {
        w.run(0.5);
        let s = w.sync_out();
        if let Some(t) = s.bodies[0].telemetry.as_ref().filter(|_| s.bodies[0].parachute.is_some()) {
            path.push((t.speed_m_s, -t.climb_m_s));
        }
        for e in s.events {
            if let EventKind::Touchdown { speed_m_s, .. } = e.kind {
                speed = speed_m_s;
            }
        }
    }
    let p = w.sync_out().bodies[0].position_scene_m;
    (w, speed, p.x.hypot(p.z), path)
}

#[test]
fn it_glides_home() {
    for wind in ["calm", "light"] {
        let (mut w, speed, away, path) = fly(wind, None, true);
        let (_, round, far, _) = fly(wind, None, false);
        println!(
            "{wind}: top {:.0} m, {away:.0} m from the pad at {speed:.1} m/s after {:.0} s; round: {far:.0} m at {round:.1} m/s; {:?}",
            w.summary().apogee_m,
            w.time(),
            path.iter().skip(20).step_by(path.len() / 12 + 1).collect::<Vec<_>>()
        );
        assert!(away < 50.0 && speed < 8.0, "{away} m, {speed} m/s");
        assert!(wind == "calm" || far > 10.0 * away);
        // By hand, in still air: lift and drag together carry the weight. The rocket's own drag comes on top of that.
        if wind == "calm" {
            let n = path.len() as f64 - 40.0;
            let mean = path[20..path.len() - 20].iter().map(|p| p.0).sum::<f64>() / n;
            let kg = w.sync_out().bodies[0].mass_kg;
            let [lift, drag] = superior_core::world::glide::factors([5.5, 1.9], 0.0);
            let by_hand = (2.0 * kg * 9.8 / (1.1 * 5.5 * 1.9 * lift.hypot(drag))).sqrt();
            println!("{mean:.1} m/s, by hand {by_hand:.1}");
            assert!((mean / by_hand - 1.0).abs() < 0.15);
        }
    }
}

#[test]
fn whichever_way_it_was_launched() {
    for azimuth in [0.0, 60.0, 130.0, 200.0, 290.0] {
        for wind in ["calm", "light"] {
            let (w, speed, away, _) = fly_from(wind, None, true, azimuth, 1400.0);
            println!("{azimuth} {wind}: {away:.0} m, {speed:.1} m/s, top {:.0} m", w.summary().apogee_m);
            assert!(away < 50.0 && speed < 8.0);
        }
    }
}
