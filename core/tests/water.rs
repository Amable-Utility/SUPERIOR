//! Water against what is worked out by hand.

use superior_core::breakup::{Piece, Rig, Wreck};
use superior_core::math::{Quat, Vec3, vec3};
use superior_core::water::DENSITY;

const DT: f64 = 1.0 / 240.0;
const PI: f64 = std::f64::consts::PI;
const G: f64 = 9.80665;

/// One barrel, its weight spread evenly.
fn barrel(long: f64, r: f64, mass: f64) -> Rig {
    let across = r * r / 4.0 + long * long / 12.0;
    let contacts = (0..8).flat_map(|i| {
        let a = f64::from(i) * PI / 4.0;
        [0.0, long].map(|y| superior_core::breakup::Contact::springy(vec3(r * a.cos(), y, r * a.sin()), 1e5))
    });
    let piece = Piece {
        mass,
        at: vec3(0.0, long / 2.0, 0.0),
        turning: [
            vec3(across * mass, 0.0, 0.0),
            vec3(0.0, mass * r * r / 2.0, 0.0),
            vec3(0.0, 0.0, across * mass),
        ],
        area: long * r,
        contacts: contacts.collect(),
        barrel: Some([0.0, long, r]),
        hull: Some(([r, r], true)),
    };
    Rig { pieces: vec![piece], joints: vec![] }
}
fn drop(rig: Rig, height: f64, speed: f64, lean_deg: f64) -> Wreck {
    let lean = Quat::about_z(lean_deg.to_radians());
    let mut w = Wreck::new(rig, vec3(0.0, height, 0.0), vec3(0.0, -speed, 0.0), lean, Vec3::ZERO);
    w.over_water();
    w
}
fn tick(w: &mut Wreck) {
    w.tick(DT, &[], Vec3::ZERO, 1.2, &[]);
}

#[test]
fn it_floats_as_deep_as_its_weight_asks() {
    // Short and wide: stands upright. Slender: lies down.
    let mut w = drop(barrel(1.0, 1.5, 2000.0), 0.0, 0.5, 5.0);
    (0..240 * 60).for_each(|_| tick(&mut w));
    let p = w.pose(0);
    let draught = 2000.0 / (DENSITY * PI * 1.5 * 1.5);
    assert!((-p.position.y / draught - 1.0).abs() < 0.03, "{} m deep, by hand {draught}", -p.position.y);
    assert!(
        p.attitude.rotate(vec3(0.0, 1.0, 0.0)).y > 0.999 && w.at_rest(),
        "{p:?} {:?} {}",
        w.spin(0),
        w.at_rest()
    );

    let mut w = drop(barrel(4.0, 0.2, DENSITY * PI * 0.04 * 4.0 / 2.0), 0.0, 1.0, 10.0);
    (0..240 * 60).for_each(|_| tick(&mut w));
    let (p, along) = (w.pose(0), w.pose(0).attitude.rotate(vec3(0.0, 1.0, 0.0)));
    // Half as heavy as water: its middle line is at the surface.
    assert!(
        along.y.abs() < 0.03 && (p.position.y + along.y * 2.0).abs() < 0.02,
        "{along:?} {:?}",
        p.position
    );
}

#[test]
fn the_blow_leaves_the_speed_that_momentum_allows() {
    // Water that moves along shares the momentum: v / (1 + added / mass).
    let (r, mass, v) = (1.0, 3000.0, 8.0);
    let mut w = drop(barrel(1.5, r, mass), 0.001, v, 0.0);
    while -w.pose(0).position.y < 0.2 {
        tick(&mut w);
    }
    let added = 4.0 / 3.0 * DENSITY * r * r * r;
    let (got, want) = (-w.pose(0).velocity.y, v / (1.0 + added / mass));
    assert!((got / want - 1.0).abs() < 0.1, "{got} m/s, by hand {want}");
}

#[test]
fn hitting_flat_on_the_side_starts_as_von_karman_says() {
    let (long, r, v) = (4.0, 0.3, 5.0);
    let mut w = drop(barrel(long, r, 1e6), r, v, 90.0);
    tick(&mut w);
    let before = w.pose(0).velocity.y;
    tick(&mut w);
    // Over the second step the depth goes from v dt to twice that.
    let h = 1.5 * v * DT;
    let slows = PI * DENSITY * (r - h) * v * v * long / 1e6;
    let got = (w.pose(0).velocity.y - before) / DT + G;
    assert!((got / slows - 1.0).abs() < 0.15, "{got}, by hand {slows}");
}

#[test]
fn a_heavy_one_sinks_as_fast_as_drag_allows() {
    let (long, r) = (2.0, 0.1);
    let room = PI * r * r * long;
    let mass = 3.0 * DENSITY * room;
    let mut w = drop(barrel(long, r, mass), r, 0.0, 90.0);
    (0..240 * 4).for_each(|_| tick(&mut w));
    let want = (2.0 * (mass - DENSITY * room) * G / (DENSITY * 1.1 * 2.0 * r * long)).sqrt();
    let got = -w.pose(0).velocity.y;
    assert!((got / want - 1.0).abs() < 0.05, "{got} m/s, by hand {want}");
    (0..240 * 30).for_each(|_| tick(&mut w));
    assert!(w.sunk(0) && w.at_rest());
}
