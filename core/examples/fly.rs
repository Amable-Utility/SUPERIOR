//! Estimate a path for a build, fly it, and print how close the flight came.
//! `cargo run --release --example fly -- meridian 75 orbit 190000 4.0`

use superior_core::environment::Environment;
use superior_core::path::{Goal, estimate};
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, LaunchPad, World};

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let num = |i: usize, d: f64| a.get(i).and_then(|x| x.parse().ok()).unwrap_or(d);
    let file = format!("{}/../assets/builds/{}.json", env!("CARGO_MANIFEST_DIR"), a[0]);
    let build = Build::from_json(&std::fs::read_to_string(file).unwrap()).unwrap();
    let rocket = Catalog::bundled().assemble(&build).unwrap();
    // The north pad in Florida.
    let pad = LaunchPad {
        latitude_deg: 28.6082,
        longitude_deg: -80.6041,
        rail_length_m: 1.0,
        elevation_deg: 90.0,
        azimuth_deg: 0.0,
    };
    let env = Environment::earth(a.get(5).map_or("calm", |s| s), 3.0).unwrap();
    let height_m = num(3, 185_000.0);
    let goal = if a[2] == "orbit" {
        Goal::Orbit { height_m }
    } else {
        Goal::Height { height_m, stop_speed_m_s: a.get(7).and_then(|x| x.parse().ok()) }
    };
    let limit = Some(num(4, 4.0));
    let t = std::time::Instant::now();
    let e = estimate(&rocket, &env, &pad, num(1, 90.0), goal, limit).unwrap();
    println!(
        "estimate in {:.0?}: reaches {} apogee {:.1} km range {:.1} km stop {:.1} s spare {:.0} m/s, {} points",
        t.elapsed(),
        e.reaches,
        e.apogee_m / 1e3,
        e.range_m / 1e3,
        e.engine_stop_s,
        e.spare_delta_v_m_s,
        e.path.points.len()
    );
    println!("{:?}", e.path.points.iter().map(|p| [p[0].round(), p[1].round()]).collect::<Vec<_>>());
    let curve = e.path.curve().unwrap();
    let mut w = World::new(rocket, env, pad);
    w.autopilot.limit_g = limit;
    w.follow(&e.path).unwrap();
    w.sync_in(&[Command::Ignite]);
    let t = std::time::Instant::now();
    let mut progress = 0;
    println!("   time   height  ground-speed  down-range   off-path   off-side  g     q kPa  angle  mass t");
    while !w.finished() && w.time() < num(6, 1200.0) {
        w.step();
        let tick = (w.time() * 240.0).round() as u64;
        if tick.is_multiple_of(240 * 20) {
            let s = w.sync_out();
            for e in &s.events {
                println!("  {:7.2} {:?}", e.time_s, e.kind);
            }
            if let (Some(t), Some([x, y, z])) = (s.bodies[0].telemetry, w.place_on_path()) {
                let c = curve.nearest(&mut progress, [x, y]);
                let miss = (y - c.at[1]) * c.along[0] - (x - c.at[0]) * c.along[1];
                println!(
                    "{:7.1} {:8.2} {:10.1} {:12.1} {:10.0} {:10.0} {:6.2} {:7.2} {:6.2} {:8.1}  sw {:.3} {:.3}",
                    s.time_s,
                    y / 1e3,
                    t.speed_m_s,
                    x / 1e3,
                    miss,
                    z,
                    t.felt_g,
                    t.dynamic_pressure_pa / 1e3,
                    t.angle_of_attack_deg,
                    s.bodies[0].mass_kg / 1e3,
                    s.bodies[0].swivel[0],
                    s.bodies[0].swivel[1]
                );
            }
        }
    }
    for e in &w.sync_out().events {
        println!("  {:7.2} {:?}", e.time_s, e.kind);
    }
    println!("flown in {:.0?}; {:?}", t.elapsed(), w.summary());
}
