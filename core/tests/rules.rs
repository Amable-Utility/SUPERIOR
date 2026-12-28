//! The player's own control rules, a start in the air, and roll thrusters.

use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::rules::{Act, Rule, Watch, When};
use superior_core::world::{AirStart, Command, Event, EventKind, LaunchPad, Program, Snapshot, World};

fn world(stages: &str, elevation_deg: f64, p: &Program) -> World {
    let r = Catalog::bundled().assemble(&Build::from_json(stages).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: 32.99,
        longitude_deg: -106.97,
        rail_length_m: 9.0,
        elevation_deg,
        azimuth_deg: 90.0,
    };
    let mut w = World::new(r, Environment::earth("calm", 1400.0).unwrap(), pad);
    w.program(p).unwrap();
    w.sync_in(&[Command::Ignite]);
    w
}

fn fly(mut w: World, step: f64, mut each: impl FnMut(&Snapshot)) -> (World, Vec<Event>) {
    let mut seen = vec![];
    while !w.finished() && w.time() < 1500.0 {
        w.run(step);
        let s = w.sync_out();
        each(&s);
        seen.extend(s.events);
    }
    (w, seen)
}

fn when(what: Watch, above: bool, value: f64) -> When {
    When { what, above, value }
}

fn rules(rules: Vec<Rule>) -> Program {
    Program { rules, ..Program::default() }
}

const SOLID: &str = include_str!("../../assets/builds/first_flight.json");
const HYBRID: &str = include_str!("../../assets/builds/hybrid_hauler.json");
const TWO: &str = include_str!("../../assets/builds/two_step.json");

#[test]
fn a_rule_acts_once_and_on_time() {
    let p = rules(vec![
        Rule { when: vec![when(Watch::SpeedMS, true, 100.0)], act: Act::Shutdown },
        Rule { when: vec![when(Watch::SinceTopS, true, 3.0)], act: Act::End },
    ]);
    let (w, seen) = fly(world(HYBRID, 86.0, &p), 0.1, |_| {});
    let fired: Vec<&Event> = seen.iter().filter(|e| matches!(e.kind, EventKind::Rule { .. })).collect();
    let top = seen.iter().find(|e| matches!(e.kind, EventKind::Apogee { .. })).unwrap();
    println!("{:?} {:?}", w.summary(), fired);
    assert_eq!(fired.len(), 2);
    // One step passes before the engine is off.
    assert!((100.0..100.5).contains(&w.summary().max_speed_m_s));
    assert!((fired[1].time_s - top.time_s - 3.0).abs() < 0.01);
    assert!(w.finished() && (w.time() - fired[1].time_s).abs() < 0.2);
}

#[test]
fn every_condition_has_to_hold() {
    let both = vec![when(Watch::HeightM, false, 500.0), when(Watch::ClimbMS, false, -1.0)];
    let p = Program {
        rules: vec![Rule { when: both, act: Act::DeployParachute }],
        parachutes_by_rule: true,
        ..Program::default()
    };
    let (_, seen) = fly(world(SOLID, 86.0, &p), 0.5, |_| {});
    let at =
        |f: fn(&EventKind) -> bool| seen.iter().filter(|e| f(&e.kind)).map(|e| e.time_s).collect::<Vec<_>>();
    let (top, chute) =
        (at(|k| matches!(k, EventKind::Apogee { .. })), at(|k| matches!(k, EventKind::Parachute { .. })));
    println!("{top:?} {chute:?}");
    assert_eq!(chute.len(), 1);
    assert!(chute[0] > top[0] + 3.0);
}

#[test]
fn stages_wait_for_the_rule() {
    let p = Program {
        rules: vec![Rule { when: vec![when(Watch::SinceBurnoutS, true, 4.0)], act: Act::Stage }],
        stages_by_rule: true,
        ..Program::default()
    };
    let (_, seen) = fly(world(TWO, 86.0, &p), 0.5, |_| {});
    let burnout = seen.iter().find(|e| matches!(e.kind, EventKind::Burnout { .. })).unwrap().time_s;
    let drop = seen.iter().find(|e| matches!(e.kind, EventKind::Separation { .. })).unwrap().time_s;
    println!("{burnout} {drop}");
    assert!((drop - burnout - 4.0).abs() < 0.01);
}

