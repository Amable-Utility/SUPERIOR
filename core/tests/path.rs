//! Drawn paths, the first estimate, and steering. Real flights are checks, never targets to tune to.

mod real;

use superior_core::environment::Environment;
use superior_core::path::{End, Estimate, Goal, Path, estimate};
use superior_core::rocket::{Build, Catalog, Rocket};
use superior_core::world::{Command, EventKind, LaunchPad, Summary, World};

fn rocket(id: &str) -> Rocket {
    real::catalog().assemble(&Build::from_json(&real::build(id)).unwrap()).unwrap()
}

const FLORIDA: LaunchPad = LaunchPad {
    latitude_deg: 28.6082,
    longitude_deg: -80.6041,
    rail_length_m: 1.0,
    elevation_deg: 90.0,
    azimuth_deg: 0.0,
};

struct Flight {
    events: Vec<(f64, usize, EventKind)>,
    summary: Summary,
    /// Furthest from the curve while climbing under power, m.
    worst_miss: f64,
    /// Ground distance from the pad at the end, m.
    range: f64,
}

impl Flight {
    fn when(&self, wanted: impl Fn(&EventKind) -> bool) -> f64 {
        self.events.iter().find(|e| e.1 == 0 && wanted(&e.2)).expect("event").0
    }
}

fn fly(id: &str, path: &Path, limit_g: Option<f64>, wind: &str) -> Flight {
    let mut w = World::new(rocket(id), Environment::earth(wind, 3.0).unwrap(), FLORIDA);
    w.autopilot.limit_g = limit_g;
    w.follow(path).unwrap();
    w.sync_in(&[Command::Ignite]);
    let curve = path.curve().unwrap();
    let mut f = Flight { events: vec![], summary: Summary::default(), worst_miss: 0.0, range: 0.0 };
    let mut along = 0;
    let mut tick = 0_u32;
    while !w.finished() && w.time() < 1500.0 {
        w.step();
        tick += 1;
        if tick.is_multiple_of(240) {
            let s = w.sync_out();
            f.events.extend(s.events.iter().map(|e| (e.time_s, e.body, e.kind)));
            let [x, y, z] = w.place_on_path().unwrap();
            if s.bodies[0].engine_on {
                let c = curve.nearest(&mut along, [x, y]);
                let miss = (y - c.at[1]) * c.along[0] - (x - c.at[0]) * c.along[1];
                f.worst_miss = f.worst_miss.max(miss.hypot(z));
            }
            f.range = x.hypot(z);
        }
    }
    f.events.extend(w.sync_out().events.iter().map(|e| (e.time_s, e.body, e.kind)));
    f.summary = *w.summary();
    f
}

fn plan(id: &str, azimuth: f64, goal: Goal, limit_g: Option<f64>) -> Estimate {
    estimate(&rocket(id), &Environment::earth("calm", 3.0).unwrap(), &FLORIDA, azimuth, goal, limit_g)
        .unwrap()
}

fn close(what: &str, ours: f64, real: f64, share: f64) {
    let off = ours / real - 1.0;
    println!("{what}: {ours:.1}, real {real:.1} ({:+.1}%)", 100.0 * off);
    assert!(off.abs() < share, "{what}: {ours} is not within {share} of {real}");
}

#[test]
fn curve_goes_through_every_point_and_leaves_straight_up() {
    let points = vec![[0.0, 0.0], [100.0, 2000.0], [9000.0, 15e3], [60e3, 50e3], [300e3, 120e3]];
    let path = Path { azimuth_deg: 90.0, points, end: End::Orbit, stop_speed_m_s: None };
    let c = path.curve().unwrap();
    for p in &path.points {
        assert!(c.points.iter().any(|q| (q.at[0] - p[0]).hypot(q.at[1] - p[1]) < 1e-6), "misses {p:?}");
    }
    assert!((c.points[0].along[1] - 1.0).abs() < 1e-12);
    assert!((c.points.last().unwrap().along[0] - 1.0).abs() < 1e-12, "an orbit starts level");
    // The bend is the turn between neighbours over the distance between them. It may jump at a
    // drawn point, where two pieces of the curve meet, so look only between those.
    for w in c.points.windows(3) {
        if path.points.iter().any(|p| w.iter().any(|q| (q.at[0] - p[0]).hypot(q.at[1] - p[1]) < 1e-6)) {
            continue;
        }
        let d = (w[2].at[0] - w[0].at[0]).hypot(w[2].at[1] - w[0].at[1]);
        let turn = w[0].along[0] * w[2].along[1] - w[0].along[1] * w[2].along[0];
        let middle = (w[0].bend + w[2].bend) / 2.0;
        assert!((turn / d - middle).abs() < 0.12 * middle.abs() + 1e-6, "{} vs {middle}", turn / d);
    }
}

