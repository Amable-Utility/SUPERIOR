//! The Sun and the planets against JPL's full ephemeris and NASA's fact sheets.

use superior_core::math::{Vec3, vec3};
use superior_core::moon::Moon;
use superior_core::planets::{AU, EARTH, PLANETS, SUN_MU, from_earth, map, sun_from_earth};

const DAY: f64 = 86_400.0;

#[test]
fn everything_stands_where_the_real_one_stood() {
    let real: serde_json::Value = serde_json::from_str(include_str!("data/horizons.json")).unwrap();
    // Angles that JPL gives for the largest error of these ellipses, seconds of arc, and distances, 1,000 km.
    let allowed = [(15.0, 1.0), (20.0, 4.0), (20.0, 6.0), (40.0, 25.0), (400.0, 600.0), (600.0, 1500.0), (50.0, 1000.0), (10.0, 200.0)];
    // Their ellipses follow the centre of mass of the system. The Sun was 1.1 million km from it (Horizons).
    let wobble = |i: usize| if i > 5 { 1100.0 } else { 0.0 };
    for (k, days) in [0.0, 1.0, 3.0, 7.0, 30.0, 300.0].into_iter().enumerate() {
        let truth = |name: &str| {
            let w = |i: usize| real["bodies"][name][k][i].as_f64().unwrap() * 1e3;
            vec3(w(0), w(1), w(2))
        };
        // The ellipse is that of the common centre of Earth and Moon, a little way towards the Moon.
        let centre = truth("moon") * 0.012_150_6;
        let mut line = format!("day {days}:");
        for (i, planet) in PLANETS.iter().enumerate() {
            let (ours, want) = if i == EARTH {
                (sun_from_earth(days * DAY), truth("sun") - centre)
            } else {
                (from_earth(i, days * DAY) - sun_from_earth(days * DAY), truth(&planet.name.to_lowercase()) - truth("sun"))
            };
            let off = ours.unit().cross(want.unit()).norm().asin().to_degrees() * 3600.0;
            let away = (ours.norm() - want.norm()).abs() / 1e6;
            line += &format!(" {} {off:.0}\" {away:.1}", planet.name);
            assert!(off < 1.6 * allowed[i].0 + wobble(i) * 1e6 / want.norm() * 206_265.0 && away < 1.6 * allowed[i].1 + wobble(i), "{} on day {days}: {off} arc seconds, {away} thousand km", planet.name);
        }
        println!("{line}");
    }
}

#[test]
fn paths_speeds_and_tilts_are_those_of_the_fact_sheets() {
    // Average speed, km/s; year, days; tilt of the axis, degrees; path from a circle; gravity by the sheet's GM, m/s2.
    let sheet = [
        (47.36, 87.969, 0.034, 0.2056), (35.02, 224.701, 177.36, 0.0068), (29.78, 365.256, 23.44, 0.0167), (24.08, 686.980, 25.19, 0.0935),
        (13.06, 4332.589, 3.13, 0.0487), (9.67, 10755.699, 26.73, 0.0520), (6.79, 30685.400, 97.77, 0.0469), (5.45, 60189.018, 28.32, 0.0097),
    ];
    for (i, (p, want)) in map(0.0).iter().zip(sheet).enumerate() {
        let n = 400;
        let mean = (0..n).map(|k| PLANETS[i].round_sun(p.year_days * DAY * f64::from(k) / f64::from(n)).1.norm()).sum::<f64>() / f64::from(n) / 1e3;
        println!("{}: {mean:.2} km/s, {:.3} days, axis {:.2}, roundness {:.4}, {:.2} m/s2", p.name, p.year_days, p.axis_tilt_deg, p.roundness, p.gravity_m_s2);
        assert!((mean / want.0 - 1.0).abs() < 0.012, "{}: {mean} km/s", p.name);
        assert!((p.year_days / want.1 - 1.0).abs() < 0.003, "{}: {} days", p.name, p.year_days);
        let tilt = p.axis_tilt_deg;
        assert!((tilt - want.2).abs() < 0.3, "{}: {tilt} degrees", p.name);
        assert!((p.roundness - want.3).abs() < 0.0025, "{}: {}", p.name, p.roundness);
    }
}

