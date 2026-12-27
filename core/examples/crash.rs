//! Fly a build without parachutes, or with them, and tell how the landing went.
//! `cargo run --release --example crash -- first_flight packed`
use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, EventKind, LaunchPad, World};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let file = format!("{}/../assets/builds/{}.json", env!("CARGO_MANIFEST_DIR"), a[1]);
    let build = Build::from_json(&std::fs::read_to_string(file).unwrap()).unwrap();
    let pad = LaunchPad {
        latitude_deg: 32.94,
        longitude_deg: -106.92,
        rail_length_m: 9.8,
        elevation_deg: 86.0,
        azimuth_deg: 40.0,
    };
    let rocket = Catalog::bundled().assemble(&build).unwrap();
    let mut w = World::new(rocket, Environment::earth("light", 1400.0).unwrap(), pad);
    w.autopilot.parachutes = a.get(2).is_none_or(|x| x != "packed");
    w.sync_in(&[Command::Ignite]);
    let (mut hit, mut rest) = (None, None);
    while !w.finished() && w.time() < 3000.0 {
        w.step();
        if w.time() % 0.25 < 0.004 {
            let s = w.sync_out();
            for e in s.events.iter().filter(|e| e.body == 0) {
                if matches!(e.kind, EventKind::Touchdown { .. } | EventKind::Broke { .. }) {
                    hit.get_or_insert(e.time_s);
                    println!("{:.3} {:?}", e.time_s, e.kind);
                }
            }
            if s.bodies[0].down && rest.is_none() {
                rest = Some(w.time());
            }
        }
    }
    println!("touched at {hit:?}, at rest {rest:?}, all done {:.1}", w.time());
}
