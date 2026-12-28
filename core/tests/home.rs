//! Down on the engine, on Earth.

use superior_core::environment::Environment;
use superior_core::path::{End, Path};
use superior_core::rocket::{Build, Catalog};
use superior_core::rules::{Act, Rule, Watch, When};
use superior_core::world::{Command, EventKind, LaunchPad, Program, Start, World};

const HOPPER: &str =
    r#"{"stages":[{"stack":["capsule_lantern","tank_storable","engine_jasper"],"surface":[]}],"loose":true}"#;
const ON_LEGS: &str = r#"{"stages":[{"stack":["capsule_lantern","tank_storable","engine_jasper"],
 "surface":[{"part":"own_legs","on":1,"offset_y_m":0.05}]}],"loose":true}"#;

/// Folding legs under the tank: feet 2.6 m out from the body.
const LEGS: &str = r#"{"id":"own_legs","name":"Legs","kind":"legs","wall_m":0.004,"material":"aluminum_7075","fits_m":3.2,
 "legs":{"count":4,"reach_m":1.6,"drop_m":2.0,"brace_m":1.0,"tube_m":0.16,"pad_m":0.6,"stroke_m":0.3,"folds":true}}"#;

fn catalog() -> Catalog {
    let mut c = Catalog::bundled();
    let made = c.keep_own(&[serde_json::from_str(LEGS).unwrap()]);
    assert!(made[0].is_ok());
    c
}

fn drop_in(
    stack: &str,
    wind: &str,
    height_m: f64,
    speed_m_s: f64,
    lean: f64,
) -> (World, Vec<EventKind>, f64) {
    let r = catalog().assemble(&Build::from_json(stack).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: 28.6,
        longitude_deg: -80.6,
        rail_length_m: 9.0,
        elevation_deg: 90.0 - lean,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(r, Environment::earth(wind, 0.0).unwrap(), pad);
    let rule = Rule { when: vec![When { what: Watch::TimeS, above: true, value: 0.02 }], act: Act::Land };
    let start = Some(Start::Air { height_m, speed_m_s });
    w.program(&Program { rules: vec![rule], start, ..Program::default() }).unwrap();
    w.sync_in(&[Command::Ignite]);
    let mut seen = vec![];
    let mut most = 0.0_f64;
    while !w.finished() && w.time() < 400.0 {
        w.run(0.25);
        let s = w.sync_out();
        if let Some(t) = &s.bodies[0].telemetry {
            most = most.max(-t.climb_m_s);
        }
        seen.extend(s.events.into_iter().filter(|e| e.body == 0).map(|e| e.kind));
    }
    (w, seen, most)
}

#[test]
fn it_sets_down_softly_and_stays_upright() {
    for (stack, wind, height, speed, lean) in [HOPPER, ON_LEGS].into_iter().flat_map(|s| {
        [
            ("calm", 60.0, 0.0, 0.0),
            ("calm", 1000.0, 0.0, 0.0),
            ("light", 400.0, 30.0, 8.0),
            ("light", 3000.0, 0.0, 5.0),
            ("jet_stream", 800.0, 0.0, 0.0),
        ]
        .map(|(a, b, c, d)| (s, a, b, c, d))
    }) {
        let (mut w, seen, most) = drop_in(stack, wind, height, speed, lean);
        let s = w.sync_out();
        let l = s.bodies[0].landing.as_ref().expect("it touched the ground");
        let up = l.pieces[0].attitude.rotate(superior_core::math::vec3(0.0, 1.0, 0.0)).y;
        let hit = w.summary().touchdown_speed_m_s.unwrap();
        println!(
            "{wind} {height} m, {:.0} kg: {hit:.2} m/s after {:.0} s, at most {most:.0} m/s, upright {up:.3}, {} broken",
            s.bodies[0].mass_kg,
            w.time(),
            l.joints.iter().filter(|j| j.broke).count()
        );
        assert!(hit < 2.5 && up > 0.99 && l.joints.iter().all(|j| !j.broke), "{seen:?}");
    }
}

/// An engine that cannot push gently enough, or cannot swivel, says so and changes nothing.
#[test]
fn it_says_when_it_cannot() {
    let fixed = r#"{"stages":[{"stack":["capsule_lantern","tank_storable","engine_topaz"],"surface":[]}],"loose":true}"#;
    let (_, seen, _) = drop_in(fixed, "calm", 100.0, 0.0, 0.0);
    assert!(seen.iter().any(|k| matches!(k, EventKind::NoLanding)), "{seen:?}");
}

/// The part maker says how heavy a rocket the feet can catch. The rocket above weighs 4.2 t with these legs.
#[test]
fn legs_hold_what_the_maker_promises() {
    let soft = |tube: f64| {
        let mut s: superior_core::maker::Sketch = serde_json::from_str(LEGS).unwrap();
        s.legs.as_mut().unwrap().tube_m = tube;
        let made = Catalog::bundled().make(&s).unwrap().facts;
        (made.soft_kg.unwrap(), made.foot_n.unwrap(), made.weight_kg)
    };
    let (thin, thick) = (soft(0.12), soft(0.16));
    println!("{thin:?} {thick:?}");
    assert!(thin.0 < 4200.0 && thick.0 > 4200.0);
    // By hand: the brace, 3.4 m long, bows out at pi^2 E I / b^2, and presses with F b / h.
    let moment = core::f64::consts::PI / 64.0 * (0.16_f64.powi(4) - 0.152_f64.powi(4));
    let b = (1.6_f64 * 1.6 + 3.0 * 3.0).sqrt();
    let by_hand = core::f64::consts::PI.powi(2) * 71.7e9 * moment / (b * b) / b;
    assert!((by_hand / thick.1 - 1.0).abs() < 1e-3, "{by_hand}");
}

/// The lower stage throws a small rocket up, turns back and stands on its legs again. The small one goes its own way.
#[test]
fn a_dropped_stage_comes_back() {
    const BUILD: &str = r#"{"loose":true,"stages":[
      {"stack":["nose_von_karman","avionics_bay","recovery_bay","engine_solid"],"surface":[{"part":"fins_small","on":3,"offset_y_m":0.03}]},
      {"stack":["interstage","tank_storable","engine_jasper"],"surface":[{"part":"own_legs","on":1,"offset_y_m":0.05}]}]}"#;
    for (wind, drop_at, back) in
        [("calm", 500.0, true), ("light", 500.0, true), ("light", 1500.0, true), ("calm", 500.0, false)]
    {
        let r = catalog().assemble(&Build::from_json(BUILD).unwrap()).unwrap();
        let pad = LaunchPad {
            latitude_deg: 28.6,
            longitude_deg: -80.6,
            rail_length_m: 9.0,
            elevation_deg: 90.0,
            azimuth_deg: 90.0,
        };
        let mut w = World::new(r, Environment::earth(wind, 0.0).unwrap(), pad);
        let when = |what, value| vec![When { what, above: true, value }];
        // A wide body without fins on its tail, and with some up front: past 70 m/s the engine cannot hold it in a wind.
        let rules = vec![
            Rule { when: when(Watch::SpeedMS, 45.0), act: Act::HoldSpeed { m_s: 45.0 } },
            Rule { when: when(Watch::HeightM, drop_at), act: Act::Stage },
        ];
        w.program(&Program { rules, stages_by_rule: true, stages_return: back, ..Program::default() })
            .unwrap();
        let points = vec![[0.0, 0.0], [20.0, 1000.0], [200.0, 4000.0]];
        w.follow(&Path { azimuth_deg: 90.0, points, end: End::Coast, stop_speed_m_s: None }).unwrap();
        w.sync_in(&[Command::Ignite]);
        let mut seen = vec![];
        while !w.finished() && w.time() < 900.0 {
            w.run(0.25);
            seen.extend(w.sync_out().events);
        }
        let speed = |body| {
            seen.iter().find_map(|e| match e.kind {
                EventKind::Touchdown { speed_m_s, .. } if e.body == body => Some(speed_m_s),
                _ => None,
            })
        };
        let s = w.sync_out();
        let up = s.bodies[1].attitude_scene.rotate(superior_core::math::vec3(0.0, 1.0, 0.0)).y;
        let broke = s.bodies[1].landing.as_ref().map_or(0, |l| l.joints.iter().filter(|j| j.broke).count());
        println!(
            "{wind} {drop_at}: top {:.0} m, booster {:?} m/s, upright {up:.3}, broke {broke}, rocket {:?} m/s",
            w.summary().apogee_m,
            speed(1),
            speed(0)
        );
        let stands = speed(1).is_some_and(|v| v < 2.5) && up > 0.99 && broke == 0;
        assert_eq!(stands, back);
        assert!(speed(0).unwrap() < 9.0);
    }
}

