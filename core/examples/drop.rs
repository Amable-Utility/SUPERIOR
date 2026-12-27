//! Drop the top of a build on the ground: `cargo run --example drop -- build.json last_stage speed lean_deg`.
use superior_core::breakup::Wreck;
use superior_core::math::{Quat, vec3};
use superior_core::rocket::{Build, Catalog};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let n = |i: usize| a[i].parse::<f64>().unwrap();
    let build = Build::from_json(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let rocket = Catalog::bundled().assemble(&build).unwrap();
    let left: Vec<f64> = rocket.full_tanks().iter().map(|k| k * n(5)).collect();
    let r = rocket.rig(0..n(2) as usize, &left);
    let mut w = Wreck::new(
        r.rig,
        vec3(0.0, 0.0, 0.0),
        vec3(0.0, -n(3), 0.0),
        Quat::about_z(n(4).to_radians()),
        vec3(0.0, 0.0, 0.0),
    );
    w.clear_ground();
    let start = std::time::Instant::now();
    let (mut t, mut e0) = (0.0, w.energy());
    println!("mass {:.0} kg, energy {:.3e} J", w.mass(), e0);
    while !w.at_rest() && t < 40.0 {
        w.tick(1.0 / 240.0, &[], vec3(0.0, 0.0, 0.0), 1.2, &[]);
        t += 1.0 / 240.0;
        e0 = e0.max(w.energy());
    }
    println!("at rest after {t:.1} s ({:?}), most energy {e0:.3e}", start.elapsed());
    for (l, b) in w.loads().iter().zip(w.breaks().iter().map(Some).chain(std::iter::repeat(None))) {
        println!(
            "{} {:60} {:?} {:.3e} of {:.3e} {}",
            if l.broke { "BROKE" } else { "held " },
            l.name,
            l.how,
            l.load,
            l.limit,
            b.map_or(String::new(), |b| format!("after {:.3} s", b.after_s))
        );
    }
    for i in 0..r.from.len() {
        let (p, c) = (w.pose(i), w.crushed(i));
        println!(
            "{:3} {:30} at {:7.2} {:6.2} {:7.2} up {:5.2} crushed {:.2} {:.2}",
            i,
            rocket.sections[r.from[i].0].name,
            p.position.x,
            p.position.y,
            p.position.z,
            p.attitude.rotate(vec3(0.0, 1.0, 0.0)).y,
            c[0],
            c[1]
        );
    }
}
