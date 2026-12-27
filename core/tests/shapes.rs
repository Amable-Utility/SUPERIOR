//! Fins of other shapes, fins set at an angle, gusts, values set by the player, and what each part does.

use superior_core::aero;
use superior_core::effects::effects;
use superior_core::environment::Environment;
use superior_core::maker::{Made, Sketch};
use superior_core::rocket::{Build, Catalog, Fins};
use superior_core::world::{Command, LaunchPad, World};

fn close(what: &str, a: f64, b: f64, tolerance: f64) {
    assert!((a - b).abs() <= tolerance * b.abs().max(1e-12), "{what}: {a}, expected {b}");
}

fn fins(more: &str) -> Result<Made, String> {
    let text = format!(
        r#"{{"id":"own_f","name":"F","kind":"fins","material":"aluminum_6061_t6","wall_m":0.005,"fits_m":0.5,{more}}}"#
    );
    let s: Sketch = serde_json::from_str(&text).unwrap();
    Catalog::bundled().make(&s)
}

fn shape(m: &Made) -> Fins {
    let mut v = m.part["fins"].clone();
    v["body_radius_m"] = 0.25.into();
    serde_json::from_value(v).unwrap()
}

#[test]
fn a_free_outline_with_four_corners_is_the_four_sided_fin() {
    let base = r#""fins":{"count":4,"root_chord_m":0.9,"tip_chord_m":0.4,"span_m":0.5,"sweep_length_m":0.4}"#;
    let plain = fins(base).unwrap();
    let free = fins(&format!(r#"{base},"fin_outline_m":[[0,0],[0.4,0.5],[0.8,0.5],[0.9,0]]"#)).unwrap();
    let (a, b) = (shape(&plain), shape(&free));
    for (x, y) in [(b.root, a.root), (b.tip, a.tip), (b.span, a.span), (b.sweep, a.sweep)] {
        close("side", x, y, 1e-3);
    }
    close("weight", free.facts.weight_kg, plain.facts.weight_kg, 1e-4);
    close("balance", free.facts.balance_m, plain.facts.balance_m, 1e-3);
    // Crossing sides, and a foot that does not stand on the body, are refused.
    for bad in [
        "[[0,0],[0.8,0.5],[0.1,0.5],[0.9,0.01]]",
        "[[0,0],[0.5,0.5],[0.1,0.4],[0.6,0.1],[0.9,0]]",
        "[[0,0],[1,0]]",
    ] {
        assert!(fins(&format!(r#"{base},"fin_outline_m":{bad}"#)).is_err(), "{bad}");
    }
}

/// Area of half an ellipse, its mean chord (8/3pi of the foot) and where that chord sits, from geometry.
#[test]
fn an_elliptical_fin_keeps_its_area_and_mean_chord() {
    let m = fins(r#""fin_round":true,"fins":{"count":4,"root_chord_m":1.0,"tip_chord_m":0.4,"span_m":0.5,"sweep_length_m":0.4}"#).unwrap();
    let f = shape(&m);
    let pi = std::f64::consts::PI;
    close("area", f.span * (f.root + f.tip) / 2.0, pi / 4.0 * 0.5, 3e-3);
    close(
        "mean chord",
        2.0 / 3.0 * (f.root + f.tip - f.root * f.tip / (f.root + f.tip)),
        8.0 / (3.0 * pi),
        3e-3,
    );
    // Its quarter point by symmetry: the middle, less a quarter of the mean chord.
    let (_, at) = aero::fin_lift(&f, 1.0, 0.0);
    close("centre of pressure", at, 0.5 - 8.0 / (3.0 * pi) / 4.0, 5e-3);
}

/// A long open tube turns the air inside it and as much outside: 4 per radian on its mouth (slender body theory).
#[test]
fn a_long_tube_lifts_as_theory_says() {
    let m = fins(r#""fins":{"count":6,"root_chord_m":8.0,"tip_chord_m":0,"span_m":0.3,"sweep_length_m":0,"tube":true}"#).unwrap();
    let mouth = std::f64::consts::PI / 4.0 * 0.3 * 0.3;
    close("lift", aero::fin_lift_area(&shape(&m), 0.0), 6.0 * 4.0 * mouth, 1e-3);
    let skin = std::f64::consts::PI * 0.295 * 0.005 * 8.0 * 6.0;
    close("metal", m.facts.material_m3, skin, 1e-9);
    assert!(fins(r#""fins":{"count":8,"root_chord_m":1,"tip_chord_m":0,"span_m":0.5,"sweep_length_m":0,"tube":true}"#).is_err());
}

fn own_rocket(c: &mut Catalog, cant: f64, stage: &str) -> Result<superior_core::rocket::Rocket, Vec<String>> {
    let all: Vec<Sketch> = serde_json::from_str(&format!(
        r#"[
        {{"id":"own_nose","name":"Nose","kind":"nose","material":"aluminum_6061_t6","wall_m":0.002,"smooth":true,"outline_m":[[0,0],[1.5,0.25]]}},
        {{"id":"own_bay","name":"Bay","kind":"recovery","material":"aluminum_6061_t6","wall_m":0.002,"chute_m":6,"outline_m":[[0,0.25],[1,0.25]]}},
        {{"id":"own_ox","name":"Oxygen","kind":"tank","material":"aluminum_6061_t6","wall_m":0.003,"holds":"liquid_oxygen","outline_m":[[0,0.25],[2,0.25]]}},
        {{"id":"own_fuel","name":"Fuel","kind":"tank","material":"aluminum_6061_t6","wall_m":0.003,"holds":"alcohol","outline_m":[[0,0.25],[2,0.25]]}},
        {{"id":"own_engine","name":"Engine","kind":"engine","material":"aluminum_6061_t6","wall_m":0.003,"outline_m":[[0,0.25],[1,0.25]],"engine":{{"like":"liquid_lfe_14kn","exit_diameter_m":0.27,"count":1}}}},
        {{"id":"own_fins","name":"Fins","kind":"fins","material":"aluminum_6061_t6","wall_m":0.005,"fits_m":0.5,"fins":{{"count":4,"root_chord_m":0.9,"tip_chord_m":0.4,"span_m":0.5,"sweep_length_m":0.4,"cant_deg":{cant}}}}}
        ]"#
    ))
    .unwrap();
    assert!(c.keep_own(&all).iter().all(Result::is_ok));
    let build = Build::from_json(&format!(
        r#"{{"stages":[{{"stack":["own_nose","own_bay","own_ox","own_fuel","own_engine"],{stage}}}]}}"#
    ))
    .unwrap();
    c.assemble(&build)
}
const FINS: &str = r#""surface":[{"part":"own_fins","on":4,"offset_y_m":0.02}]"#;

fn pad(elevation_deg: f64) -> LaunchPad {
    LaunchPad {
        latitude_deg: 32.94,
        longitude_deg: -106.92,
        rail_length_m: 9.8,
        elevation_deg,
        azimuth_deg: 90.0,
    }
}

/// Fins that lean settle at the spin where the air no longer meets them at an angle: the pitch of a screw.
#[test]
fn leaning_fins_spin_the_rocket_like_a_screw() {
    let mut c = Catalog::bundled();
    let rocket = own_rocket(&mut c, 1.0, FINS).unwrap();
    let arm = 0.25 + 0.42 * 0.5;
    let mut w = World::new(rocket, Environment::earth("calm", 1401.0).unwrap(), pad(86.0));
    w.sync_in(&[Command::Ignite]);
    while w.time() < 15.0 {
        w.step();
    }
    let t = w.sync_out().bodies[0].telemetry.unwrap();
    println!("{:.2} turns a second at {:.0} m/s", t.spin_hz, t.speed_m_s);
    let screw = t.speed_m_s * 1f64.to_radians().sin() / arm / std::f64::consts::TAU;
    assert!(t.spin_hz > 0.75 * screw && t.spin_hz <= 1.02 * screw, "{} against {screw}", t.spin_hz);
}

#[test]
fn every_part_adds_up_to_the_rocket() {
    let mut c = Catalog::bundled();
    let r = own_rocket(&mut c, 0.0, FINS).unwrap();
    for mach in [0.3, 1.1, 2.0] {
        let all = effects(&r, mach);
        assert_eq!(all.len(), 6);
        close("drag", all.iter().map(|e| e.cd).sum(), r.drag_coefficient(&(0..1), mach), 1e-6);
        let (slope, at) = aero::centre_of_pressure(&r, 0..1, mach);
        close("lift", all.iter().map(|e| e.lift).sum(), slope, 1e-9);
        let moment: f64 = all.iter().filter_map(|e| Some(e.lift * e.pressure_m?)).sum();
        close("centre of pressure", moment / slope, at, 1e-9);
        let m = r.mass(0..1, &r.full_tanks());
        close("weight", all.iter().map(|e| e.mass_kg).sum(), m.mass, 1e-9);
        close("balance", all.iter().map(|e| e.mass_kg * e.balance_m).sum::<f64>() / m.mass, m.station, 1e-9);
    }
}

#[test]
fn values_set_by_the_player_are_used() {
    let mut c = Catalog::bundled();
    let empty = |r: &superior_core::rocket::Rocket| r.mass(0..1, &[0.0]);
    let plain = own_rocket(&mut c, 0.0, FINS).unwrap();
    let part = own_rocket(
        &mut c,
        0.0,
        &format!(r#"{FINS},"set_weights":[{{"on":0,"dry_kg":50,"balance_m":0.1,"cd":0.5}}]"#),
    )
    .unwrap();
    let e = &effects(&part, 0.3)[0];
    assert!(
        (e.mass_kg - 50.0).abs() < 1e-9 && (e.balance_m - 1.4).abs() < 1e-9 && (e.cd - 0.5).abs() < 1e-9,
        "{e:?}"
    );
    let whole =
        own_rocket(&mut c, 0.0, &format!(r#"{FINS},"set_stage":{{"dry_kg":300,"balance_m":3,"cd":0.4}}"#))
            .unwrap();
    close("stage weight", empty(&whole).mass, 300.0, 1e-9);
    close("stage balance", whole.length - empty(&whole).station, 3.0, 1e-9);
    close("stage drag", whole.drag_coefficient(&(0..1), 0.7), 0.4, 1e-9);
    assert!(empty(&plain).mass != 300.0);
    assert!(own_rocket(&mut c, 0.0, &format!(r#"{FINS},"set_stage":{{"balance_m":30}}"#)).is_err());
}

/// Strength and the way neighbouring places go together must be those of the model, along a climb and in time.
#[test]
fn gusts_have_the_strength_and_size_of_the_model() {
    let mut e = Environment::earth("light", 0.0).unwrap();
    let height = 1000.0;
    let (mut sum, mut near, mut n) = ([0.0; 3], [0.0; 3], 0.0);
    for seed in 0..40 {
        e.stir("moderate", seed, 30.0, 10.0).unwrap();
        let g = e.gusts.as_ref().unwrap();
        for k in 0..200 {
            let run = f64::from(k) * 137.0;
            let (a, b) = (g.at(height, run, 0.0), g.at(height, run + 200.0, 0.0));
            let [x, y] = g.heading();
            let turn = |v: [f64; 3]| [v[0] * x + v[1] * y, v[0] * y - v[1] * x, v[2]];
            let (a, b) = (turn(a), turn(b));
            for i in 0..3 {
                sum[i] += a[i] * a[i];
                near[i] += a[i] * b[i];
            }
            n += 1.0;
        }
    }
    let sigma = 0.1 * 15.43;
    let far: f64 = 200.0 / (1750.0 * 0.3048);
    // Textbook likeness of two places this far apart.
    let like = [(-far).exp(), (1.0 - far / 2.0) * (-far).exp(), (1.0 - far / 2.0) * (-far).exp()];
    for i in 0..3 {
        println!(
            "{i}: {:.3} of {sigma:.3}, likeness {:.3} of {:.3}",
            (sum[i] / n).sqrt(),
            near[i] / sum[i],
            like[i]
        );
        close("strength", (sum[i] / n).sqrt(), sigma, 0.08);
        assert!((near[i] / sum[i] - like[i]).abs() < 0.08);
    }
    let g = e.gusts.as_ref().unwrap();
    assert_eq!(g.at(500.0, 3.0, 2.0), g.at(500.0, 3.0, 2.0));
    assert_eq!(g.at(20_000.0, 0.0, 0.0), [0.0; 3]);
    assert!(e.stir("wild", 0, 0.0, 0.0).is_err());
}

#[test]
fn a_flight_through_gusts_is_shaken_but_arrives() {
    let mut c = Catalog::bundled();
    let r = own_rocket(&mut c, 0.0, FINS).unwrap();
    let fly = |level: &str, seed: u32| {
        let mut e = Environment::earth("light", 1401.0).unwrap();
        e.stir(level, seed, 32.94, -106.92).unwrap();
        let mut w = World::new(r.clone(), e, pad(86.0));
        w.sync_in(&[Command::Ignite]);
        let start = std::time::Instant::now();
        while w.time() < 120.0 {
            w.step();
        }
        println!(
            "{level} {seed}: {:.0} m, {:.1} deg, {:.0} ms",
            w.summary().apogee_m,
            w.summary().max_angle_of_attack_deg,
            start.elapsed().as_secs_f64() * 1e3
        );
        *w.summary()
    };
    let calm = fly("none", 1);
    let (a, b, again) = (fly("moderate", 1), fly("moderate", 2), fly("moderate", 1));
    assert_eq!(a, again);
    assert!(a != b);
    assert!((a.apogee_m / calm.apogee_m - 1.0).abs() < 0.1);
}
