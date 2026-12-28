//! What the crew feels: every push but gravity. The check is the motion itself: speed gained, less the pull of the Earth.

use superior_core::environment::Environment;
use superior_core::math::{Quat, Vec3, vec3};
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, LaunchPad, Snapshot, World};

const G: f64 = 9.80665;
/// Steps before and after the one looked at.
const N: usize = 2;
const SITE: (f64, f64, f64) = (32.940664, -106.921705, 1401.0);

fn ready(name: &str) -> World {
    let text = format!("{}/../assets/builds/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let build = Build::from_json(&std::fs::read_to_string(text).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: SITE.0,
        longitude_deg: SITE.1,
        rail_length_m: 9.8,
        elevation_deg: 90.0,
        azimuth_deg: 0.0,
    };
    let e = Environment::earth("calm", SITE.2).unwrap();
    World::new(Catalog::bundled().assemble(&build).unwrap(), e, pad)
}

/// Weight at that height over the site, in g, with the Earth's turning taken off.
fn weight(w: &World, height: f64) -> f64 {
    let e = &w.environment;
    let r = e.planet.position(SITE.0, SITE.1, SITE.2 + height);
    let s = e.spin();
    (e.planet.gravity(r) - s.cross(s.cross(r))).norm() / G
}

#[test]
fn on_the_pad_the_crew_feels_its_own_weight() {
    let mut w = ready("meridian");
    for _ in 0..240 {
        w.step();
    }
    let t = w.sync_out().bodies[0].telemetry.unwrap();
    let want = weight(&w, 0.0);
    assert!(want > 0.99 && want < 1.0 && (t.felt_g - want).abs() < 1e-4, "{} for {want}", t.felt_g);
}

/// Where the balance point is, fixed to the turning Earth.
fn balance(w: &World, s: &Snapshot) -> Vec3 {
    let c = w.environment.planet.locate(w.environment.planet.position(SITE.0, SITE.1, SITE.2)).1;
    let b = &s.bodies[0];
    let up_the_body = w.rocket().length - b.telemetry.unwrap().balance_m;
    let turned = Quat::from_axes(c.east, c.up, -c.north) * b.attitude_scene;
    b.position_planet_m + turned.rotate(vec3(0.0, up_the_body, 0.0))
}

#[test]
fn what_is_felt_is_the_motion_less_gravity() {
    // One with a small and a big parachute, one with side boosters: all of them push on the crew too.
    for name in ["first_flight", "tandem"] {
        let mut w = ready(name);
        w.sync_in(&[Command::Ignite]);
        let mut past: Vec<(Snapshot, Vec3)> = vec![];
        let (mut looked, mut worst, mut hung, mut floated) = (0, 0.0_f64, 0, 0);
        while !w.finished() && w.time() < 900.0 {
            w.step();
            let s = w.sync_out();
            if s.bodies[0].telemetry.is_none() || s.bodies[0].landing.is_some() {
                break;
            }
            let at = balance(&w, &s);
            past.push((s, at));
            if past.len() > 2 * N + 1 {
                past.remove(0);
            }
            let same = |s: &Snapshot| s.events.is_empty() && s.bodies[0].stages == past[0].0.bodies[0].stages;
            if past.len() < 2 * N + 1 || !past.iter().all(|(s, _)| same(s)) {
                continue;
            }
            let middle = &past[N].0;
            let h = (middle.time_s - past[0].0.time_s);
            let speed = (past[2 * N].1 - past[0].1) * (0.5 / h);
            let gain = (past[2 * N].1 - past[N].1 * 2.0 + past[0].1) * (1.0 / (h * h));
            let (e, spin, r) = (&w.environment, w.environment.spin(), past[N].1);
            // Seen from the turning Earth, so its turning has to be put back.
            let push = gain + spin.cross(speed) * 2.0 + spin.cross(spin.cross(r)) - e.planet.gravity(r);
            let moved = push.norm() / G;
            // The second difference of a path weighs what happens in between like a tent. Weigh what is felt alike.
            let felt: f64 = past
                .iter()
                .enumerate()
                .map(|(k, (s, _))| s.bodies[0].telemetry.unwrap().felt_g * (N - k.abs_diff(N)) as f64)
                .sum::<f64>()
                / (N * N) as f64;
            looked += 1;
            let off = (felt - moved).abs() / (1.0 + moved);
            if off > worst {
                worst = off;
                println!("{name} {:.2} s: felt {felt:.4}, from the motion {moved:.4}", middle.time_s);
            }
            let chute = middle.bodies[0].parachute.is_some();
            hung += i32::from(chute && (felt - 1.0).abs() < 0.05);
            floated += i32::from(!chute && felt < 0.05);
        }
        println!("{name}: looked {looked}, hung {hung}, floated {floated}, worst {worst:.4}");
        assert!(looked > 1000 && worst < 0.02, "{name}: {looked} looks, worst {worst}");
        assert!(hung > 240, "{name}: under a parachute at a steady speed it is one g: {hung}");
    }
}

#[test]
fn it_ends_at_one_g_on_the_ground() {
    let mut w = ready("first_flight");
    w.sync_in(&[Command::Ignite]);
    let mut last = 0.0;
    while !w.finished() && w.time() < 900.0 {
        w.step();
        if let Some(t) = w.sync_out().bodies[0].telemetry {
            last = t.felt_g;
        }
    }
    assert!(w.finished() && (last - weight(&w, 0.0)).abs() < 0.02, "{last} g at rest");
}
