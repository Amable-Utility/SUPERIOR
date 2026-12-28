# Tracking

Update this file whenever something is finished, decided or found broken.
Status: `done`, `next`, `todo`, `blocked`.

## Now
**Online as a private page** (`app/`): a main menu with ROCKET TEST (Build, Path and Fly screens) and DRONE TEST.
The rocket test now starts on an **empty base** and has a **part maker** (`docs/PART_MAKER.md`, steps 1 to 4): draw noses, tubes,
tanks, engines, parachute bays and fins, with their properties worked out live. Drag comes from each rocket's own shape.
Next: more ready-made parts, wrecks that slide, then crashes by force direction. The long goal (owner): match and surpass every
open source rocket program, see `docs/BEAT_THE_REST.md`; the owner asks for every feature on OpenRocket's own list
(openrocket.info/features.html). After that, only if the owner agrees: flying on after reaching orbit.
Rule for this phase (owner): prove the world physics alone, then compare rockets with their sources and
trace every mismatch. Never tune to match.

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
| Real rocket parts: 69 parts for Mercury-Redstone, Saturn V, Shuttle, Gemini, Agena, Centaur | done | `tools/assetgen/realparts.py` |
| Weight of every part from volume x density | done, still too light | `tools/assetgen/weights.py`, `assets/materials/densities.json` |
| Insides of 55 parts, basic and life size | done | `tools/assetgen/interiors.py`, `cabins.py`, `docs/ROCKET_INTERIOR.txt` |
| Lunar module cabin, ribs in fins and wings | todo, low priority | |
| Sounds, exhaust plumes, UI art | todo | |

## Flight core (phase 2)
| Step | Status |
|---|---|
| Cargo workspace | done, `core/` |
| Atmosphere: `Atmosphere::at(h)` for temperature, pressure, density, speed of sound, mean free path | done, `core/src/atmosphere.rs` |
| Steady wind by height | done, `core/src/wind.rs` |
| World physics without rockets: gravity, rotating Earth, free bodies | done, `earth.rs`, `environment.rs`, `body.rs` |
| Build assembler matching `assembly.py` | done, `core/src/rocket.rs` |
| Engines | done, `core/src/propulsion.rs` |
| Air forces at any angle, spin damping, parachutes | done, `core/src/aero.rs` |
| `World`: commands, fixed step, rail, staging, events, snapshot | done, `core/src/world.rs` |
| Comparison with the sources | done, `cargo run --release --example compare` |
| Volume and weight of a finished rocket, added up once | done, `Volume` in `core/src/rocket.rs` |
| Path planning, hand-edited curves and steering | done, `path.rs`, `guidance.rs` |
| Calls from the app to the core | done, `bridge/` |
| Joints that break, and hitting the ground | done, `core/src/breakup.rs`, `joints.rs`. Our own code, not Rapier |
| Stages bumping into each other or the tower | todo |
| Seeded Dryden turbulence | done, `core/src/wind.rs`. Strength and likeness over distance checked against the model |
| Free-molecular drag for thin air (`Air::flow_regime` already says when) | todo |
| Drag worked out from the actual parts | done, `core/src/drag.rs`. Up to 35% high near the speed of sound for one rocket, see the log |
| WASM build running in a Web Worker | todo. The core already gives identical results in WASM |

Speed: about 3 microseconds per step natively, so a 5-minute flight takes 0.2 s.

## Drone test
| Step | Status |
|---|---|
| "Kestrel", our own four-fan drone: sizes, weights, motors, 3 batteries, cargo | done, `assets/drone/kestrel.json` |
| Fans: thrust and power from blade and air-flow theory, climb, sinking, wind, ground effect | done, `core/src/drone.rs` |
| Motors and battery: voltage drops under load, slow drain, warning at 20%, lands itself at 6% | done, `core/src/drone.rs` |
| Weight anywhere on the drone: balance point and turning inertia from battery and cargo position | done |
| Flight controller and mixer: sticks -> wanted lean and climb -> each fan. It is not told where the weight is | done |
| PS4 controller (mode 2, like most drone transmitters), keyboard, on-screen sticks | done, `app/src/gamepad.ts`, `app/src/screens/drone.ts` |
| Hitting trees, rocks and buildings, breaking apart | done, `core/src/drone/rig.rs`, `app/src/field.ts` |
| Gusts, uneven ground | todo |

