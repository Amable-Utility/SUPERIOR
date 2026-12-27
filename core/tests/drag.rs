//! Drag from shape against measured or published drag tables, and against simple cases.

use superior_core::drag;
use superior_core::math::interp;
use superior_core::rocket::{Build, Catalog};

fn read(path: &str) -> String {
    std::fs::read_to_string(format!("{}/../assets/{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// Nothing is adjusted to pass this. It records how far off the shape alone is.
#[test]
fn shape_against_the_tables() {
    let catalog = Catalog::bundled();
    for id in ["sounding_lv31", "solid_hyak1", "solid_matterhorn", "liquid_lv4"] {
        let r = catalog.vehicle(&read(&format!("vehicles/{id}.json"))).unwrap();
        let mine = drag::table(&r, 0..1);
        println!("{id} L {:.2} R {:.4} fins {:?}", r.length, r.radius, r.stages[0].fins);
        for m in [0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 1.0, 1.1, 1.3, 1.5, 2.0, 2.5, 3.0] {
            let (a, b) = (interp(&mine, m), interp(&r.drag, m));
            println!("  M{m:.1} shape {a:.3} table {b:.3}");
            // The Matterhorn's table is LV3.1's, and Hyak-1's is read off a chart, for fins whose edges are not given.
            if id == "sounding_lv31" || id == "liquid_lv4" {
                let near_sound = (0.85..1.35).contains(&m);
                assert!(
                    (a / b - 1.0).abs() < if near_sound { 0.35 } else { 0.14 },
                    "{id} at Mach {m}: {a} and {b}"
                );
            }
        }
    }
    for id in ["space_shot", "two_step", "hybrid_hauler", "mercury_redstone", "saturn_v", "gemini_booster"] {
        let b = Build::from_json(&read(&format!("builds/{id}.json"))).unwrap();
        let r = catalog.assemble(&b).unwrap();
        let t = drag::table(&r, 0..r.stages.len());
        println!("{id} {:?}", [0.3, 0.8, 1.1, 2.0, 5.0].map(|m| (interp(&t, m) * 1000.0).round() / 1000.0));
    }
}
