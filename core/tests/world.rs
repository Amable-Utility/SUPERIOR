//! World physics against exact or published answers. No rocket appears in this file, so a failure
//! here is a world fault, and a rocket mismatch with this file passing is not.

use superior_core::body::{Inertia, Load, State, step};
use superior_core::earth::Planet;
use superior_core::environment::Environment;
use superior_core::math::{Quat, Vec3, vec3};

const DT: f64 = 1.0 / 240.0;
const BALL: Inertia = Inertia { mass: 10.0, transverse: 1.0, axial: 1.0 };

fn close(got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "got {got}, want {want}");
}

fn at_rest(position: Vec3, velocity: Vec3) -> State {
    State { position, velocity, attitude: Quat::IDENTITY, spin: Vec3::ZERO }
}

fn coasting(planet: &Planet, s: &State) -> Load {
    Load { force: Vec3::ZERO, torque: Vec3::ZERO, gravity: planet.gravity(s.position), inertia: BALL }
}

/// Earth as a perfect sphere, where orbits have exact solutions.
fn round_earth() -> Planet {
    let mut f: serde_json::Value =
        serde_json::from_str(include_str!("../../assets/environment/earth.json")).unwrap();
    for j in ["J2", "J3", "J4", "J5", "J6"] {
        f["zonal_harmonics"][j] = 0.0.into();
    }
    Planet::from_json(&f.to_string()).unwrap()
}

const MU: f64 = 3.986004418e14;

#[test]
fn position_and_height_round_trip() {
    let p = Planet::earth();
    for h in [-5000.0, 0.0, 1400.0, 1e5, 1e6, 3.6e7] {
        for lat in [-90.0, -60.0, -0.001, 0.0, 32.9, 45.0, 89.99, 90.0] {
            for lon in [-179.0, -106.9, 0.0, 120.0] {
                let r = p.position(lat, lon, h);
                assert!((p.locate(r).0 - h).abs() < 1e-3, "{lat} {lon} {h}");
                let (a, b) = p.latitude_longitude(r);
                assert!((a - lat).abs() < 1e-8 && (lat.abs() == 90.0 || (b - lon).abs() < 1e-9));
            }
        }
    }
}

/// Weight on the ground: gravity less the effect of the spin. WGS-84 publishes the exact answer.
#[test]
fn surface_gravity_matches_wgs84() {
    let env = Environment::earth("calm", 0.0).unwrap();
    for (lat, want) in [(0.0, 9.780_325_335_9), (45.0, 9.806_197_769_4), (90.0, 9.832_184_937_9)] {
        let r = env.planet.position(lat, 30.0, 0.0);
        let w = env.spin();
        let weight = env.planet.gravity(r) - w.cross(w.cross(r));
        close(weight.norm(), want, 2e-5);
        // A plumb line points at right angles to sea level.
        let up = env.planet.locate(r).1.up;
        assert!((weight.unit() + up).norm() < 2e-5, "{lat}");
    }
}

#[test]
fn gravity_is_the_slope_of_its_potential() {
    // Independent form: J2 only, written out in x, y, z.
    let p = Planet::earth();
    let r = vec3(4.1e6, -2.7e6, 4.9e6);
    let d2 = r.dot(r);
    let k = 1.5 * 1.08262668e-3 * MU * 6378137.0_f64.powi(2) / d2.powf(2.5);
    let z2 = 5.0 * r.z * r.z / d2;
    let j2 = vec3(r.x * (z2 - 1.0), r.y * (z2 - 1.0), r.z * (z2 - 3.0)) * k;
    let simple = r * (-MU / d2.powf(1.5)) + j2;
    // The higher terms that remain are a few millionths of gravity.
    assert!((p.gravity(r) - simple).norm() < 6e-5);
}

#[test]
fn circular_orbit_returns_to_its_start() {
    let planet = round_earth();
    let a: f64 = 6.778e6;
    let start = at_rest(vec3(a, 0.0, 0.0), vec3(0.0, (MU / a).sqrt() * 0.6, (MU / a).sqrt() * 0.8));
    let period = std::f64::consts::TAU * (a.powi(3) / MU).sqrt();
    let n = (period / DT).round();
    let mut s = start;
    for _ in 0..n as usize {
        s = step(&s, period / n, 0.0, |s, _| coasting(&planet, s));
    }
    let miss = (s.position - start.position).norm();
    println!("400 km orbit closes to {miss:.2e} m after {period:.0} s");
    assert!(miss < 0.01);
}

