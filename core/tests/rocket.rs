//! The rocket side: assembler and flight, against the asset files and the published sources.

mod real;

use serde_json::Value;
use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::world::{Command, EventKind, LaunchPad, Summary, World};

fn close(what: &str, got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "{what}: got {got}, want {want}");
}

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

const BUILDS: [&str; 4] = ["first_flight", "hybrid_hauler", "two_step", "space_shot"];
const FULL_SIZE: [&str; 6] = ["ref_suborbital", "ref_moon", "ref_two_crew", "lantern", "meridian", "tandem"];
const VEHICLES: [&str; 4] = ["ref_sounding", "ref_solid_b", "ref_solid_a", "ref_liquid"];

#[test]
fn builds_match_the_reference_assembler() {
    let catalog = real::catalog();
    for id in BUILDS.into_iter().chain(FULL_SIZE) {
        let text = real::build(id);
        let want = json(&text)["expected"].clone();
        let rocket = catalog.assemble(&Build::from_json(&text).unwrap()).unwrap();
        let got = serde_json::to_value(rocket.report()).unwrap();
        assert!((got["length_m"].as_f64().unwrap() - want["length_m"].as_f64().unwrap()).abs() < 1e-4);
        close(
            "delta-v",
            got["ideal_delta_v_m_s"].as_f64().unwrap(),
            want["ideal_delta_v_m_s"].as_f64().unwrap(),
            1e-3,
        );
        let (a, b) = (got["firing_order"].as_array().unwrap(), want["firing_order"].as_array().unwrap());
        assert_eq!(a.len(), b.len());
        for (key, want) in want["volume"].as_object().unwrap() {
            let want = want.as_f64().unwrap();
            let diff = (got["volume"][key].as_f64().unwrap() - want).abs();
            assert!(diff < 0.0051 + 1e-6 * want.abs(), "{id} {key}: {} vs {want}", got["volume"][key]);
        }
        for (a, b) in a.iter().zip(b) {
            for (key, want) in b.as_object().unwrap() {
                let want = want.as_f64().unwrap();
                let diff = (a[key].as_f64().unwrap() - want).abs();
                assert!(diff < 0.0051 + 1e-6 * want.abs(), "{id} {key}: {} vs {want}", a[key]);
            }
        }
    }
}

/// The volumes are added up once, and every weight the flight uses comes from that sum.
#[test]
fn volumes_give_the_weight_that_flies() {
    let catalog = real::catalog();
    for id in BUILDS.into_iter().chain(FULL_SIZE) {
        let build = Build::from_json(&real::build(id)).unwrap();
        let rocket = catalog.assemble(&build).unwrap();
        let v = rocket.volume.clone().unwrap();
        let flown = rocket.mass(0..rocket.stages.len(), &rocket.full_tanks()).mass;
        close(id, v.total_kg, flown, 1e-9);
        close(id, v.materials.values().map(|a| a.kg).sum(), flown, 1e-9);
        assert!(v.empty_m3 > 0.0, "{id} holds more than its outside: {v:?}");
    }
}

#[test]
fn vehicles_match_their_files() {
    let catalog = real::catalog();
    for id in VEHICLES {
        let text = real::data(&format!("vehicles/{id}.json"));
        let d = json(&text)["derived"].clone();
        let r = catalog.vehicle(&text).unwrap();
        for (state, left) in [("loaded", r.full_tanks()), ("burnout", vec![0.0])] {
            let m = r.mass(0..1, &left);
            close(id, m.mass, d[state]["mass_kg"].as_f64().unwrap(), 1e-4);
            close(id, m.station, d[state]["cg_from_nose_m"].as_f64().unwrap(), 1e-4);
            close(id, m.transverse, d[state]["inertia_transverse_kg_m2"].as_f64().unwrap(), 1e-3);
            close(id, m.axial, d[state]["inertia_axial_kg_m2"].as_f64().unwrap(), 1e-2);
        }
        let (slope, cp) = superior_core::aero::centre_of_pressure(&r, 0..1, 0.0);
        close(id, slope, d["normal_force_slope_per_rad"].as_f64().unwrap(), 1e-3);
        close(id, cp, d["cp_from_nose_m"].as_f64().unwrap(), 1e-4);
    }
}