#[test]
fn bad_paths_are_explained() {
    let path = |points| Path { azimuth_deg: 90.0, points, end: End::Coast, stop_speed_m_s: None };
    for (points, word) in [
        (vec![[0.0, 0.0]], "two points"),
        (vec![[5.0, 0.0], [10.0, 900.0]], "start at the pad"),
        (vec![[0.0, 0.0], [0.0, 900.0], [0.0, 900.0]], "same place"),
        (vec![[0.0, 0.0], [0.0, -5.0]], "below the ground"),
        (vec![[0.0, 0.0], [f64::NAN, 5.0]], "not a number"),
    ] {
        assert!(path(points).check().iter().any(|e| e.contains(word)), "{word}");
    }
    let mut w = World::new(rocket("two_step"), Environment::earth("calm", 0.0).unwrap(), FLORIDA);
    assert!(w.follow(&path(vec![[0.0, 0.0], [0.0, 900.0]])).unwrap_err().contains("cannot steer"));
}

/// Apollo 11, NASA SP-4029: launch direction 72.058 degrees, orbit 185 km up.
#[test]
fn saturn_v_reaches_orbit_like_apollo_11() {
    let e = plan("saturn_v", 72.058, Goal::Orbit { height_m: 185e3 }, Some(4.0));
    assert!(e.reaches);
    let f = fly("saturn_v", &e.path, Some(4.0), "calm");
    assert!(f.worst_miss < 500.0, "strayed {} m", f.worst_miss);
    let Some(&(_, _, EventKind::Orbit { low_m, high_m, inclination_deg })) =
        f.events.iter().find(|e| matches!(e.2, EventKind::Orbit { .. }))
    else {
        panic!("no orbit")
    };
    close("orbit low, km", low_m / 1e3, 183.2, 0.03);
    close("orbit high, km", high_m / 1e3, 185.9, 0.03);
    close("tilt of the orbit, deg", inclination_deg, 32.521, 0.03);
    close("first stage cutoff, s", f.when(|e| matches!(e, EventKind::Burnout { stage: 3 })), 161.63, 0.08);
    close("second stage cutoff, s", f.when(|e| matches!(e, EventKind::Burnout { stage: 2 })), 548.22, 0.08);
    // 735.17 pounds per square foot.
    close("highest air pressure, kPa", f.summary.max_dynamic_pressure_pa / 1e3, 35.2, 0.15);
}

/// Mercury-Redstone 3. Height, range and speed over the ground from NASA SP-4001, appendix 3.
#[test]
fn redstone_flies_like_freedom_7() {
    let goal = Goal::Height { height_m: 187.5e3, stop_speed_m_s: Some(1996.4) };
    let e = plan("mercury_redstone", 105.0, goal, None);
    let f = fly("mercury_redstone", &e.path, None, "calm");
    close("engine stop, s", f.when(|e| matches!(e, EventKind::EngineStop { .. })), 142.0, 0.08);
    close("top of the flight, km", f.summary.apogee_m / 1e3, 187.5, 0.03);
    close("range, km", f.range / 1e3, 487.3, 0.05);
    close("hardest push up, g", f.summary.max_felt_acceleration_m_s2 / 9.80665, 6.3, 0.12);
    close("hardest push down, g", f.summary.max_entry_g, 11.0, 0.1);
    assert!(f.summary.touchdown_speed_m_s.unwrap() < 12.0, "the parachutes work");
}