`cargo test --test drone`. Numbers in still air with no cargo:

| Battery | Weight | Hover power | Hover time |
|---|---|---|---|
| Small | 1.43 kg | - | 42 min |
| Long flight | 1.88 kg | 175 W | 59 min |
| Extra long | 2.32 kg | 233 W | 67 min |

In flight each fan settles within 0.6% of the speed worked out on paper, also with lopsided loads.

## Joints that break
Each part is stiff. Joints between parts have a strength for pulling, squeezing, pushing sideways, bending and
twisting. At every step the core cuts each joint on paper, works out the load that goes through it, and breaks it
when the loads together pass its strength. `cargo test --test breakup`, `cargo run --release --example drop`,
`--example bump` (drone), `--example crash -- first_flight packed`.

- **Rocket joints** get their strength from the weaker wall next to them: diameter, thickness and metal, less 30%
  for the rivets. Fins break at their root. In the game: Build, tab "Joints".
- **Drone joints** come from screw sizes, tape and blade roots in `assets/drone/kestrel.json`. In the game: "How much force breaks it".
- **Known values**: M3 screws of class 8.8 (ISO 898-1, 4,020 N), 3M tape SJ3533N (15.2 N/cm2 sliding), handbook metals.
- **Estimates**: carbon, panels, glass fibre, blade nylon, rubber, how springy each part is, firm clay soil (it gives way at 1.03 MPa).

| Drone joint, 0.3 kg cargo | Push at the far end that breaks it |
|---|---|
| Propeller blade | 20 N |
| Battery strap | 87 N |
| Camera mount | 93 N |
| Cargo strap | 117 N |
| Leg | 157 N |
| Arm | 488 N |
| Motor | 2,897 N |

| Rocket | Way down | Hits at | Joints broken |
|---|---|---|---|
| First Flight | parachute | 6.5 m/s | 0 |
| Two Step | parachute | 6.5 m/s | 0 |
| Hybrid Hauler | parachute | 8.2 m/s | 5 |
| Space Shot | parachute | 11.2 m/s | 7 |
| First Flight | parachutes packed | 25.6 m/s | 5 |
| Hybrid Hauler | parachutes packed | 27.2 m/s | 6 |
| Space Shot | parachutes packed | 29.3 m/s | 8 |

A rocket standing under its own weight, or dropped at 0.5 m/s, breaks nothing. No strength was changed to get these results.

## World physics checks (no rocket involved)
`cargo test --test world`. All pass.

| Check | Ours | Expected |
|---|---|---|
| 400 km orbit returns to its start | 5 micrometres off after 93 minutes | exact |
| Orbit plane turned by Earth's bulge | 0.9905 deg/day | 0.9854 (first-order theory) |
| Eastward drift of a dropped body, latitude 0 / 45 / 80 | 0.6956 / 0.4910 / 0.1205 m | 0.6972 / 0.4908 / 0.1201 m |
| Gravity at the surface, all latitudes | - | WGS-84, within 0.002% |
| Swing period of a finned body | 0.355431 s | 0.355431 s |
| Free wobble while spinning at 19 rev/s for 60 s | 0.3 -> 0.299998 rad/s | unchanged |
| Air below 86 km | - | US76, within 0.1% |
| Air density at 110-500 km, average Sun | - | Vallado's table, within 30% |
| Browser and native, whole flights | - | bit-identical |