fn pad(rail_length_m: f64, elevation_deg: f64) -> LaunchPad {
    LaunchPad { latitude_deg: 32.94, longitude_deg: -106.92, rail_length_m, elevation_deg, azimuth_deg: 0.0 }
}

fn to_ground(mut w: World) -> (Summary, Vec<EventKind>, World) {
    w.sync_in(&[Command::Ignite]);
    while !w.finished() && w.time() < 4000.0 {
        w.step();
    }
    let events = w.sync_out().events.iter().map(|e| e.kind).collect();
    (*w.summary(), events, w)
}

/// Straight up in still air, the full simulation must agree with the simple point-mass estimate.
#[test]
fn vertical_flights_match_the_point_mass_estimate() {
    let catalog = real::catalog();
    for id in BUILDS {
        let text = real::build(id);
        let want = json(&text)["expected"]["vertical_flight"].clone();
        let mut rocket = catalog.assemble(&Build::from_json(&text).unwrap()).unwrap();
        // The estimate was made with this table. The flight itself is what is checked here, not the drag.
        rocket.shape_drag.clear();
        rocket.drag = catalog.drag("solid_b").unwrap();
        let mut w = World::new(rocket, Environment::earth("calm", 0.0).unwrap(), pad(9.8, 90.0));
        w.autopilot.staging_delay_s = 0.0;
        let (s, events, _) = to_ground(w);
        println!("{id}: {:.0} m, point mass {}, {events:?}", s.apogee_m, want["apogee_agl_m"]);
        close(id, s.apogee_m, want["apogee_agl_m"].as_f64().unwrap(), 0.02);
        close(id, s.max_mach, want["max_mach"].as_f64().unwrap(), 0.02);
    }
}

// ---- against the published sources ----
//
// Nothing in the simulation is adjusted to pass these. Where a limit is wide, TRACKING.md says why.

fn reference(id: &str, elevation: f64, wind: &str) -> (Value, Summary) {
    let text = real::data(&format!("vehicles/{id}.json"));
    let r = json(&text)["reference_flight"].clone();
    let ground = r["air_altitude_m"].as_f64().or(r["launch_altitude_m"].as_f64()).unwrap();
    let rocket = real::catalog().vehicle(&text).unwrap();
    let env = Environment::earth(wind, ground).unwrap();
    let (s, _, _) = to_ground(World::new(rocket, env, pad(r["rail_m"].as_f64().unwrap(), elevation)));
    (r, s)
}

#[test]
fn sounding_rocket_flies_as_published() {
    let (r, s) = reference("ref_sounding", 90.0, "calm");
    close("apogee", s.apogee_m, r["apogee_agl_m"].as_f64().unwrap(), 0.01);
    close("time", s.apogee_time_s, r["time_to_apogee_s"].as_f64().unwrap(), 0.01);
    close("speed", s.max_speed_m_s, r["max_speed_m_s"].as_f64().unwrap(), 0.01);
    close("Mach", s.max_mach, r["max_mach"].as_f64().unwrap(), 0.01);
    close("touchdown", s.touchdown_speed_m_s.unwrap(), r["ground_hit_speed_m_s"].as_f64().unwrap(), 0.02);
}

#[test]
fn solid_a_lands_inside_the_teams_own_spread() {
    let (r, s) = reference("ref_solid_a", 84.0, "light");
    let range = r["apogee_agl_range_m"].as_array().unwrap();
    assert!(s.apogee_m > range[0].as_f64().unwrap() && s.apogee_m < range[1].as_f64().unwrap());
}

#[test]
fn solid_b_and_liquid_are_no_further_off_than_recorded() {
    let (r, s) = reference("ref_solid_b", 84.0, "calm");
    close("the second solid rocket apogee", s.apogee_m, r["apogee_agl_m"].as_f64().unwrap(), 0.13);
    let (r, s) = reference("ref_liquid", 89.3, "calm");
    close("the liquid rocket apogee", s.apogee_m, r["apogee_agl_m"].as_f64().unwrap(), 0.09);
    close(
        "the liquid rocket max q",
        s.max_dynamic_pressure_pa,
        r["max_dynamic_pressure_pa"].as_f64().unwrap(),
        0.02,
    );
}

