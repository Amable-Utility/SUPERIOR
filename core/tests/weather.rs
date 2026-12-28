//! Measured weather against textbook air.

use superior_core::environment::Environment;
use superior_core::weather::Measured;

fn day(m: &Measured) -> Environment {
    let mut e = Environment::earth("calm", 0.0).unwrap();
    e.measure(m).unwrap();
    e
}

#[test]
fn an_average_day_measured_is_an_average_day() {
    let usual = Environment::earth("calm", 0.0).unwrap();
    let rows = (0..=110).map(|i| f64::from(i) * 100.0);
    let temperatures = rows.map(|h| [h, usual.air(h).temperature_k - 273.15]).collect();
    let e = day(&Measured { temperatures, ground_hpa: Some(1013.25), ..Measured::default() });
    for h in [0.0, 1500.0, 9000.0, 20_000.0, 70_000.0] {
        let (a, b) = (e.air(h), usual.air(h));
        assert!((a.density_kg_m3 / b.density_kg_m3 - 1.0).abs() < 2e-4, "{h}: {a:?} {b:?}");
    }
}

/// Air of one temperature all the way up: pressure falls by e over R T / g.
#[test]
fn air_of_one_temperature_follows_the_barometric_formula() {
    let t = 288.15;
    let temperatures = (0..=40).map(|i| [f64::from(i) * 500.0, 15.0]).collect();
    let e = day(&Measured { temperatures, ..Measured::default() });
    for h in [1000.0, 5000.0, 15_000.0_f64] {
        // Height as if gravity did not weaken.
        let flat = 6_356_766.0 * h / (6_356_766.0 + h);
        let want = 101_325.0 * (-9.80665 * flat / (287.052_874 * t)).exp();
        let a = e.air(h);
        assert!((a.pressure_pa / want - 1.0).abs() < 3e-4, "{h}: {} {want}", a.pressure_pa);
        assert!((a.density_kg_m3 / (want / (287.052_874 * t)) - 1.0).abs() < 4e-4);
        assert!((a.speed_of_sound_m_s - 340.29).abs() < 0.05);
    }
}

#[test]
fn a_hot_day_at_the_pad() {
    let e = day(&Measured { ground_c: Some(40.0), ground_hpa: Some(1000.0), ..Measured::default() });
    let a = e.air(0.0);
    // 1000 hPa and 40 degrees: 1.1125 kg per cubic metre.
    assert!((a.density_kg_m3 - 1.1125).abs() < 5e-4 && (a.temperature_k - 313.15).abs() < 1e-6, "{a:?}");
    assert!((a.speed_of_sound_m_s - 354.7).abs() < 0.2);
}

#[test]
fn measured_wind_blows_from_where_it_says() {
    let mut e = Environment::earth("calm", 100.0).unwrap();
    let winds = vec![[50.0, 9.0, 90.0], [110.0, 5.0, 270.0], [1100.0, 20.0, 360.0]];
    e.measure(&Measured { winds, ..Measured::default() }).unwrap();
    // From the west means towards the east. The row below the pad is left out.
    let low = e.wind.at(10.0);
    assert!((low[0] - 5.0).abs() < 1e-9 && low[1].abs() < 1e-9, "{low:?}");
    let high = e.wind.at(5000.0);
    assert!((high[1] + 20.0).abs() < 1e-9, "{high:?}");
    assert_eq!(e.wind.at(0.0)[0], 0.0);
    for bad in [vec![[0.0, 5.0, 0.0], [0.0, 6.0, 0.0]], vec![[0.0, f64::NAN, 0.0]], vec![[0.0, 500.0, 0.0]]] {
        assert!(e.measure(&Measured { winds: bad, ..Measured::default() }).is_err());
    }
}