## Rocket checks against their sources
Full 6-DOF flights with each team's own launch inputs. The sources are simulations too, not measured
flights.

| Rocket | Value | Ours | Source | Difference |
|---|---|---|---|---|
| LV3.1 | apogee | 4747 m | 4727 m | +0.4% |
| | maximum speed | 374.8 m/s | 373.8 m/s | +0.3% |
| | time to apogee | 29.93 s | 29.84 s | +0.3% |
| | landing speed, no wind | - | 5.12 m/s | within 2% |
| | transverse inertia, loaded | 37.0 kg m2 | 48.7 kg m2 | **-24%, open** |
| Matterhorn | apogee | 3550 m | 3482, 3486, 3853 m | in range |
| | maximum speed | 313 m/s | 263-284 m/s | **+10%, open** |
| LV4 | apogee | 107.9 km | 100.3 km | **+7.6%, open** (was +28%) |
| | maximum dynamic pressure | 124.7 kPa | 126.2 kPa | -1.2% |
| | thrust at burnout | 16.57 kN | 16.56 kN | +0.1% |
| Hyak-1 | apogee | 10.35 km | 9.26 km | **+12%, open** |
| | maximum speed | 649 m/s | 618 m/s | **+5%, open** |
| | stability, loaded / burnout | 2.15 / 4.65 cal | 2.3 / 4.85 cal | close |

### Real rockets
Weights are ours, paths are planned by the core and flown in calm air.

| Rocket | Asked for | Flown |
|---|---|---|
| Saturn V | 185 km orbit | 182.7 x 187.4 km, inclination 33.1 deg |
| Mercury-Redstone | 187 km high | 189.0 km, lands at 10.2 m/s |
| Gemini booster | 185 km orbit | 173.7 x 196.4 km |

### What caused each mismatch
| Found | Where the fault was | Fixed |
|---|---|---|
| Wobble faded by itself at high spin | world physics (step too long) | yes, long steps are split |
| LV4 drag 30-45% too low: we had copied PSAS's demo table, not the model they flew | source input | yes, `make_lv4_drag.py` |
| LV4 engine: "vacuum" thrust was really thrust at burnout; film-coolant loss was missing | source input | yes |
| LV3.1 landed 5% too fast: the main parachute replaced the drogue instead of joining it | rocket system | yes |
| Leftover liquid spread along the whole tank at burnout | rocket system (`assembly.py`) | yes |
| Matterhorn: EPFL entered 1011 mbar at a 1,401 m site, which is sea-level air | source input | flown with their input; real air gives 3750 m |
| LV4 rail exit 22.8 against 31.0 m/s: their result needs an 18.3 m rail, their code says 9.8 m | source disagrees with itself | no, kept 9.8 m |

## Known issues
1. **Hyak-1 flies 12% too high, cause not found.** Launch tilt explains only about 1%. From the report's
   own burnout speed and height, our drag gives 9.3-9.5 km against its 9.26 km, so the gap opens during
   the burn. Sea-level air, as in Matterhorn's case, would bring apogee, time and Mach within about 1%,
   but the report says the real site altitude was used, so this is a suspicion only. Our thrust curve was
   read from a plot by eye.
2. **LV4 is still 7.6% high.** Not yet modelled: PSAS's wind, thruster firings and extra drag at an angle.
3. **Matterhorn's thrust curve shape is estimated** (its impulse, burn time and masses are not). That may
   explain the high maximum speed; a 5.4 s burn, as in an older listing, lowers it to about 300 m/s.
4. **LV3.1 inertia disagrees with OpenRocket.** Cause not confirmed. It does not affect the values above.
5. **Drag from shape** (`core/src/drag.rs`, handbook formulas, nothing fitted). Against the published tables: LV3.1 and LV4 within
   14% below and above the speed of sound, up to 35% too high close to it (Mach 0.9 to 1.3). Hyak-1 comes out 30 to 85% higher than
   its table: its fins are 10 mm thick and we assume plain rounded edges, the table was read off a chart. The cause is not proven.
   Reference rockets still fly on their published tables. Left out: rivets, cable tunnels, exhaust filling the space behind the engine.
   LV3.1 drag above Mach 1.13 is the Hyak-1 table, scaled.