// ---- behaviour ----

fn world(id: &str, wind: &str, elevation: f64) -> World {
    let build = Build::from_json(&real::build(id)).unwrap();
    let rocket = real::catalog().assemble(&build).unwrap();
    World::new(rocket, Environment::earth(wind, 0.0).unwrap(), pad(9.8, elevation))
}

fn run(w: &mut World, seconds: f64) {
    let end = w.time() + seconds;
    while w.time() < end {
        w.step();
    }
}

#[test]
fn stands_still_until_lit() {
    let mut w = world("first_flight", "jet_stream", 85.0);
    let before = w.sync_out().bodies[0].position_scene_m;
    run(&mut w, 20.0);
    let s = w.sync_out();
    assert!((s.bodies[0].position_scene_m - before).norm() < 1e-6);
    assert!(s.events.is_empty() && s.bodies[0].telemetry.unwrap().speed_m_s < 1e-6);
}

#[test]
fn a_stable_rocket_turns_into_the_wind() {
    let mut w = world("first_flight", "jet_stream", 90.0);
    w.sync_in(&[Command::Ignite]);
    run(&mut w, 4.0);
    let nose = w.sync_out().bodies[0].attitude_scene.rotate(superior_core::math::vec3(0.0, 1.0, 0.0));
    let [e, n, _] = w.environment.wind.at(100.0);
    // Scene z points south.
    let into_wind = -(nose.x * e - nose.z * n) / e.hypot(n);
    assert!(into_wind > 0.01, "nose {nose:?}, wind east {e} north {n}");
}

#[test]
fn repeats_exactly() {
    let fly = || {
        let mut w = world("two_step", "jet_stream", 86.0);
        w.sync_in(&[Command::Ignite]);
        run(&mut w, 60.0);
        serde_json::to_string(&w.sync_out()).unwrap()
    };
    assert_eq!(fly(), fly());
}

#[test]
fn solids_cannot_be_stopped_but_liquids_can() {
    for (id, stops) in [("first_flight", false), ("space_shot", true)] {
        let mut w = world(id, "calm", 90.0);
        w.sync_in(&[Command::Ignite]);
        run(&mut w, 2.0);
        w.sync_in(&[Command::Throttle { level: f64::NAN }, Command::Shutdown]);
        run(&mut w, 0.5);
        let s = w.sync_out();
        assert_eq!(s.bodies[0].engine_on, !stops, "{id}");
        assert!(s.bodies[0].propellant_kg.is_finite());
    }
}

#[test]
fn staging_neither_makes_nor_loses_motion() {
    let mut w = world("two_step", "calm", 88.0);
    w.autopilot.staging = false;
    w.sync_in(&[Command::Ignite]);
    run(&mut w, 12.0);
    let whole = w.sync_out().bodies[0].clone();
    w.sync_in(&[Command::Stage, Command::Shutdown]);
    w.step();
    let s = w.sync_out();
    assert_eq!(s.bodies.len(), 2);
    close("mass", s.bodies.iter().map(|b| b.mass_kg).sum(), whole.mass_kg, 1e-3);
    for b in &s.bodies {
        // Both halves still share the point where the complete rocket's tail was.
        assert!((b.position_planet_m - s.bodies[0].position_planet_m).norm() < 0.02);
        close("speed", b.telemetry.unwrap().speed_m_s, whole.telemetry.unwrap().speed_m_s, 0.02);
    }
}

