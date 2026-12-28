//! Joints and crashes against textbook answers and plain common sense.

mod real;

use superior_core::breakup::{Contact, How, Joint, Piece, Rig, Solid, Strength, Wreck, depth};
use superior_core::environment::Environment;
use superior_core::math::{Quat, Vec3, vec3};
use superior_core::rocket::{Build, Rocket};
use superior_core::world::{BodyView, Command, EventKind, LaunchPad, World};

const DT: f64 = 1.0 / 240.0;

fn close(got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "got {got}, want {want}");
}
fn rocket(id: &str) -> Rocket {
    real::catalog().assemble(&Build::from_json(&real::build(id)).unwrap()).unwrap()
}
fn tick(w: &mut Wreck) {
    w.tick(DT, &[], Vec3::ZERO, 1.2, &[]);
}
/// Drop the top stages of a build with a little propellant left.
fn drop(r: &Rocket, stages: usize, speed: f64, lean_deg: f64) -> Wreck {
    let left: Vec<f64> = r.full_tanks().iter().map(|k| k * 0.01).collect();
    let rig = r.rig(0..stages, &left).rig;
    let lean = Quat::about_z(lean_deg.to_radians());
    let mut w = Wreck::new(rig, Vec3::ZERO, vec3(0.0, -speed, 0.0), lean, Vec3::ZERO);
    w.clear_ground();
    let mut most = w.energy();
    let mut t = 0.0;
    while !w.at_rest() {
        let (before, height) = (w.energy(), w.mass() * 9.80665);
        tick(&mut w);
        t += DT;
        most = most.max(before);
        // Falling over is all that may add to it: at most its own weight times its length.
        assert!(w.energy() < most + height * r.length && w.energy().is_finite());
        assert!(t < 60.0, "it never comes to rest");
    }
    w
}

/// Two balls on a stick, dropped on one end.
fn pair(holds: f64) -> Rig {
    let ball = |mass: f64, y: f64, contacts: Vec<Contact>| Piece {
        mass,
        at: vec3(0.0, y, 0.0),
        turning: [vec3(0.01, 0.0, 0.0), vec3(0.0, 0.01, 0.0), vec3(0.0, 0.0, 0.01)],
        area: 0.0,
        contacts,
        barrel: None,
        hull: None,
    };
    Rig {
        pieces: vec![
            ball(3.0, 1.0, vec![Contact::springy(vec3(0.0, 1.1, 0.0), 1e5)]),
            ball(1.0, 0.0, vec![Contact::springy(Vec3::ZERO, 1e5)]),
        ],
        joints: vec![Joint {
            name: "stick".into(),
            parent: 0,
            child: 1,
            at: vec3(0.0, 0.5, 0.0),
            axis: vec3(0.0, -1.0, 0.0),
            weak: vec3(1.0, 0.0, 0.0),
            holds: Strength {
                pull_n: holds,
                push_n: holds,
                side_n: holds,
                bend_nm: [holds; 2],
                twist_nm: holds,
            },
        }],
    }
}

/// A mass on a spring that lands at v feels at most v sqrt(k m), less what the damping takes, and the joint
/// carries the share of the mass above it.
#[test]
fn the_load_on_a_joint_is_what_physics_says() {
    let mut w = Wreck::new(pair(1e9), Vec3::ZERO, vec3(0.0, -4.0, 0.0), Quat::IDENTITY, Vec3::ZERO);
    for _ in 0..24 {
        tick(&mut w);
    }
    let s = w.strains()[0];
    let undamped = 4.0 * libm::sqrt(1e5 * 4.0) * 3.0 / 4.0;
    assert_eq!(s.how, How::Push);
    assert!((0.7..1.0).contains(&(s.load / undamped)), "{} of {undamped}", s.load);
    close(s.share, s.load / 1e9, 1e-9);
    // A joint just weaker than that breaks, one just stronger holds.
    for (holds, breaks) in [(s.load * 0.98, 1), (s.load * 1.02, 0)] {
        let mut w = Wreck::new(pair(holds), Vec3::ZERO, vec3(0.0, -4.0, 0.0), Quat::IDENTITY, Vec3::ZERO);
        (0..24).for_each(|_| tick(&mut w));
        assert_eq!(w.breaks().len(), breaks);
    }
}