#[test]
fn the_throttle_keeps_a_speed() {
    let p =
        rules(vec![Rule { when: vec![when(Watch::SpeedMS, true, 60.0)], act: Act::HoldSpeed { m_s: 60.0 } }]);
    let mut all = vec![];
    let (w, _) = fly(
        world(&HYBRID.replacen("\"stack\":", "\"set_stage\": {\"dry_kg\": 230}, \"stack\":", 1), 90.0, &p),
        0.1,
        |s| {
            let b = &s.bodies[0];
            if let (true, Some(t)) = (b.engine_on, &b.telemetry) {
                all.push((s.time_s, t.speed_m_s, b.throttle));
            }
        },
    );
    println!("{:?}\n{:?}", all.iter().step_by(10).collect::<Vec<_>>(), w.summary());
    // Wherever the engine is not against its stop, the speed is right.
    let free = all.iter().skip_while(|a| a.1 < 59.0).skip(20).filter(|a| a.2 > 0.55 && a.2 < 0.99);
    assert!(free.clone().count() > 10);
    free.for_each(|a| assert!((a.1 - 60.0).abs() < 1.0, "{a:?}"));
}

#[test]
fn dropped_from_an_aircraft() {
    let start = Some(AirStart { height_m: 12_000.0, speed_m_s: 230.0 });
    let (ground, _) = fly(world(SOLID, 80.0, &Program::default()), 0.5, |_| {});
    let mut first = None;
    let (air, seen) = fly(world(SOLID, 80.0, &Program { start, ..Program::default() }), 0.5, |s| {
        if first.is_none() {
            first = s.bodies[0].telemetry.map(|t| t.height_m);
        }
    });
    println!("{first:?} {:?}\n{:?}", air.summary(), ground.summary());
    assert!((first.unwrap() - 12_150.0).abs() < 100.0);
    // Thin air and a flying start: much more height gained than from the ground.
    assert!(air.summary().apogee_m - 12_000.0 > 2.0 * ground.summary().apogee_m);
    assert!(!seen.iter().any(|e| matches!(e.kind, EventKind::RailExit { .. })));
}

#[test]
fn thrusters_turn_it_by_the_book() {
    let stack = SOLID
        .replacen("\"recovery_bay\",", "\"recovery_bay\", \"rcs_module\",", 1)
        .replace("\"on\": 3", "\"on\": 4");
    let p = rules(vec![Rule {
        when: vec![when(Watch::ClimbMS, false, 12.0), when(Watch::TimeS, true, 5.0)],
        act: Act::Spin { deg_s: 90.0 },
    }]);
    let (mut spins, mut mass) = (vec![], None);
    let w = world(&stack, 86.0, &p);
    let axial = {
        let r = w.rocket();
        let mut left = r.full_tanks();
        left[0] *= r.stages[0].engine.residual;
        r.mass(0..1, &left).axial
    };
    fly(w, 0.05, |s| {
        spins.push((s.time_s, s.bodies[0].telemetry.map_or(0.0, |t| t.spin_hz * 360.0)));
        mass = Some(s.bodies[0].mass_kg);
    });
    let first = spins.iter().position(|s| s.1 > 5.0).unwrap();
    let gain = (spins[first + 4].1 - spins[first].1) / (spins[first + 4].0 - spins[first].0);
    // Near the top of the flight, where the fins hardly hold the roll back. Two of eight nozzles of 3.085 N, 152 mm from the axis.
    let by_hand = (2.0 * 3.085 * 0.1524 / axial).to_degrees();
    let most = spins.iter().map(|s| s.1).fold(0.0, f64::max);
    println!("gains {gain} deg/s2, by hand {by_hand}; most {most}");
    assert!((gain / by_hand - 1.0).abs() < 0.1);
    assert!((most - 90.0).abs() < 3.0);
}