6. **The atmosphere is an average.** Below 86 km there is no weather, season or latitude. Above it, solar
   activity is modelled, but day and night, season and latitude are averaged out. Matters for orbits,
   not for suborbital flights.
7. **Rocket weights are too light, and stay so** (owner, 2026-12-27: they fly well, so leave them): S-IVB dry -33%, service module -34%, Redstone and S-II about -24%.
   Propellant is within 2%. See `docs/ROCKET_INTERIOR.txt`. With the published weights set by hand, the
   Saturn V reaches the same orbit (183 x 187 km) with 3,467 m/s to spare instead of 4,303, and the
   Redstone the same height (189 km). Most engines include a "fittings" piece that fills the gap to the
   published engine weight, so those weights are published ones, not worked out from shapes.
8. **The Mercury capsule comes back at 14.9 g.** Shepard's flight was about 11 g (not checked against a source).
9. **High orbits come out lopsided for the Saturn V**: asked for 800 km it gets 514 x 1,117 km, because the
   engines stop at orbital speed while it is still climbing. Up to 400 km it is within about 15 km.
10. (Solved: rivets floating beside the Mercury capsule.)
11. Not tested in the game yet: sound, replays, dragging single path points, speed on a real graphics card.
12. **The PS4 controller was only tested with a simulated one**, not a real one. The web page is allowed to use controllers in
    Chrome-like browsers. Firefox and Safari are not checked.
13. **Several drone values are estimates**: how much power the propellers waste, motor losses and body drag. They are
    marked in `assets/drone/kestrel.json`.
14. **The hills are made up**, not the real ones of each place, and wrecks do not slide down them. See `docs/GRAPHICS.md`.
15. **Crashes are simplified.** Parts do not bend or dent before they break, only ends crumple. Loose parts pass through each
    other. All ground is firm clay, also where the picture shows sea. There is no fire or explosion. Joints break only on
    hitting something, not from air pressure in flight.
16. **Hybrid Hauler and Space Shot break some joints under their parachutes.** They come down at 8.2 and 11.2 m/s. Their
    parachutes are too small for their weight, or the strength of their joints is too low. Cause not checked.

## Log
- **2026-12-27** Read the handoff and idea files. Studied PSAS and OpenRocket sources. Chose the
  stack and confirmed that Rapier f64 with cross-platform determinism type-checks for WASM. Goal
  changed to hyper-realistic, then to a build-a-rocket simulator. Built the assets, build format,
  tests and previews. Read the Hyak-1 and Matterhorn competition reports and replaced an estimated
  rocket with both.
- **2026-12-27** Added the atmosphere layer as the first part of the Rust core: US76 below 86 km and
  NRLMSISE-00 above, plus steady wind. Replaced the old upper-air table, which gave zero pressure and
  a constant speed of sound above 86 km. Reference flights did not change noticeably.
- **2026-12-27** Built and proved the world physics on its own, then the rocket system on top of it:
  assembler, engines, air forces, parachutes, staging and `World`. Compared all four reference rockets
  with their sources and traced the mismatches. LV4's error fell from 28% to 8%, all from wrong source
  data. An earlier guess, that tilted launches explain the high altitudes, was wrong.
- **2026-12-27** Added real rocket parts weighed from material densities, path planning, steering and the
  bridge to the app. Studied the insides of the rockets, which showed tanks overlapping and pieces that
  were never weighed; fixed both. The finished rocket's volume is now added up once and gives its weight.
  NASA's Apollo capsule model turned out to have the wrong shape, so we make our own.
- **2026-12-27** First playable app. Shadows come from plain outlines and are redrawn only when something
  changes: the Saturn V on the pad went from 503,000 to 152,000 triangles.
