//! Hashes the exact bits of many results, to prove the browser and server builds agree.
//! `core/check-wasm.mjs` compares the WASM value with the one from `tests/environment.rs`.

use superior_core::atmosphere::{Atmosphere, SolarActivity};
use superior_core::drone::{Drone, Flight, Loading, Mode, Order, Sticks};
use superior_core::environment::Environment;
use superior_core::rocket::{Build, Catalog};
use superior_core::wind::Wind;
use superior_core::world::{Command, LaunchPad, World};

const BUILDS: [&str; 2] =
    [include_str!("../../assets/builds/two_step.json"), include_str!("../../assets/builds/space_shot.json")];

#[unsafe(no_mangle)]
pub extern "C" fn fingerprint() -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut add = |x: f64| {
        for byte in x.to_bits().to_le_bytes() {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3);
        }
    };
    let mut atmosphere = Atmosphere::earth();
    let wind = Wind::bundled("jet_stream").unwrap();
    for (f107, ap) in [(70.0, 4.0), (133.7, 22.2), (250.0, 150.0)] {
        atmosphere.set_solar_activity(SolarActivity { f107, ap });
        for i in 0..20_000 {
            let z = -5000.0 + f64::from(i) * 77.77;
            let a = atmosphere.at(z);
            add(a.temperature_k);
            add(a.pressure_pa);
            add(a.density_kg_m3);
            add(a.speed_of_sound_m_s);
            add(a.mean_free_path_m);
            add(a.viscosity_pa_s);
            wind.at(z).into_iter().for_each(&mut add);
        }
    }
    // Whole flights: launch, staging, parachutes, landing and what breaks in it.
    for text in BUILDS {
        let rocket = Catalog::bundled().assemble(&Build::from_json(text).unwrap()).unwrap();
        let pad = LaunchPad {
            latitude_deg: 32.94,
            longitude_deg: -106.92,
            rail_length_m: 9.8,
            elevation_deg: 86.0,
            azimuth_deg: 40.0,
        };
        let mut world = World::new(rocket, Environment::earth("jet_stream", 1400.0).unwrap(), pad);
        world.sync_in(&[Command::Ignite]);
        while !world.finished() && world.time() < 2000.0 {
            world.step();
            if ((world.time() * 240.0) as u64).is_multiple_of(240) {
                for b in world.sync_out().bodies {
                    let (p, q) = (b.position_planet_m, b.attitude_scene);
                    [p.x, p.y, p.z, q.w, q.x, q.y, q.z, b.mass_kg].into_iter().for_each(&mut add);
                    for x in b.landing.iter().flat_map(|l| &l.pieces) {
                        let (p, q) = (x.position, x.attitude);
                        [p.x, p.y, p.z, q.w, q.x, q.y, q.z].into_iter().for_each(&mut add);
                    }
                }
            }
        }
        add(world.time());
        add(world.summary().apogee_m);
    }
    // A drone with a lopsided load, flown in every mode until it crashes.
    let load =
        Loading { battery: "long".into(), battery_at: [0.0, 0.0], cargo_kg: 0.7, cargo_at: [0.1, -0.05] };
    let mut drone = Flight::new(
        Drone::new(&load).unwrap(),
        Environment::earth("jet_stream", 1400.0).unwrap(),
        32.94,
        -106.92,
    );
    drone.order(Order::TakeOff);
    for i in 0..1500 {
        let mode = [Mode::Steady, Mode::Tilt, Mode::Manual][(i / 500) as usize];
        let s = |k: i32| f64::from((i / 60 * k) % 5 - 2) / 2.0;
        drone.run(1.0 / 60.0, Sticks { throttle: s(3).max(-0.4), yaw: s(7), pitch: s(1), roll: s(4) }, mode);
        let l = drone.look();
        let (p, q) = (l.position, l.attitude);
        [p.x, p.y, p.z, q.w, q.x, q.y, q.z, l.battery.left, l.battery.volts].into_iter().for_each(&mut add);
    }
    for x in drone.look().pieces.expect("it crashed").iter() {
        let (p, q) = (x.position, x.attitude);
        [p.x, p.y, p.z, q.w, q.x, q.y, q.z].into_iter().for_each(&mut add);
    }
    hash
}