#[test]
fn eccentric_orbit_keeps_energy_and_angular_momentum() {
    let planet = round_earth();
    let energy = |s: &State| s.velocity.dot(s.velocity) / 2.0 - MU / s.position.norm();
    let mut s = at_rest(vec3(6.6e6, 0.0, 0.0), vec3(0.0, 9500.0, 1000.0));
    let (e, h) = (energy(&s), s.position.cross(s.velocity));
    for _ in 0..200_000 {
        s = step(&s, 0.05, 0.0, |s, _| coasting(&planet, s));
    }
    close(energy(&s), e, 1e-11);
    assert!((s.position.cross(s.velocity) - h).norm() < 1e-11 * h.norm());
}

/// The bulge at the equator swings an orbit's plane at a rate with a known formula.
#[test]
fn equatorial_bulge_turns_the_orbit() {
    let planet = Planet::earth();
    let (a, tilt): (f64, f64) = (7.178e6, 98.6_f64.to_radians());
    let v = (MU / a).sqrt();
    let mut s = at_rest(vec3(a, 0.0, 0.0), vec3(0.0, v * tilt.cos(), v * tilt.sin()));
    let n = v / a;
    let days = 1.0;
    for _ in 0..(days * 86_400.0) as usize {
        s = step(&s, 1.0, 0.0, |s, _| coasting(&planet, s));
    }
    let h = s.position.cross(s.velocity);
    let node = h.x.atan2(-h.y).to_degrees();
    let want = (-1.5 * 1.08262668e-3 * (6378137.0 / a).powi(2) * n * tilt.cos()).to_degrees() * 86_400.0;
    println!("orbit plane turns {node:.4} deg/day, theory {want:.4}");
    close(node, want, 0.01);
}

/// Halving the step should cut the error about 16 times.
#[test]
fn integrator_is_fourth_order() {
    let planet = round_earth();
    let run = |n: usize| {
        let mut s = at_rest(vec3(6.6e6, 0.0, 0.0), vec3(0.0, 9500.0, 0.0));
        for _ in 0..n {
            s = step(&s, 3000.0 / n as f64, 0.0, |s, _| coasting(&planet, s));
        }
        s.position
    };
    let exact = run(24_000);
    let ratio = (run(100) - exact).norm() / (run(200) - exact).norm();
    assert!((13.0..20.0).contains(&ratio), "{ratio}");
}

/// Dropped from rest above the ground, a body lands east of where it started because the top of
/// the tower moves faster than its foot. Nothing in the code mentions the Coriolis effect.
#[test]
fn dropped_body_drifts_east() {
    let env = Environment::earth("calm", 0.0).unwrap();
    for lat in [0.0, 45.0, 80.0] {
        let r = env.planet.position(lat, 0.0, 1000.0);
        let mut s = at_rest(r, env.spin().cross(r));
        let mut t = 0.0;
        while env.planet.locate(s.position).0 > 0.0 {
            s = step(&s, DT, 0.0, |s, _| coasting(&env.planet, s));
            t += DT;
        }
        let foot = env.planet_attitude(t).rotate(env.planet.position(lat, 0.0, 0.0));
        let east = (s.position - foot).dot(env.planet.locate(foot).1.east);
        let g = 9.8;
        let want = env.planet.spin_rad_s * g * t.powi(3) / 3.0 * lat.to_radians().cos();
        println!("latitude {lat}: {east:.4} m east, theory {want:.4}");
        close(east, want, 0.01);
    }
}

#[test]
fn still_air_turns_with_the_ground_and_wind_adds_to_it() {
    let env = Environment::earth("jet_stream", 1400.0).unwrap();
    let r = env.planet.position(33.0, -107.0, 1400.0 + 11_000.0);
    let s = env.at(r);
    let wind = s.air_velocity - s.ground_velocity;
    close(wind.dot(s.compass.east), 55.0, 1e-12);
    assert!(wind.dot(s.compass.up).abs() < 1e-9);
    // Ground speed at 33 degrees north, from the spin alone.
    close(s.ground_velocity.norm(), 7.292115e-5 * (r.x * r.x + r.y * r.y).sqrt(), 1e-12);
}

