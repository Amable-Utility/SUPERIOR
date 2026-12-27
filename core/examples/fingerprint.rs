//! Hashes the exact bits of many results, to prove the browser and server builds agree.
//! `core/check-wasm.mjs` compares the WASM value with the one from `tests/environment.rs`.

use superior_core::atmosphere::{Atmosphere, SolarActivity};
use superior_core::wind::Wind;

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
    hash
}