- **2026-12-27** Players can type in the empty weight of any part, one by one. It replaces volume times
  density for that part; its volume and balance point stay. Fixed the planner: it stopped at the first path
  that reached the orbit's height, for Gemini at 200 km a detour up to 583 km. Its end was also only checked
  every quarter second, which threw the search off. "In orbit" now also needs a low point above 100 km. An
  undo right after a change could leave the old density in the core; fixed.
- **2026-12-27** Added a drone to fly and a main menu. The drone uses the same air, gravity and motion code as
  the rockets; rocket flights stayed bit-identical. The sticks go to a flight controller, which decides the
  speed of each fan. Moving the battery or cargo makes the nearest fans work harder. The rocket's models are now
  only loaded when someone picks ROCKET TEST.
- **2026-12-27** Every part now has joints that break in a hard crash, for rockets and the drone. The first version broke
  rockets that landed safely under a parachute. Cause: the ground was as hard as rock. Soil now gives way at a textbook strength.
  The game shows what force each joint takes, and after a crash which ones broke and with how much load. Added a crash test
  that keeps the parachutes packed. The browser still gives bit-identical results. Planned the graphics round.
- **2026-12-27** Graphics step 1, light. Everything is lit by the same sun and sky, reflections come from our own sky, the
  player picks a time of day, and trees and buildings throw real shadows. How it works is in `docs/GRAPHICS.md`.
- **2026-12-27** Graphics step 2, textures: metal, paint, carbon, concrete, soil, grass and more, all drawn by our own code. Seams,
  rivets, frost and soot on the rockets. Removed the Mercury capsule's floating rivets.
- **2026-12-27** Graphics step 3, land and plants. Hills around the desert sites, and what flies into one hits it: new tests land a
  rocket and the drone on a slope. Three kinds of trees, boulders, and grass that bends in the wind.
- **2026-12-27** Graphics step 4, blending: haze on everything, dust, scorch marks below the engines, worn ground around the pads, and
  a beach with waves.
- **2026-12-27** Graphics step 5, volumetrics: clouds to fly through with shadows and sun shafts, morning mist, and smoke that the
  flame lights up. Off at the lowest quality.
- **2026-12-27** Graphics step 6, sound: wind, sea, birds, crickets, and a roar that arrives late and echoes. All worked out by our
  own code. The sound button now also silences the surroundings at once.
- **2026-12-27** Performance check after all graphics steps: lowest level about as fast as before, highest two to three times
  heavier, all limits kept. Numbers in `docs/GRAPHICS.md`. Not measured on a real graphics card.
- **2026-12-27** The whole interface was reworked after a picture the owner gave for the placement. Title and status chip top left,
  steps top right, everything else in one panel at the bottom that can be hidden. Slate glass, one typeface, two weights, no bright
  colours. Build has four tabs: Parts (cards with pictures and an Add or Replace button), Rocket, Materials, Joints. "Replace" is offered
  for parts of the same kind that fit in the place of the picked one. It checks widths, not what a tank holds, so the status chip can ask for a fix.
  Pictures of parts are drawn by the game itself, once, when a card comes into view (`app/src/view/pictures.ts`).
- **2026-12-27** Next big step written down, not started: an in-game part maker with an empty base, then sliding wrecks and crashes by force
  direction. The full plan, checks and open questions are in `docs/PART_MAKER.md`. Read it first.
  Also: credits moved to an About window on the main menu, and the result buttons no longer cover the damage list.