#[test]
fn falling_body_reaches_terminal_speed() {
    let env = Environment::earth("calm", 0.0).unwrap();
    let (cd_area, mass) = (0.5, BALL.mass);
    let r = env.planet.position(45.0, 0.0, 3000.0);
    let mut s = at_rest(r, env.spin().cross(r));
    while env.planet.locate(s.position).0 > 1000.0 {
        s = step(&s, DT, 0.0, |s, _| {
            let here = env.at(s.position);
            let v = s.velocity - here.air_velocity;
            Load {
                force: v * (-0.5 * here.air.density_kg_m3 * v.norm() * cd_area),
                ..coasting(&env.planet, s)
            }
        });
    }
    let here = env.at(s.position);
    let speed = (s.velocity - here.air_velocity).norm();
    let want = (2.0 * mass * 9.803 / (here.air.density_kg_m3 * cd_area)).sqrt();
    // Slightly faster than the local value, because the thinner air above allowed more.
    close(speed, want, 0.002);
}

/// A spinning, wobbling body with no torque: momentum is fixed and the wobble must not fade.
#[test]
fn free_spin_neither_drifts_nor_fades() {
    let i = Inertia { mass: 20.0, transverse: 16.0, axial: 0.5 };
    let free =
        |_: &State, _: f64| Load { force: Vec3::ZERO, torque: Vec3::ZERO, gravity: Vec3::ZERO, inertia: i };
    for roll in [0.0, 12.0, 60.0, 120.0] {
        let mut s = State { spin: vec3(0.3, roll, 0.0), ..at_rest(Vec3::ZERO, Vec3::ZERO) };
        let momentum = |s: &State| {
            s.attitude.rotate(vec3(s.spin.x * i.transverse, s.spin.y * i.axial, s.spin.z * i.transverse))
        };
        let l0 = momentum(&s);
        for _ in 0..240 * 60 {
            s = step(&s, DT, 0.0, free);
        }
        let drift = (momentum(&s) - l0).norm() / l0.norm();
        let wobble = (s.spin.x * s.spin.x + s.spin.z * s.spin.z).sqrt();
        println!("roll {roll} rad/s for 60 s: momentum drifts {drift:.1e}, wobble 0.3 -> {wobble:.6}");
        assert!(drift < 2e-5);
        close(wobble, 0.3, 1e-4);
        close(s.spin.y, roll, 1e-12);
        // Seen from the body, the wobble turns at a known rate.
        let angle = (1.0 - i.axial / i.transverse) * roll * 60.0;
        assert!((s.spin.x / wobble - angle.cos()).abs() < 2e-3, "{} {}", s.spin.x / wobble, angle.cos());
    }
}

/// A pendulum-like restoring torque, as fins give a rocket: checks torque, spin and attitude together.
#[test]
fn small_swings_have_the_right_period() {
    let i = Inertia { mass: 20.0, transverse: 16.0, axial: 0.5 };
    let stiffness = 5000.0; // N m per radian, about a fast rocket near peak air pressure
    let mut s = State { spin: vec3(0.05, 0.0, 0.0), ..at_rest(Vec3::ZERO, Vec3::ZERO) };
    let period = std::f64::consts::TAU / (stiffness / i.transverse).sqrt();
    let n = 20.0 * period / DT;
    let mut last = 0.0;
    let mut crossings = vec![];
    for k in 0..n as usize + 50 {
        s = step(&s, DT, 0.0, |s, _| {
            let nose = s.attitude.rotate(vec3(0.0, 1.0, 0.0));
            let back = s.attitude.conj().rotate(nose.cross(vec3(0.0, 1.0, 0.0)));
            Load { force: Vec3::ZERO, torque: back * stiffness, gravity: Vec3::ZERO, inertia: i }
        });
        let tilt = s.attitude.rotate(vec3(0.0, 1.0, 0.0)).z;
        if last < 0.0 && tilt >= 0.0 {
            crossings.push((k as f64 + last / (last - tilt)) * DT);
        }
        last = tilt;
    }
    let got = (crossings[crossings.len() - 1] - crossings[0]) / (crossings.len() - 1) as f64;
    println!("swing period {got:.6} s, theory {period:.6}");
    close(got, period, 1e-4);
}
