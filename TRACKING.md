# Tracking

Update this file whenever something is finished, decided or found broken.
Status: `done`, `next`, `todo`, `blocked`.

## Now
**Phase 2, the Rust flight core: started.** The atmosphere layer is done. Next up is the build assembler.

## Assets
| Item | Status | Where |
|---|---|---|
| Low-detail Earth, clouds, atmosphere shell | done | `assets/models/planet/earth.glb` |
| Full-scale Earth physics (WGS-84, J2-J6, rotation) | done | `assets/environment/earth.json` |
| 1/10 radius sandbox Earth (optional) | done | `assets/environment/earth_small.json` |
| Atmosphere data, ground to space | done | `assets/environment/atmosphere.json` |
| Wind profiles and turbulence | done | `assets/environment/wind.json` |
| Ground surfaces, launch sites, terrain, land mask | done | `assets/environment/` |
| Launch pad, hangar, ground station, props | done | `assets/models/scenery/` |
| 4 reference rockets | done | `assets/vehicles/`, `assets/models/vehicles/` |
| 16-part builder kit | done | `assets/parts/catalogue.json`, `assets/models/parts/` |
| 4 engine presets, propellant cards | done | `assets/propulsion/` |
| Drag tables, materials, parachutes | done | `assets/aero/`, `assets/materials/`, `assets/models/recovery/` |
| Build file format, snap rules, 4 starter rockets | done | `assets/builds/`, `tools/assetgen/assembly.py` |
| Sounds, exhaust plumes, UI art | todo | |

## Flight core (phase 2)
| Step | Status |
|---|---|
| Cargo workspace | done, `core/` |
| Atmosphere: `Atmosphere::at(h)` for temperature, pressure, density, speed of sound, mean free path | done, `core/src/atmosphere.rs` |
| Steady wind by height | done, `core/src/wind.rs` |
| Build assembler matching `assembly.py` | next |
| `World` with command queue, fixed `step(dt)`, event buffer | todo |
| 6-DOF flight: gravity harmonics, rotation, thrust, drag, lift, damping, using the air and wind above | todo |
| Free-molecular drag for thin air (`Air::flow_regime` already says when) | todo |
| Seeded Dryden turbulence | todo |
| Rapier contacts: pad, rail, ground, stage separation, landing | todo |
| Regression tests against the reference flights | todo |
| WASM build running in a Web Worker | todo |

## Accuracy checks
| Check | Ours | Source | Status |
|---|---|---|---|
| LV3.1 apogee | 4745 m | 4727 m (OpenRocket) | within 0.4% |
| LV3.1 maximum Mach | 1.135 | 1.133 | within 0.2% |
| LV3.1 centre of pressure | 2.737 m | 2.735 m | match |
| LV3.1 centre of gravity, loaded | 2.437 m | 2.375 m | 1.6% of length |
| LV3.1 transverse inertia, loaded | 37.0 kg m2 | 48.7 kg m2 | **24% low, open** |
| Hyak-1 stability, loaded / burnout | 2.15 / 4.65 cal | 2.3 / 4.85 cal (UVic plot) | close |
| Hyak-1 maximum Mach | 1.97 | 1.88 | 5% high |
| Hyak-1 apogee | 10.46 km | 9.26 km | **13% high, open** |
| Matterhorn apogee | 3779 m | 3482-3853 m (three EPFL simulations) | in range |
| Matterhorn maximum speed | 316 m/s | 263-284 m/s | **11% high, open** |
| Matterhorn centre of pressure | 1.850 m | 1.919 m | 2.6% of length |
| LV4 maximum dynamic pressure | 130.8 kPa | 126.2 kPa | within 4% |
| LV4 apogee | 128.6 km | 100.3 km | **too high, open** |
| Air below 86 km | - | US76 published values | within 0.1% |
| Air density at 110-500 km, average Sun | - | Vallado's table | within 30% |
| Browser and native air and wind values | - | each other | bit-identical |

All "ours" flights are vertical point-mass estimates, not the real core. The sources are themselves
simulations, not measured flights.

## Known issues
1. **LV4 and Hyak-1 fly too high.** Their teams simulated inclined launches; ours goes straight up.
   LV4 also has a coarse 6-point drag table. How much each cause contributes is not known. Re-test with
   the 6-DOF core before trusting LV4, Hyak-1 or Space Shot altitudes.
2. **LV3.1 inertia disagrees with OpenRocket.** Cause not confirmed. Compare again once the core exists.
3. **Player builds all borrow the Hyak-1 drag table** (real data to Mach 3, held constant above).
   LV3.1 drag above Mach 1.13 is that same table, scaled.
   The core needs a drag build-up from the actual parts.
4. **Matterhorn's thrust curve shape is estimated** (its impulse, burn time and masses are not).
   That may explain the high maximum speed.
5. **The atmosphere is an average.** Below 86 km there is no weather, season or latitude. Above it, solar
   activity is modelled, but day and night, season and latitude are averaged out. Matters for orbits,
   not for suborbital flights.

## Log
- **2026-12-27** Read the handoff and idea files. Studied PSAS and OpenRocket sources. Chose the
  stack and confirmed that Rapier f64 with cross-platform determinism type-checks for WASM. Goal
  changed to hyper-realistic, then to a build-a-rocket simulator. Built the assets, build format,
  tests and previews. Read the Hyak-1 and Matterhorn competition reports and replaced an estimated
  rocket with both.
- **2026-12-27** Added the atmosphere layer as the first part of the Rust core: US76 below 86 km and
  NRLMSISE-00 above, plus steady wind. Replaced the old upper-air table, which gave zero pressure and
  a constant speed of sound above 86 km. Reference flights did not change noticeably.