- **2026-12-27** First batch from OpenRocket's feature list (`docs/BEAT_THE_REST.md`). Fins can be elliptical, a free outline or tubes, and
  can lean to spin the rocket. A free outline flies as the four-sided fin with the same area, span and mean chord, the usual handbook
  way. Gusts follow the Dryden model; the same seed gives the same gusts. A new tab "Air and balance" shows what each part does to
  weight, drag, stability and spin, and lets the player type in balance points and drag. Flights have graphs, a table, a CSV file and
  a comparison with earlier flights. Shapes can be saved as OBJ. Seen while testing: a home-made rocket turned over near Mach 4 even
  without wind, because its fins grip less there and it became unstable. That follows from the formulas and is not an error. The Build
  screen now flies every change in the background, shows height, speed, load and least stability, and warns. "Improve this rocket"
  tries many flights with small changes (pattern search) for the highest, fastest or lightest rocket that stays stable. It works for
  rockets that fly straight off the rail, not for steered ones.
- **2026-12-28** Flew RocketPy's example rocket Calisto from its published inputs, first try, nothing tuned: 3309 m above the pad after
  25.9 s, 285.9 m/s. RocketPy itself gives 3306 m and 285.9 m/s in the same air (`docs/CALISTO_COMPARISON.md`).
- **2026-12-28** Calisto again with our own drag from shape: 3080 m, 6.9% under the flight with the published drag file. The main cause is the
  roughness of the skin, which we fix at ordinary paint and nobody published for Calisto. Above Mach 1 our drag is 15 to 19% below the
  file. Checked against measurements of the RM-10 rocket (NACA 1160): our body drag is not too low up to Mach 2, so the likely cause is the fins,
  whose thickness and edges are not published; not proven. Weak spots found: suction behind tapered tails near Mach 1.5 (too strong) and
  nose pressure beyond Mach 2 (too weak). Next: let the player choose surface finish and fin edges. Details in `docs/CALISTO_COMPARISON.md`.
- **2026-12-28** Owner's list, steps 1 to 3. Cards show the **exact** width of the ends that join (304.8 mm, not 0.30 m), and problems name both
  widths. No automatic adapters. A checkbox below the status chip, **Disable precision fitting**, lets any widths join; steps in the
  outline stay and the air pushes on them. It is saved with the rocket. Add and Swap are both offered. A tank can no longer be put
  straight under an engine. The part maker has six new kinds: wings, capsule, escape tower, electronics, payload, thrusters; and
  engines can be solid, hybrid or electric, scaled from the presets. Thrusters are weight only: the flight core does not turn a
  rocket with them, ready-made ones included.
- **2026-12-28** The sky changes on the way up: real stars, five planets and the Moon where they stood on 20 March 2025, the Milky Way, satellites,
  aurora, glowing air, NASA's Earth by day and town lights by night, and weather that looks like weather from above. Short
  notices at 12, 50, 100 and 420 km and higher. Nearly all of it runs on the graphics card (4 draw calls more).
- **2026-12-28** Read OpenRocket's documentation (openrocket.readthedocs.io) for ideas, at the owner's wish. We take the published science it
  names, not its text or code.
- **2026-12-28** Steps from OpenRocket's list. **Many flights**: the rocket flies up to 10,000 times with small chance differences; a map shows
  where it and its dropped stages land, and a table what decides that. **Real weather** from a file: wind, temperature and pressure.
  **Air tables**: drag and lift by Mach number in place of ours; ours can be saved in the same form. **Surface** for each part or stage and
  **edges** for own fins. All methods and their sources now stand in `docs/METHODS.md`. Improving a rocket is refused while an air
  table is in use, since the table would not follow the changes.
- **2026-12-28** Fixed: after any change on the Path screen the test flight never ended, because the Build screen started its own in the same
  place. Each has its own now, and a test guards it.
- **2026-12-28** Graphs: 11 more values, own formulas (own small parser, `app/src/formula.ts`), flights read from a file, saved as SVG. A drawing with
  sizes, a picture of the view, shapes as STL. The private page lets only some kinds of files through, OBJ not among them:
  saving a shape failed there until now. Files of other kinds get `.txt` or `.zip` added, and the message says so.