/// Two side boosters stop with propellant to spare, drop off, and stand on their legs. The rocket flies on.
#[test]
fn side_boosters_come_back() {
    const BUILD: &str = r#"{"loose":true,"stages":[{"stack":["capsule_lantern","tank_storable","engine_jasper"]}],
      "sides":[{"stack":["capsule_lantern","tank_storable","engine_jasper"],"count":2,
        "surface":[{"part":"own_legs","on":1,"offset_y_m":0.05}]}]}"#;
    for (wind, keeps) in [("calm", 0.6), ("light", 0.6), ("calm", 0.0)] {
        let r = catalog().assemble(&Build::from_json(BUILD).unwrap()).unwrap();
        let pad = LaunchPad {
            latitude_deg: 28.6,
            longitude_deg: -80.6,
            rail_length_m: 9.0,
            elevation_deg: 90.0,
            azimuth_deg: 90.0,
        };
        let mut w = World::new(r, Environment::earth(wind, 0.0).unwrap(), pad);
        w.program(&Program { stages_return: true, sides_keep: keeps, ..Program::default() }).unwrap();
        let points = vec![[0.0, 0.0], [20.0, 1000.0], [200.0, 4000.0]];
        w.follow(&Path { azimuth_deg: 90.0, points, end: End::Coast, stop_speed_m_s: None }).unwrap();
        w.sync_in(&[Command::Ignite]);
        let mut seen = vec![];
        while !w.finished() && w.time() < 900.0 {
            w.run(0.25);
            seen.extend(w.sync_out().events);
        }
        let s = w.sync_out();
        for body in [1, 2] {
            let speed = seen.iter().find_map(|e| match e.kind {
                EventKind::Touchdown { speed_m_s, .. } if e.body == body => Some(speed_m_s),
                _ => None,
            });
            let up = s.bodies[body].attitude_scene.rotate(superior_core::math::vec3(0.0, 1.0, 0.0)).y;
            let l = s.bodies[body].landing.as_ref();
            let broke = l.map_or(0, |l| l.joints.iter().filter(|j| j.broke).count());
            println!(
                "{wind} {keeps}, booster {body}: {speed:?} m/s, upright {up:.3}, broke {broke}, {:.0} kg left, top {:.0} m, {:.0} s",
                s.bodies[body].propellant_kg,
                w.summary().apogee_m,
                w.time()
            );
            let stands = speed.is_some_and(|v| v < 2.5) && up > 0.99 && broke == 0;
            assert_eq!(stands, keeps > 0.0, "{seen:?}");
        }
    }
}