#[test]
fn bad_builds_are_explained() {
    let c = real::catalog();
    let check = |t: &str| c.check(&Build::from_json(t).unwrap());
    assert_eq!(check(r#"{"stages":[{"stack":["warp_core"]}]}"#), ["unknown part: warp_core"]);
    let no_engine = check(r#"{"stages":[{"stack":["nose_von_karman","body_long"]}]}"#);
    assert_eq!(
        no_engine,
        ["stage 1 needs exactly one engine", "add a recovery bay, or the rocket cannot land"]
    );
}

#[test]
fn a_weight_set_by_hand_replaces_volume_times_density() {
    let mut catalog = real::catalog();
    let mut build = json(&real::build("ref_moon"));
    let made = |c: &Catalog, b: &Value| c.assemble(&serde_json::from_value(b.clone()).unwrap());
    let before = made(&catalog, &build).unwrap().volume.unwrap();
    // The second part of the lowest stage, and its fins.
    let low = build["stages"].as_array().unwrap().len() - 1;
    let own = catalog.weigh(build["stages"][low]["stack"][1].as_str().unwrap()).unwrap().0;
    let fins = catalog.weigh(build["stages"][low]["surface"][0]["part"].as_str().unwrap()).unwrap().0;
    build["stages"][low]["set_weights"] = serde_json::json!([{ "on": 1, "dry_kg": own + 5000.0 }]);
    build["stages"][low]["surface"][0]["dry_kg"] = (fins + 700.0).into();
    let rocket = made(&catalog, &build).unwrap();
    let v = rocket.volume.clone().unwrap();
    close("dry weight", v.dry_kg - before.dry_kg, 5700.0, 1e-9);
    close("propellant", v.propellant_kg, before.propellant_kg, 1e-12);
    close("volume", v.hardware_m3, before.hardware_m3, 1e-12);
    let flown = rocket.mass(0..rocket.stages.len(), &rocket.full_tanks()).mass;
    close("what flies is what is shown", flown, v.total_kg, 1e-9);
    // Other densities change the other parts only.
    catalog.densities.values_mut().for_each(|d| *d *= 2.0);
    let heavy = made(&catalog, &build).unwrap().stages[low].dry[1].mass;
    close("a set weight stays", heavy, own + 5000.0, 1e-12);

    for (on, kg, words) in
        [(1, 0.0, "must be between"), (1, 1e9, "must be between"), (99, 5.0, "does not exist")]
    {
        build["stages"][low]["set_weights"] = serde_json::json!([{ "on": on, "dry_kg": kg }]);
        assert!(made(&catalog, &build).unwrap_err().join("; ").contains(words));
    }
}

/// Square to the wind, fins are flat plates. Along the wind that drag is gone.
#[test]
fn fins_drag_like_plates_when_it_flies_sideways() {
    use superior_core::aero::air_load;
    use superior_core::math::{Vec3, vec3};
    let r = real::catalog().assemble(&Build::from_json(&real::build("first_flight")).unwrap()).unwrap();
    let mut bare = r.clone();
    bare.stages.iter_mut().for_each(|s| s.fins.clear());
    let env = Environment::earth("calm", 0.0).unwrap();
    let air = env.at(vec3(6_378_137.0, 0.0, 0.0)).air;
    let extra = |v: Vec3| {
        let of = |r| air_load(r, 0..1, 1.6, &air, v, Vec3::ZERO).force;
        of(&r) - of(&bare)
    };
    let f = &r.stages[0].fins[0];
    // Four fins at 45 degrees: each feels cos 45 of the wind, squared, and pushes cos 45 of that straight back.
    assert_eq!(f.count, 4);
    let area = (f.root + f.tip) / 2.0 * f.span * 4.0 * 0.5_f64.powf(1.5);
    let want = 0.5 * air.density_kg_m3 * 30.0 * 30.0 * 1.17 * area;
    let got = -extra(vec3(30.0, 0.0, 0.0)).x;
    assert!((got / want - 1.0).abs() < 1e-9, "{got} {want}");
    // Two degrees off straight flight, it is under 2% of what the fins lift.
    let a = 2.0_f64.to_radians();
    let lift = -extra(vec3(100.0 * a.sin(), 100.0 * a.cos(), 0.0)).x;
    let plate = 0.5 * air.density_kg_m3 * (100.0 * a.sin()).powi(2) * 1.17 * area;
    assert!(plate < 0.02 * lift, "{plate} of {lift}");
}