- **2026-12-28** Opens and saves OpenRocket designs (.ork) and motor files (.eng, .rse), own reader and writer (`app/src/ork.ts`, `motor.ts`, `files.ts`).
  Engines of own make can carry a measured motor; recovery bays up to six parachutes with own opening heights. New wall materials: carbon fibre,
  birch, basswood, balsa, cardboard, ABS plastic. Parts may now be as small as model rockets. First try against two stored OpenRocket flights:
  3.7 % and 1.9 % lower than theirs, untouched. RockSim and RASAero designs are left out for lack of a public description or a sample.
- **2026-12-28** **Flying on in orbit**: point the nose, burn for a set change of speed, coast at up to 1,500 times real speed, drop stages, come down
  and land. Long steps agree with short ones within 1 m after 2,340 km. A burn of 100 m/s forward raised the orbit as the formula says.
  Heating on the way back is not modelled. The Saturn V's capsule still carries its service module and 17 t of unused propellant down, so it lands at 18.9 m/s (18.96 by hand for 26.3 t
  under its parachutes) instead of about 9. The real one drops that module first; ours cannot yet.
- **2026-12-28** **Fin flutter** (NACA TN 4197, plates only), as a warning. First try used the fin's width at the body: a real team's fins (LV3.1, Mach 1.1
  in its own simulation) came out at 2.8 times their limit. The report assumes thickness in step with width, which a plate does not have, so
  the average width now stands in: 1.3 times. Nothing else was changed. That design's true fins are not the plain glass fibre its file names, as
  their set weight shows. Our small and large fin sets are thin too: they may shake from 143 and 319 m/s. Left as they are.
- **2026-12-28** Command line (`app/tools/fly.mjs`) and a first-rocket guide, in the game and in `docs/FIRST_ROCKET.md`. Followed step by step in
  the browser: the first wording gave a rocket that turned over, so it now names sizes, and a test flies that rocket (8 km, lands at 6.1 m/s).
  The part maker has boxes for the widest point and length of a body, and for the foot and height of a fin: the whole shape follows.
- **2026-12-28** **Side boosters and pods**: up to 4 sets of 2 to 8 beside the lowest stage, built in the same editor, with height, turn
  and gap. They burn with the first stage, drop when empty and fly, open parachutes and land by themselves. Checks: three equal rockets
  joined reach 2,617.06 m, one alone 2,617.03 m; the speed they can add is the one worked out by hand (391.5 m/s). First try of the
  test had boosters without fins and tumbled: the physics was right and the test rocket wrong. OpenRocket files carry them both ways,
  tested by reading back our own, since none of our 37 samples has any. What is not counted stands in `docs/METHODS.md`.
- **2026-12-28** A fourth kind of launch site: **a cliff coast, invented**, after a picture the owner gave for guidance (not stored here): raised pad,
  sea, cliffs and rock stacks, woods, hangars, tank yard, roads with signs, dishes, solar panels, ship and platform, birds, falls and mist.
  Only drawn: physics, core and bridge are untouched. Large pad at most 187,840 triangles and 182 draws, under 0.1 ms of scene code per frame,
  about 22 kB more to download (packed). Details and weak points in `docs/GRAPHICS.md`. It is not photographic: see the weak points.
- **2026-12-28** **New grass and undergrowth** at the cliff coast and on the drone's field: real blades, ten kinds of herbs and shrubs, stones,
  bent by wind, fans and engines, kept off roads and rock. By the owner's word, looks from above come before close-up detail.
  Moving the drawing to WebGPU was discussed: possible later, piece by piece, with WebGL2 kept for older browsers.
- **2026-12-28** **The view from space** redone: weather with shadows, ozone, sun glint on the sea, a soft Milky Way, a rocket that
  is not burnt white. Fixes a black Earth above 60 km at the higher quality steps. Ground views unchanged pixel for pixel; 33 app tests
  pass. Weak points in `docs/GRAPHICS.md`.
