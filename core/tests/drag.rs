//! Drag from shape against measured or published drag tables, and against simple cases.

mod real;

use superior_core::drag;
use superior_core::math::interp;
use superior_core::rocket::{Build, Catalog};

fn read(path: &str) -> String {
    std::fs::read_to_string(format!("{}/../assets/{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// Nothing is adjusted to pass this. It records how far off the shape alone is.
#[test]
fn shape_against_the_tables() {
    let catalog = real::catalog();
    for id in ["ref_sounding", "ref_solid_b", "ref_solid_a", "ref_liquid"] {
        let r = catalog.vehicle(&real::data(&format!("vehicles/{id}.json"))).unwrap();
        let mine = drag::table(&r, 0..1);
        println!("{id} L {:.2} R {:.4} fins {:?}", r.length, r.radius, r.stages[0].fins);
        for m in [0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 1.0, 1.1, 1.3, 1.5, 2.0, 2.5, 3.0] {
            let (a, b) = (interp(&mine, m), interp(&r.drag, m));
            println!("  M{m:.1} shape {a:.3} table {b:.3}");
            // The the first solid rocket's table is the sounding rocket's, and the second solid rocket's is read off a chart, for fins whose edges are not given.
            if id == "ref_sounding" || id == "ref_liquid" {
                let near_sound = (0.85..1.35).contains(&m);
                assert!(
                    (a / b - 1.0).abs() < if near_sound { 0.35 } else { 0.14 },
                    "{id} at Mach {m}: {a} and {b}"
                );
            }
        }
    }
    for id in [
        "space_shot",
        "two_step",
        "hybrid_hauler",
        "ref_suborbital",
        "ref_moon",
        "ref_two_crew",
        "lantern",
        "meridian",
        "tandem",
    ] {
        let b = Build::from_json(&real::build(id)).unwrap();
        let r = catalog.assemble(&b).unwrap();
        let t = drag::table(&r, 0..r.stages.len());
        println!("{id} {:?}", [0.3, 0.8, 1.1, 2.0, 5.0].map(|m| (interp(&t, m) * 1000.0).round() / 1000.0));
    }
}

/// Finish, edges and tables a player brings along.
#[test]
fn surface_edges_and_tables() {
    use superior_core::rocket::{Build, Catalog};
    let path = format!("{}/../assets/builds/first_flight.json", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(path).unwrap();
    let with = |change: &dyn Fn(&mut Build)| {
        let mut b = Build::from_json(&text).unwrap();
        change(&mut b);
        real::catalog().assemble(&b)
    };
    let cd = |r: &superior_core::rocket::Rocket, m| r.drag_coefficient(&(0..1), m);
    let plain = with(&|_| ()).unwrap();
    // Ordinary paint, said out loud, changes nothing. Neither do more points along the outline.
    let same = with(&|b| b.stages[0].set_stage.rough_m = Some(superior_core::drag::ROUGHNESS)).unwrap();
    let smooth = with(&|b| b.stages[0].set_stage.rough_m = Some(0.5e-6)).unwrap();
    let raw = with(&|b| b.stages[0].set_stage.rough_m = Some(500e-6)).unwrap();
    for m in [0.3, 0.9, 2.0] {
        assert!((cd(&same, m) / cd(&plain, m) - 1.0).abs() < 1e-9);
        assert!(cd(&smooth, m) < 0.95 * cd(&plain, m) && cd(&raw, m) > 1.05 * cd(&plain, m), "Mach {m}");
    }
    // One rough part lies between none and all.
    let one = with(&|b| {
        let set = superior_core::rocket::Set { rough_m: Some(500e-6), ..Default::default() };
        b.stages[0].set_weights.push(superior_core::rocket::SetWeight { on: 1, set });
    })
    .unwrap();
    assert!(cd(&one, 0.3) > cd(&plain, 0.3) && cd(&one, 0.3) < cd(&raw, 0.3));

    use superior_core::rocket::Edge;
    let fins = |edge| superior_core::rocket::Fins { edge, ..plain.stages[0].fins[0] };
    let push = |edge| drag::fin_area(&fins(edge), plain.length, 0.5);
    assert!(push(Edge::Airfoil) < push(Edge::Rounded) && push(Edge::Rounded) < push(Edge::Square));

    let tables = with(&|b| {
        b.air.drag = vec![(0.0, 0.4), (1.0, 0.8)];
        b.air.lift = vec![(0.0, 12.0, 2.0), (2.0, 10.0, 1.8)];
    })
    .unwrap();
    assert!((cd(&tables, 0.5) - 0.6).abs() < 1e-12);
    let (slope, at) = superior_core::aero::centre_of_pressure(&tables, 0..1, 1.0);
    assert!((slope - 11.0).abs() < 1e-9 && (at - 1.9).abs() < 1e-9, "{slope} {at}");
    assert!(with(&|b| b.air.drag = vec![(1.0, 0.4), (0.5, 0.8)]).is_err());
}
