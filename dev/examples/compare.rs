//! Fly each reference rocket the way its team did and print our values beside theirs.
//! `cargo run --release --example compare`

use serde_json::Value;
use superior_core::environment::Environment;
use superior_core::rocket::Catalog;
use superior_core::world::{Command, LaunchPad, World};

fn main() {
    let file = |p: &str| std::fs::read_to_string(format!("{}/{p}", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let catalog = Catalog::from_json(
        &file("../assets/parts/catalogue.json"),
        &file("../assets/propulsion/engines.json"),
        &file("tests/data/drag.json"),
        &file("../assets/materials/densities.json"),
    )
    .unwrap();
    // Launch angle, direction and wind as each source states them.
    for (id, elevation_deg, azimuth_deg, wind) in [
        ("sounding_lv31", 90.0, 90.0, "light"),
        ("solid_hyak1", 84.0, 0.0, "calm"),
        ("solid_matterhorn", 84.0, 0.0, "light"),
        ("liquid_lv4", 89.34, 280.0, "calm"),
    ] {
        for (label, true_air) in [("the team's inputs", false), ("real air at the site", true)] {
            let path = format!("{}/tests/data/vehicles/{id}.json", env!("CARGO_MANIFEST_DIR"));
            let text = std::fs::read_to_string(path).unwrap();
            let v: Value = serde_json::from_str(&text).unwrap();
            let r = &v["reference_flight"];
            // One team entered sea-level air for a high site.
            let site = r["launch_altitude_m"].as_f64().unwrap();
            let entered = r["air_altitude_m"].as_f64();
            if true_air && entered.is_none() {
                continue;
            }
            let ground = entered.filter(|_| !true_air).unwrap_or(site);
            let pad = LaunchPad {
                latitude_deg: 32.94,
                longitude_deg: -106.92,
                rail_length_m: r["rail_m"].as_f64().unwrap(),
                elevation_deg,
                azimuth_deg,
            };
            let env = Environment::earth(wind, ground).unwrap();
            let mut w = World::new(catalog.vehicle(&text).unwrap(), env, pad);
            w.sync_in(&[Command::Ignite]);
            let clock = std::time::Instant::now();
            while !w.finished() && w.time() < 4000.0 {
                w.step();
            }
            let took = clock.elapsed().as_secs_f64();
            let s = *w.summary();
            println!("\n{id}, {label}  ({:.0} s flight computed in {took:.2} s)", w.time());
            let row = |name: &str, ours: f64, key: &str| {
                if let Some(t) = r[key].as_f64() {
                    println!("  {name:<18}{ours:>10.2}{t:>10.2}  {:+.1}%", (ours / t - 1.0) * 100.0);
                } else {
                    println!("  {name:<18}{ours:>10.2}");
                }
            };
            row("apogee m", s.apogee_m, "apogee_agl_m");
            row("time to apogee s", s.apogee_time_s, "time_to_apogee_s");
            row("max speed m/s", s.max_speed_m_s, "max_speed_m_s");
            row("max Mach", s.max_mach, "max_mach");
            row("max q Pa", s.max_dynamic_pressure_pa, "max_dynamic_pressure_pa");
            row("max accel m/s2", s.max_acceleration_m_s2, "max_acceleration_m_s2");
            row("rail exit m/s", s.rail_exit_speed_m_s, "rail_exit_speed_m_s");
            row("max angle deg", s.max_angle_of_attack_deg, "-");
            row("touchdown m/s", s.touchdown_speed_m_s.unwrap_or(f64::NAN), "ground_hit_speed_m_s");
            if !true_air {
                for e in &w.sync_out().events {
                    print!("  {:.1}s {:?};", e.time_s, e.kind);
                }
                println!();
            }
        }
    }
}