#[test]
fn breaking_apart_keeps_the_momentum() {
    let r = rocket("ref_suborbital");
    let rig = r.rig(0..2, &[0.0, 500.0]).rig;
    let joints = rig.joints.len();
    let mut w =
        Wreck::new(rig, vec3(0.0, 500.0, 0.0), vec3(30.0, 5.0, 2.0), Quat::IDENTITY, vec3(0.4, 0.1, -0.3));
    let (p, e, m) = (w.momentum(), w.energy(), w.mass());
    (0..joints).for_each(|j| w.snap(j, How::Pull, 0.0));
    assert!((w.momentum() - p).norm() < 1e-9 * p.norm());
    close(w.energy(), e, 1e-9);
    close(w.mass(), m, 1e-12);
    assert!((1..=joints).all(|i| !w.together(0, i)));
}

/// Aluminium tubes of the oxidizer tank, by hand: strength x metal in the cut, with the seam's losses.
#[test]
fn a_seam_is_as_strong_as_its_metal() {
    let r = rocket("space_shot");
    let all = r.joint_report();
    assert_eq!(all.len(), r.sections.len() - 1, "every part hangs on another");
    let j = all.iter().find(|j| r.sections[j.above.index].name == "Fuel tank" && j.above.stage == 0);
    let tank = r.sections.iter().find(|s| s.name == "Fuel tank").unwrap();
    let metal = 310e6 * (0.0058 + 0.00028) / 1.92712;
    close(tank.wall.tears_n, metal, 0.01);
    if let Some(j) = j {
        assert!(j.holds.pull_n <= metal * 0.7 * 1.01);
        close(j.holds.bend_nm[0], j.holds.push_n * tank.radius / 2.0, 1e-9);
    }
    for j in &all {
        let h = j.holds;
        assert!(h.pull_n > 0.0 && h.push_n > 0.0 && h.side_n > 0.0 && h.twist_nm > 0.0);
        assert!(h.bend_nm[0] > 0.0 && h.bend_nm[1] >= h.bend_nm[0]);
    }
}

#[test]
fn faster_crashes_break_more() {
    let r = rocket("first_flight");
    let broken = |v: f64| drop(&r, 1, v, 5.0).breaks().len();
    assert_eq!(broken(5.0), 0, "it survives a landing under a parachute");
    let (medium, fast) = (broken(15.0), broken(200.0));
    assert!(0 < medium && medium < fast, "{medium} {fast}");
    // Soil has to be thrown aside, the harder the faster: only fast crashes shorten the parts by much.
    let shorter = |v: f64| {
        let w = drop(&r, 1, v, 5.0);
        (0..r.sections.len()).map(|i| w.crushed(i)[0]).sum::<f64>()
    };
    let (slow, fast) = (shorter(15.0), shorter(200.0));
    assert!(slow < 0.001 && fast > 0.1, "{slow} {fast}");
    // Joints that held were never overloaded, those that broke were.
    let w = drop(&r, 1, 15.0, 5.0);
    assert!(w.loads().iter().all(|l| l.broke == (l.load > l.limit)), "{:?}", w.loads());
}

#[test]
fn a_moon_rocket_folds_up_from_below() {
    let r = rocket("ref_moon");
    let w = drop(&r, 4, 100.0, 40.0);
    assert!(w.breaks().len() > 10);
    // Its own weight on the pad is nothing to it.
    assert!(drop(&r, 4, 0.5, 0.0).breaks().is_empty());
}