#[test]
fn the_earth_is_fastest_when_closest() {
    let year = 365.256;
    let all: Vec<(f64, f64)> = (0..3653).map(|k| PLANETS[EARTH].round_sun(year * DAY * f64::from(k) / 3653.0)).map(|(r, v)| (r.norm(), v.norm())).collect();
    let least = all.iter().copied().min_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
    let most = all.iter().copied().max_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
    println!("closest {:.3} million km at {:.2} km/s, farthest {:.3} at {:.2}", least.0 / 1e9, least.1 / 1e3, most.0 / 1e9, most.1 / 1e3);
    assert!((least.0 / 1e9 - 147.095).abs() < 0.03 && (least.1 / 1e3 - 30.29).abs() < 0.011);
    assert!((most.0 / 1e9 - 152.100).abs() < 0.03 && (most.1 / 1e3 - 29.29).abs() < 0.011);
}

/// The ellipses obey the Sun's gravity: the velocity's change is the pull.
#[test]
fn the_sun_holds_them() {
    for p in &PLANETS {
        let h = 0.0005 * 365.25 * DAY;
        let turn = (p.round_sun(h).1 - p.round_sun(-h).1) * (0.5 / h);
        let r = p.round_sun(0.0).0;
        let pull = r * (-(SUN_MU + p.mu) / r.norm().powi(3));
        assert!((turn - pull).norm() / pull.norm() < 0.004, "{}: {}", p.name, (turn - pull).norm() / pull.norm());
    }
}

/// Falling onto Mars from rest far away, it hits at the speed that energy gives, and not before its ground.
#[test]
fn planets_are_solid() {
    let sky = Moon::new(0.0);
    let earth = superior_core::environment::Environment::earth("calm", 0.0).unwrap().planet;
    let mars = PLANETS.iter().position(|p| p.name == "Mars").unwrap();
    let at = |t: f64| from_earth(mars, t);
    let moves = (at(30.0) - at(-30.0)) * (1.0 / 60.0);
    let far = 6.0e7;
    let (mut r, mut v, mut t, h) = (at(0.0) + vec3(0.0, 0.0, far), moves, 0.0, 1.0);
    let speed = loop {
        if let Some((name, speed)) = sky.struck(r, v, t) {
            assert_eq!(name, "Mars");
            break speed;
        }
        let mid = v + sky.gravity(&earth, r, t) * (h / 2.0);
        r += mid * h;
        t += h;
        v = mid + sky.gravity(&earth, r, t) * (h / 2.0);
        assert!(t < 1.0e6, "it missed");
    };
    let p = &PLANETS[mars];
    let want = (2.0 * p.mu * (1.0 / p.radius[0] - 1.0 / far)).sqrt();
    println!("hits Mars at {speed:.0} m/s after {:.1} hours, by energy {want:.0}", t / 3600.0);
    assert!((speed / want - 1.0).abs() < 0.01);
}

/// A stone let go far out goes round the Sun: its energy and its swing about the Sun stay what they were.
#[test]
fn something_that_leaves_the_earth_goes_round_the_sun() {
    let sky = Moon::new(0.0);
    let earth = superior_core::environment::Environment::earth("calm", 0.0).unwrap().planet;
    // Thirty million km ahead, at rest against the Earth.
    let along = sun_from_earth(0.0).unit().cross(vec3(0.0, 0.0, 1.0)).unit();
    let (mut r, mut v, h) = (along * 3.0e10, Vec3::ZERO, 3600.0);
    let about_sun = |r: Vec3, v: Vec3, t: f64| {
        let moves = (sun_from_earth(t + 60.0) - sun_from_earth(t - 60.0)) * (1.0 / 120.0);
        let (r, v) = (r - sun_from_earth(t), v - moves);
        (v.dot(v) / 2.0 - SUN_MU / r.norm(), r.cross(v))
    };
    let before = about_sun(r, v, 0.0);
    for k in 0..24 * 60 {
        let t = f64::from(k) * h;
        let mid = v + sky.gravity(&earth, r, t) * (h / 2.0);
        r += mid * h;
        v = mid + sky.gravity(&earth, r, t + h) * (h / 2.0);
    }
    let after = about_sun(r, v, 60.0 * DAY);
    let (energy, swing) = (after.0 / before.0 - 1.0, (after.1 - before.1).norm() / before.1.norm());
    println!("after 60 days {:.3} from the Sun, energy changed by {energy:.1e}, swing by {swing:.1e}", (r - sun_from_earth(60.0 * DAY)).norm() / AU);
    assert!(energy.abs() < 2e-3 && swing < 2e-3);
}
