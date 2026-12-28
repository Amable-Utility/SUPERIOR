//! Folds by force direction: where they come, and that they cost what they should.

use superior_core::fold::{Blow, Sheet};

fn tube(thick_m: f64) -> Sheet {
    Sheet { low_m: 0.0, high_m: 1.5, radius_m: 0.15, thick_m, strength_pa: 310e6 }
}
/// Pushes up into the lower end, all round.
fn upright(n: f64) -> Vec<Blow> {
    let one = |i: i32| Blow {
        angle: f64::from(i) * std::f64::consts::TAU / 8.0,
        y_m: 1e-3,
        along_n: n,
        round_n: 0.0,
        into_n: 0.0,
    };
    (0..8).map(one).collect()
}

#[test]
fn wrinkles_are_as_wide_as_the_textbook_says() {
    // r = 150 mm, t = 3 mm: half waves of 36.7 mm.
    assert!((tube(0.003).wrinkle_m() - 0.0367).abs() < 1e-4);
}

#[test]
fn folds_never_cost_more_than_the_crash_gave() {
    for work in [0.0, 50.0, 500.0, 5e3, 1e6] {
        let s = tube(0.002);
        let m = s.fold(&upright(2e4), work);
        println!("{work} J: {} folds, {:.0} J", m.len(), s.spent(&m));
        assert!(s.spent(&m) <= work * (1.0 + 1e-12));
        assert!(m.windows(2).all(|w| w[0].force_n >= w[1].force_n));
        assert_eq!(m, s.fold(&upright(2e4), work), "the same every time");
    }
    assert!(tube(0.002).fold(&upright(2e4), 0.0).is_empty());
}

#[test]
fn a_thin_wall_folds_more_than_a_thick_one() {
    let total = |t: f64| tube(t).fold(&upright(2e4), 800.0).iter().map(|m| m.depth_m).sum::<f64>();
    assert!(total(0.001) > 2.0 * total(0.004), "{} {}", total(0.001), total(0.004));
}

#[test]
fn it_folds_where_it_was_hit_and_where_the_vectors_meet() {
    let s = tube(0.002);
    // On its lower end: folds sit low, and evenly round it.
    let low = s.fold(&upright(2e4), 2e3);
    let mean = low.iter().map(|m| m.y_m).sum::<f64>() / low.len() as f64;
    assert!(mean < 0.4, "{mean}");
    let (x, z) = low.iter().fold((0.0, 0.0), |a, m| (a.0 + m.angle.cos(), a.1 + m.angle.sin()));
    assert!((x * x + z * z).sqrt() / (low.len() as f64) < 0.35);
    // Two blows from the side: marks near both, and some between them where neither struck.
    let side = |y_m: f64| Blow { angle: 1.0, y_m, along_n: 0.0, round_n: 0.0, into_n: 1e4 };
    let two = s.fold(&[side(0.5), side(0.9)], 1e5);
    let near = |y: f64, gap: f64| two.iter().filter(|m| (m.y_m - y).abs() < gap).count();
    assert!(near(0.5, 0.05) > 0 && near(0.9, 0.05) > 0 && near(0.7, 0.1) > 0);
}