#[test]
fn solids_push_the_shortest_way_out() {
    let post = Solid::Round { x: 5.0, z: 0.0, low: 0.0, high: 3.0, low_radius: 1.0, high_radius: 1.0 };
    let (d, out) = depth(&[post], vec3(4.2, 1.0, 0.0)).unwrap();
    close(d, 0.2, 1e-9);
    assert!((out - vec3(-1.0, 0.0, 0.0)).norm() < 1e-9);
    assert!(depth(&[post], vec3(3.9, 1.0, 0.0)).is_none());
    let turn = 0.5_f64;
    let hut = Solid::Box { x: 0.0, z: 0.0, low: 0.0, high: 4.0, half_x: 2.0, half_z: 1.0, turn };
    // The end of its long side, turned like a model in the picture: x goes to (cos, -sin).
    let end = vec3(turn.cos() * 1.9, 1.0, -turn.sin() * 1.9);
    let (d, out) = depth(&[hut], end).unwrap();
    close(d, 0.1, 1e-9);
    assert!((out - vec3(turn.cos(), 0.0, -turn.sin())).norm() < 1e-9);
    assert!(depth(&[hut], vec3(0.0, 4.1, 0.0)).is_none());
    close(depth(&[hut], vec3(0.0, -0.3, 9.0)).unwrap().0, 0.3, 1e-9);
}

fn whole_flight(id: &str, parachutes: bool, elevation_deg: f64) -> (World, Vec<BodyView>, usize) {
    let pad = LaunchPad {
        latitude_deg: 32.94,
        longitude_deg: -106.92,
        rail_length_m: 9.8,
        elevation_deg,
        azimuth_deg: 40.0,
    };
    let mut w = World::new(rocket(id), Environment::earth("light", 1400.0).unwrap(), pad);
    w.autopilot.parachutes = parachutes;
    w.sync_in(&[Command::Ignite]);
    while !w.finished() && w.time() < 3000.0 {
        w.step();
    }
    assert!(w.finished(), "{id} never came to rest");
    let s = w.sync_out();
    let broke = s.events.iter().filter(|e| e.body == 0 && matches!(e.kind, EventKind::Broke { .. })).count();
    (w, s.bodies, broke)
}

/// Under its parachute a light rocket stays whole, a hard landing costs it something, a dive more.
/// Which joints give way depends on how it happens to lie, so three flights are added up.
#[test]
fn a_parachute_saves_the_rocket_and_a_dive_does_not() {
    for id in ["first_flight", "two_step", "space_shot", "hybrid_hauler"] {
        let (mut soft_sum, mut hard_sum) = (0, 0);
        for elevation in [84.0, 86.0, 88.0] {
            let (w, bodies, soft) = whole_flight(id, true, elevation);
            let speed = w.summary().touchdown_speed_m_s.unwrap();
            assert_eq!(bodies[0].landing.as_ref().unwrap().joints.iter().filter(|j| j.broke).count(), soft);
            // Seven metres of empty tanks fall over after the landing, and that may cost the longest one a joint.
            let may = usize::from(id == "space_shot");
            assert!(speed > 7.0 || soft <= may, "{id} at {speed} m/s");
            let (w, bodies, hard) = whole_flight(id, false, elevation);
            assert!(w.summary().touchdown_speed_m_s.unwrap() > 2.0 * speed);
            (soft_sum, hard_sum) = (soft_sum + soft, hard_sum + hard);
            // Everything lies on the ground, near where it hit.
            let l = bodies[0].landing.as_ref().unwrap();
            assert!(l.pieces.iter().all(|p| (p.position - bodies[0].position_scene_m).norm() < 1500.0));
        }
        assert!(hard_sum > soft_sum, "{id}: {hard_sum} after dives, {soft_sum} under a parachute");
    }
}