#[test]
fn an_edited_path_is_followed_in_wind() {
    let goal = Goal::Height { height_m: 187.5e3, stop_speed_m_s: Some(1996.4) };
    let mut path = plan("mercury_redstone", 105.0, goal, None).path;
    // Stretch the whole path outwards, as a player would by dragging a lasso selection.
    path.points.iter_mut().for_each(|p| p[0] *= 1.25);
    let f = fly("mercury_redstone", &path, None, "jet_stream");
    assert!(f.worst_miss < 900.0, "strayed {} m", f.worst_miss);
    assert!(f.range > 500e3, "a flatter path goes further");
}

#[test]
fn a_goal_out_of_reach_is_admitted() {
    let e = plan("mercury_redstone", 90.0, Goal::Orbit { height_m: 200e3 }, None);
    assert!(!e.reaches);
}

/// At these heights the planner used to settle on a detour that shot far up and fell back to the orbit's
/// height. The rocket was then declared in orbit while on its way into the ground.
#[test]
fn the_planner_goes_to_orbit_without_a_detour() {
    let mut spare = f64::INFINITY;
    for km in [160.0, 185.0, 200.0, 300.0, 400.0, 600.0] {
        let e = plan("gemini_booster", 90.0, Goal::Orbit { height_m: km * 1e3 }, Some(6.0));
        assert!(e.reaches);
        let top = e.track.iter().map(|t| t[1]).fold(0.0, f64::max);
        assert!(top < (km + 40.0) * 1e3, "{km} km: it climbs to {top} m first");
        // A higher orbit always costs more.
        assert!(
            e.spare_delta_v_m_s < spare,
            "{km} km leaves {} m/s, a lower one {spare}",
            e.spare_delta_v_m_s
        );
        spare = e.spare_delta_v_m_s;
    }
    let e = plan("gemini_booster", 90.0, Goal::Orbit { height_m: 200e3 }, Some(6.0));
    let f = fly("gemini_booster", &e.path, Some(6.0), "light");
    let orbit = f.events.iter().find_map(|e| match e.2 {
        EventKind::Orbit { low_m, high_m, .. } => Some((low_m, high_m)),
        _ => None,
    });
    let (low, high) = orbit.expect("it reaches orbit");
    assert!(low > 185e3 && high < 215e3, "{low} to {high}");
}

/// As fast as an orbit but pointing up or down is not an orbit.
#[test]
fn an_orbit_that_dips_into_the_air_does_not_count() {
    let points = vec![[0.0, 0.0], [2e3, 20e3], [150e3, 250e3], [500e3, 700e3], [900e3, 800e3]];
    let path = Path { azimuth_deg: 90.0, points, end: End::Orbit, stop_speed_m_s: None };
    let f = fly("gemini_booster", &path, Some(6.0), "calm");
    for e in &f.events {
        if let EventKind::Orbit { low_m, .. } = e.2 {
            assert!(low_m > 100e3, "called an orbit with its low point at {low_m} m");
        }
    }
}

/// Our own rockets do what their descriptions promise.
#[test]
fn our_rockets_reach_their_goals() {
    let goal = Goal::Height { height_m: 180e3, stop_speed_m_s: Some(1950.0) };
    let e = plan("lantern", 100.0, goal, None);
    let f = fly("lantern", &e.path, None, "calm");
    println!("lantern: {:?}", f.summary);
    assert!(f.summary.apogee_m > 100e3, "it gets to {} m", f.summary.apogee_m);
    assert!(f.summary.touchdown_speed_m_s.unwrap() < 12.0, "the parachutes work");
    for (id, height_m, limit) in [("meridian", 190e3, 4.0), ("tandem", 200e3, 6.0)] {
        let e = plan(id, 80.0, Goal::Orbit { height_m }, Some(limit));
        let f = fly(id, &e.path, Some(limit), "calm");
        let orbit = f.events.iter().find(|e| matches!(e.2, EventKind::Orbit { .. }));
        println!("{id}: spare {} m/s, {orbit:?}", e.spare_delta_v_m_s);
        assert!(orbit.is_some(), "{id} does not reach orbit");
    }
}
