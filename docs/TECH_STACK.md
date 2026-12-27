# Tech stack

| Layer | Choice | Version checked |
|---|---|---|
| Simulation core | Rust library, `f64`, no rendering code | Rust 1.100 |
| Contacts and breaking joints | Our own, `core/src/breakup.rs` | - |
| Flight dynamics | Our own 6-DOF integrator inside the core (RK4) | - |
| Browser build | `wasm-bindgen`, running in a Web Worker | 0.2.131 |
| Rendering | TypeScript, Three.js, glTF assets | Three.js 0.188 |
| UI | HTML/CSS with anime.js, bundled by Vite | anime.js 5.1, Vite 8.4 |
| Server (later) | The same Rust core compiled natively behind a small web API | - |
| Assets | Python generator to GLB and JSON | Python 3, NumPy |

## Why
- **Score checking is solved by design.** The server re-flies a submitted build with the same core.
- **Runs from a link.** No install, which suits sharing builds.
- **Rocket flight is not a contact problem.** General physics engines use low-order integration, so we integrate
  flight ourselves.
- **Crashes need forces, not just movement.** A joint breaks when the load through it passes its strength. Our own code
  works out that load directly at every step. Rapier's joints only hold bodies together.
- **Scale.** `f64` keeps millimetres at orbital distances. The renderer gets camera-relative `f32`.

Checked on 27 Dec 2026: whole flights, landings and crashes give bit-identical results in WASM and native
builds (`node core/check-wasm.mjs`).

## Rejected
| Option | Reason |
|---|---|
| All TypeScript | Slower, and the server check would need a second implementation or runtime |
| Unity or Unreal | Heavy web builds; physics hard to run deterministically on a server |
| Bevy | Good engine, but the UI-heavy builder is easier in HTML. The core stays usable from Bevy |
| Rapier | Was the plan for contacts. Not needed: see above |
| PhysX, Jolt | Strong, but C++ to WASM adds build work and we need few contacts |

## How the core is called
In-process and synchronous, inside a worker so the page never stalls.

```
accumulator += frame_time
while accumulator >= DT:            # DT = 1/240 s
    world.sync_in(commands)         # throttle, staging, parachutes, part changes
    world.step()
    accumulator -= DT
snapshot = world.sync_out()         # transforms, telemetry, events
render(interpolate(previous, snapshot, accumulator / DT))
```

One `step(DT)`:
1. Sum gravity, thrust, aerodynamics and wind. Update mass, centre of gravity and inertia.
2. Free flight: RK4 on position, velocity, attitude and spin. A step is split when a body spins fast or
   the air damps it quickly, because one long step would then add or remove motion by itself.
3. After touching the ground: smaller steps with contact springs, friction, crumpling and soil that gives way; then the
   load on every joint, and breaks.
4. Sleep idle bodies; queue events (burnout, separation, apogee, touchdown, failure).

A body is advanced by either step 2 or step 3 in a tick, never both.

Rules: the host never changes state mid-step; time step is fixed; random numbers are seeded and
stored with the flight; the core never reads the clock. Use `libm` for `exp`, `pow`, `sin` and similar:
the standard library's versions can differ between platforms.

## Drone
`Flight` in `core/src/drone.rs` uses the same `Environment` and `step` as the rocket `World`, also at 1/240 s.
The app sends the four stick values and a flight mode for each slice of time. The core runs flight controller ->
mixer -> motors and battery -> fans -> motion. When a fan is at its limit, staying level comes first, then height,
then heading. The browser's Gamepad API reads the controller; nothing needs installing.

## Atmosphere
Air is looked up, not simulated: `atmosphere.at(altitude)` is called inside every step.

| Altitude | Method |
|---|---|
| -5 to 86 km | US Standard Atmosphere 1976: 7 bands, exact formulas |
| 86 to 1000 km | NRLMSISE-00 averages, interpolated for solar activity (F10.7 and Ap) |
| 1000 to 1500 km | Last slope extended |
| Above 1500 km | Vacuum |

The upper model is shifted by about 3% to meet US76 exactly at 86 km, fading out by 100 km, so a rocket
never feels a jump. Altitude is geometric height above sea level; wind uses height above ground.