/// A dive folds the walls in, a parachute leaves them smooth, and every fold lies on the part it belongs to.
#[test]
fn a_dive_folds_the_walls() {
    let count = |parachute| {
        let (_, bodies, _) = whole_flight("first_flight", parachute, 86.0);
        let l = bodies[0].landing.as_ref().unwrap();
        for f in l.pieces.iter().flat_map(|p| &p.folds) {
            assert!(f.iter().all(|x| x.is_finite()) && f[2] > 0.0 && f[2] <= f[3] / 2.0 + 1e-3, "{f:?}");
        }
        println!("{:?}", l.pieces.iter().map(|p| (p.crushed_m, p.folds.len())).collect::<Vec<_>>());
        l.pieces.iter().map(|p| p.folds.len()).sum::<usize>()
    };
    let (soft, hard) = (count(true), count(false));
    println!("folds: {soft} under a parachute, {hard} after a dive");
    assert!(hard > soft && hard > 4);
}

/// Loose parts lie beside each other, not inside each other, and hitting each other makes no speed.
#[test]
fn loose_parts_do_not_lie_inside_each_other() {
    let r = rocket("first_flight");
    for (speed, lean) in [(60.0, 3.0), (155.0, 8.0), (155.0, 40.0), (30.0, 80.0)] {
        let w = drop(&r, 1, speed, lean);
        println!("{speed} m/s, {lean} deg: {:.0} mm into each other", w.overlap() * 1e3);
        assert!(w.overlap() < 0.25 * r.radius);
    }
}

/// A part made far too light by hand is blown about by the air, but never out of the world.
#[test]
fn a_part_of_one_gram_survives_a_crash_as_numbers() {
    let text = r#"{"schema":"superior/build@1","id":"x","name":"x","description":"","stages":[{"stack":["capsule_tandem"]},
        {"stack":["adapter_320_320","tandem_tank_fuel","tandem_tank_oxidizer","engine_quartz"],"set_weights":[{"on":0,"dry_kg":0.001}]},
        {"stack":["adapter_320_390","booster_onyx"]}]}"#;
    let r = superior_core::rocket::Catalog::bundled().assemble(&Build::from_json(text).unwrap()).unwrap();
    for (speed, lean) in [(130.0, 80.0), (130.0, 100.0), (60.0, 30.0)] {
        let mut w = Wreck::new(
            r.rig(0..3, &r.full_tanks()).rig,
            Vec3::ZERO,
            vec3(0.0, -speed / 2.0, speed),
            Quat::about_z(f64::to_radians(lean)),
            Vec3::ZERO,
        );
        w.clear_ground();
        for i in 0..1200 {
            tick(&mut w);
            assert!(w.energy().is_finite(), "{speed} m/s, {lean} deg: lost after {i} steps");
        }
    }
}

/// Not a check, only numbers to look at: `cargo test --test breakup how_hard -- --ignored --nocapture`.
#[test]
#[ignore]
fn how_hard_each_rocket_hits() {
    for id in ["first_flight", "two_step", "space_shot", "hybrid_hauler"] {
        for parachute in [true, false] {
            let (w, bodies, broke) = whole_flight(id, parachute, 86.0);
            let l = bodies[0].landing.as_ref().unwrap();
            let deep = l.pieces.iter().flat_map(|p| &p.folds).map(|f| f[2]).fold(0.0, f32::max);
            let short = l.pieces.iter().map(|p| p.crushed_m[0] + p.crushed_m[1]).fold(0.0, f64::max);
            for j in l.joints.iter().filter(|j| parachute && j.broke) {
                println!("  {j:?}");
            }
            println!(
                "{id}: {:.1} m/s, {broke} joints broke, {} folds, deepest {:.1} mm, most crushed {:.1} mm",
                w.summary().touchdown_speed_m_s.unwrap(),
                l.pieces.iter().map(|p| p.folds.len()).sum::<usize>(),
                deep * 1e3,
                short * 1e3
            );
        }
    }
}
