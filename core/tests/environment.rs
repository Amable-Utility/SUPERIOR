use serde_json::Value;
use superior_core::atmosphere::{Air, Atmosphere, FlowRegime, Region, SolarActivity};
use superior_core::wind::Wind;

#[path = "../examples/fingerprint.rs"]
mod fingerprint;

fn close(got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "got {got}, want {want}");
}

fn asset(path: &str) -> Value {
    let path = format!("{}/../assets/{path}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn matches_the_reference_table() {
    let air = Atmosphere::earth();
    for row in asset("environment/atmosphere.json")["table"].as_array().unwrap() {
        let v: Vec<f64> = row.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let a = air.at(v[0]);
        for (got, want) in [
            (a.temperature_k, v[1]),
            (a.pressure_pa, v[2]),
            (a.density_kg_m3, v[3]),
            (a.speed_of_sound_m_s, v[4]),
            (a.viscosity_pa_s, v[5]),
        ] {
            close(got, want, 1e-6);
        }
    }
}

#[test]
fn matches_published_us76_values() {
    let air = Atmosphere::earth();
    for (z, t, p) in [
        (0.0, 288.15, 101_325.0),
        (11_019.0, 216.65, 22_632.1),
        (20_063.0, 216.65, 5_474.89),
        (32_162.0, 228.65, 868.02),
        (47_350.0, 270.65, 110.91),
        (71_802.0, 214.65, 3.9564),
        (86_000.0, 186.946, 0.373_38),
    ] {
        close(air.at(z).temperature_k, t, 2e-4);
        close(air.at(z).pressure_pa, p, 1e-3);
    }
    close(air.at(0.0).mean_free_path_m, 6.6332e-8, 1e-3);
}

#[test]
fn no_jumps_anywhere() {
    for (f107, ap) in [(70.0, 4.0), (150.0, 15.0), (250.0, 150.0)] {
        let mut air = Atmosphere::earth();
        air.set_solar_activity(SolarActivity { f107, ap });
        let mut last = air.at(-6000.0);
        let mut z = -6000.0;
        while z < 1_499_000.0 {
            z += 50.0;
            let a = air.at(z);
            assert!(a.density_kg_m3 <= last.density_kg_m3 && a.pressure_pa <= last.pressure_pa, "{z}");
            close(a.density_kg_m3, last.density_kg_m3, 0.012);
            close(a.pressure_pa, last.pressure_pa, 0.012);
            close(a.temperature_k, last.temperature_k, 0.005);
            close(a.speed_of_sound_m_s, last.speed_of_sound_m_s, 0.005);
            last = a;
        }
        // The two models meet to rounding error, not just closely.
        let (below, above) = (air.at(86_000.0 - 1e-6), air.at(86_000.0));
        close(above.density_kg_m3, below.density_kg_m3, 1e-9);
        close(above.pressure_pa, below.pressure_pa, 1e-9);
        close(above.speed_of_sound_m_s, below.speed_of_sound_m_s, 1e-9);
    }
}

#[test]
fn solar_activity_moves_the_upper_air_only() {
    let mut quiet = Atmosphere::earth();
    quiet.set_solar_activity(SolarActivity { f107: 70.0, ap: 4.0 });
    let mut active = Atmosphere::earth();
    active.set_solar_activity(SolarActivity { f107: 250.0, ap: 50.0 });
    assert_eq!(quiet.at(50_000.0), active.at(50_000.0));
    let ratio = active.at(400_000.0).density_kg_m3 / quiet.at(400_000.0).density_kg_m3;
    assert!(ratio > 10.0, "{ratio}");
    // Beyond the table the edge is held.
    let edge = active.at(400_000.0);
    active.set_solar_activity(SolarActivity { f107: 900.0, ap: 50.0 });
    assert_eq!(active.at(400_000.0), edge);
}

#[test]
fn extremes_are_safe() {
    let air = Atmosphere::earth();
    assert_eq!(air.at(-1e9), air.at(-5000.0));
    let space = air.at(2e6);
    assert_eq!((space.pressure_pa, space.density_kg_m3), (0.0, 0.0));
    assert!(space.speed_of_sound_m_s > 0.0 && space.mach(7500.0).is_finite());
    assert_eq!(space.flow_regime(1.0), FlowRegime::FreeMolecular);
    assert!(Atmosphere::from_json("{}").is_err());
    let mut broken = asset("environment/atmosphere.json");
    broken["upper"]["profiles"][0]["gamma"] = serde_json::json!([1.4]);
    assert!(Atmosphere::from_json(&broken.to_string()).is_err());
}

#[test]
fn regions_and_flow_regimes() {
    let air = Atmosphere::earth();
    for (z, r) in [
        (-9000.0, Region::Troposphere),
        (10_999.0, Region::Troposphere),
        (11_000.0, Region::Stratosphere),
        (60_000.0, Region::Mesosphere),
        (100_000.0, Region::Thermosphere),
        (700_000.0, Region::Exosphere),
    ] {
        assert_eq!(air.region(z), r);
    }
    let regime = |z| air.at(z).flow_regime(0.3);
    assert_eq!(regime(20_000.0), FlowRegime::Continuum);
    assert_eq!(regime(200_000.0), FlowRegime::FreeMolecular);
}

#[test]
fn wind_blows_the_right_way_and_dies_at_the_ground() {
    let wind = Wind::bundled("jet_stream").unwrap();
    assert_eq!(wind.at(0.0), [0.0; 3]);
    // Listed as 55 m/s from the west (270 degrees), so the air moves east.
    let [e, n, u] = wind.at(11_000.0);
    close(e, 55.0, 1e-12);
    assert!(n.abs() < 1e-12 && u == 0.0);
    let speed = |h| wind.at(h).iter().map(|v| v * v).sum::<f64>().sqrt();
    close(speed(10.0), 6.0, 0.02);
    close(speed(299.999), speed(300.0), 1e-5);
    assert_eq!(Wind::bundled("calm").unwrap().at(5000.0), [0.0; 3]);
    assert!(Wind::bundled("hurricane").is_err());
}

#[test]
fn fingerprint_is_stable() {
    println!("fingerprint={:x}", fingerprint::fingerprint());
    assert_eq!(fingerprint::fingerprint(), fingerprint::fingerprint());
}

/// Fly the liquid rocket straight up with the air queried inside every step, as the flight core will.
#[test]
fn liquid_climbs_through_every_layer() {
    const DT: f64 = 0.01;
    let vehicle = asset("../core/tests/data/vehicles/ref_liquid.json");
    let engines = asset("propulsion/engines.json");
    let engine = |k: &str| {
        let all = engines["engines"].as_array().unwrap();
        all.iter().find(|e| e["id"] == vehicle["engine"]).unwrap()[k].as_f64().unwrap()
    };
    let drag = asset("../core/tests/data/drag.json");
    let table = drag["tables"].as_array().unwrap().iter().find(|t| t["id"] == vehicle["aero_table"]).unwrap();
    let cd: Vec<(f64, f64)> = table["cd_vs_mach"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| (p[0].as_f64().unwrap(), p[1].as_f64().unwrap()))
        .collect();
    let drag_coefficient = |m: f64| {
        let i = cd.partition_point(|p| p.0 <= m);
        if i == 0 {
            return cd[0].1;
        }
        if i == cd.len() {
            return cd[i - 1].1;
        }
        let (a, b) = (cd[i - 1], cd[i]);
        a.1 + (b.1 - a.1) * (m - a.0) / (b.0 - a.0)
    };

    let air = Atmosphere::earth();
    let area = vehicle["reference_area_m2"].as_f64().unwrap();
    let pad = vehicle["reference_flight"]["launch_altitude_m"].as_f64().unwrap();
    let mut mass = vehicle["derived"]["loaded"]["mass_kg"].as_f64().unwrap();
    let mut fuel = 237.25;
    let (mut h, mut v, mut max_q, mut max_q_at) = (0.0, 0.0, 0.0, 0.0);
    let (mut first_thrust, mut last_thrust) = (0.0, 0.0);
    let mut seen = vec![];
    while v >= 0.0 {
        let z = pad + h;
        let a: Air = air.at(z);
        let mut thrust = 0.0;
        if fuel > 0.0 {
            // Falling outside pressure raises thrust.
            thrust = engine("thrust_vacuum_N") - a.pressure_pa * engine("exit_area_m2");
            if first_thrust == 0.0 {
                first_thrust = thrust
            }
            last_thrust = thrust;
            let burn = (engine("mass_flow_kg_s") * DT).min(fuel);
            fuel -= burn;
            mass -= burn;
        }
        let q = a.dynamic_pressure(v);
        if q > max_q {
            (max_q, max_q_at) = (q, z)
        }
        let g = 3.986004418e14 / ((6_371_000.0 + z) * (6_371_000.0 + z));
        v += ((thrust - q * area * drag_coefficient(a.mach(v))) / mass - g) * DT;
        h += v * DT;
        if seen.last() != Some(&air.region(z)) {
            seen.push(air.region(z))
        }
    }
    println!(
        "apogee {h:.0} m, max q {max_q:.0} Pa at {max_q_at:.0} m, thrust {first_thrust:.0} -> {last_thrust:.0} N"
    );
    assert_eq!(seen, [Region::Troposphere, Region::Stratosphere, Region::Mesosphere, Region::Thermosphere]);
    // assembly.py gives 107.4 km. The pressure is the one its makers published.
    close(h, 107_440.0, 0.01);
    close(max_q, 126_220.0, 0.02);
    assert!(last_thrust > first_thrust);
}
