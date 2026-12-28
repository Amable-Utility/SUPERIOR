# Tracking

Update this file whenever something is finished, decided or found broken.
Status: `done`, `next`, `todo`, `blocked`.

## Now
The main menu offers a first flight with a ready rocket, or the rocket test (Build, Path, Fly). Rockets start on an empty base, from own or
ready-made parts. The three large rockets, their parts, the launch tower and the hall are our own designs.
After reaching orbit a flight can go on: round the Moon, down to its ground, or away round the Sun. All planets are there.
Rule (owner): world physics first. When a rocket disagrees with a known answer, trace the cause. Never tune to match.
Next: see "To do" at the end. Notes on comparisons with other programs and measured rockets are kept apart in `dev/`,
which is not part of the game and need not be made public.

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
| 16-part builder kit | done | `assets/parts/catalogue.json`, `assets/models/parts/` |
| 4 engine presets, propellant cards | done | `assets/propulsion/` |
| Drag tables, materials, parachutes | done | `assets/aero/`, `assets/materials/`, `assets/models/recovery/` |
| Build file format, snap rules, 4 starter rockets | done | `assets/builds/`, `tools/assetgen/assembly.py` |
| Own large rockets: Lantern (one crew), Tandem (two crew), Meridian (Moon), Boreas core stage and boosters | done | `tools/assetgen/bigparts.py`, `ownshapes.py` |
| Own launch tower and assembly hall | done | `tools/assetgen/ownshapes.py` |
| Weight of every part from volume x density | done, still too light | `tools/assetgen/weights.py`, `assets/materials/densities.json` |
| Insides of 55 parts, basic and life size | done | `tools/assetgen/interiors.py`, `cabins.py` |
| Lander cabin, ribs in fins and wings | todo, low priority | |
| Sounds, exhaust plumes | done | `app/src/sound.ts`, `app/src/view/fire.ts` |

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
| Volume and weight of a finished rocket, added up once | done, `Volume` in `core/src/rocket.rs` |
| Path planning, hand-edited curves and steering | done, `path.rs`, `guidance.rs` |
| Calls from the app to the core | done, `bridge/` |
| Joints that break, and hitting the ground | done, `core/src/breakup.rs`, `joints.rs`. Our own code, not Rapier |
| Stages bumping into each other or the tower | todo |
| Seeded Dryden turbulence | done, `core/src/wind.rs`. Strength and likeness over distance checked against the model |
| Free-molecular drag for thin air (`Air::flow_regime` already says when) | todo |
| Drag worked out from the actual parts | done, `core/src/drag.rs`. Up to 35% high near the speed of sound for one rocket, see the log |
| WASM build running in a Web Worker | done, same results as native, bit for bit |
| Moon: moves under Earth and Sun, 60 km off the real one after 300 days, pulls, can be reached, orbited and hit | done, `core/src/moon.rs` |

Speed: about 3 microseconds per step natively, so a 5-minute flight takes 0.2 s.

## Joints that break
Each part is stiff. Joints between parts have a strength for pulling, squeezing, pushing sideways, bending and
twisting. At every step the core cuts each joint on paper, works out the load that goes through it, and breaks it
when the loads together pass its strength. `cargo test --test breakup`, `cargo run --release --example drop`,
`--example crash -- first_flight packed`.

- **Rocket joints** get their strength from the weaker wall next to them: diameter, thickness and metal, less 30%
  for the rivets. Fins break at their root. In the game: Build, tab "Joints".
- **Estimates**: carbon, panels, glass fibre, rubber, how springy each part is, firm clay soil (it gives way at 1.03 MPa).

| Rocket | Way down | Hits at | Joints broken |
|---|---|---|---|
| First Flight | parachute | 6.5 m/s | 0 |
| Two Step | parachute | 6.5 m/s | 0 |
| Hybrid Hauler | parachute | 8.2 m/s | 5 |
| Space Shot | parachute | 11.2 m/s | 7 |
| First Flight | parachutes packed | 155 m/s, nose first | 3 |
| Two Step | parachutes packed | 167 m/s, nose first | 5 |
| Hybrid Hauler | parachutes packed | 24.7 m/s, lying flat | 6 |
| Space Shot | parachutes packed | 25.1 m/s, lying flat | 7 |

The first two used to fall flat at 26 m/s. That was a fault in our air: fins square to the wind had no drag at all. The other two have
small fins on long bodies and still fall flat, as some real ones do. We hold no measured flight to check that against.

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

## Large rockets
`cargo test --test path our_rockets`. First results of our own designs, nothing tuned to reach them.

| Rocket | Height | Weight | Push over weight at launch | Speed in the tanks |
|---|---|---|---|---|
| Lantern | 22.95 m | 31.5 t | 1.30 | 4,712 m/s |
| Tandem | 56.88 m | 594 t | 1.66 | 11,930 m/s |
| Meridian | 105.27 m | 3,099 t | 1.25 | 17,050 m/s |

## Moon
`cargo test --test moon`.

| Check | Ours | Expected |
|---|---|---|
| Place after 7, 30, 300 days | 1, 8, 60 km off | JPL Horizons |
| Gravity on its surface | 1.62 m/s2 | 1.62 m/s2 |
| Meridian, one burn of 3,162 m/s from a 190 km orbit | passes 1,875 km above the Moon after 2.99 days | 1,500 km planned |
| Braking burn of 835 m/s at the lowest point | 1,853 by 1,898 km | circle at 1,875 km |
| Meridian with a lander, from the pad | touches the Moon at 2.98 m/s with 1,202 kg of propellant left | at most 4 m/s |

The 375 km between plan and flight come from the plan: it flies the rocket as a point that burns exactly forward.

## Sun and planets
`cargo test --test planets`, `core/src/planets.rs`, window "Solar system".

| Check | Ours | Expected |
|---|---|---|
| Earth closest to and farthest from the Sun | 147.100 and 152.097 million km, at 30.29 and 29.29 km/s | 147.095 and 152.100, at 30.29 and 29.29 |
| Earth's year, tilt, off a circle by | 365.256 days, 23.44 degrees, 0.0167 | the same |
| Places of all planets over 300 days | at most 0.075 degrees off (Saturn), Earth 0.006 | JPL Horizons |

The paths of Uranus and Neptune follow the centre of mass of the system, not the Sun: 1 million km, under a minute of arc from here.

## Known issues
1. **Weights of the large rockets are on the light side**, and stay so (owner): they fly well.
2. **High orbits come out lopsided** for engines that can only be lit once or twice, because the climb uses one long burn.
3. **Drag** agrees with measured rockets within about 15% away from the speed of sound and is up to 35% too high close to it.
4. Rockets do not collide with cliffs, buildings, trees or their own dropped stages.
5. **The one-file game** was only tried in Chromium on Linux: not in Firefox or Edge, and not on a real Windows computer.
6. **Frame rate on a real graphics card** was never measured. The limits per frame are 250,000 triangles, 200 draws and 0.3 ms of processor time.
7. **Heating** only warns: hot parts keep their strength. By our formulas Space Shot (411 C on fibre that stands 127 C) and Tandem (344 C on aluminium that
   stands 177 C) get too hot on the way up. Not tuned away; a cork cover on own parts helps.
8. The Moon is a smooth ball for landings, and small craters are made up.
9. The Sun and the other planets are solid balls without air: a rocket that touches one is lost, it cannot land there. There is no planner for trips to them.
10. The sunlight stands up to 0.35 degrees from the Sun's place among the stars. Which side a planet shows is not the real one.

## To do
Folded legs moving the balance point, choice of time step, better search for steered rockets, thrust by height for imported motors, folding in the air, collisions with buildings and cliffs.

## Log
- **2026-12-27** Assets, atmosphere, flight core, part kit, path planning, interiors, weights, playable app, joints that break,
  graphics steps, new UI, part maker.
- **2026-12-28** More part kinds, exact widths with an optional switch, own drag from shape, many flights at once, search for a better
  design, opening and saving other programs' files, flutter, flying on in orbit, side boosters, command line, cliff coast, space view.
- **2026-12-28** The borrowed models of real spacecraft are gone. New families Lantern, Tandem, Meridian and Boreas with engines named after
  minerals; own capsules, lander, booster, tower and hall. Old saved designs open with the new parts.
- **2026-12-28** The Moon: gravity, movement, true size and brightness, "To the Moon" on the Path and Fly screens, "Stay at the Moon", a map of
  the path to come, and a camera far away that shows the Moon behind the rocket at its true size.
- **2026-12-28** Control rules (Path screen): "when the speed is at least 100 m/s, stop the engine". Eleven things to watch, eight things to do, each
  rule acts once. With them: keeping a speed by throttle, roll thrusters, ending a flight at a set moment, staging and parachutes by hand.
  Rockets without steering can start from an aircraft in the air. Streamers beside parachutes, also in OpenRocket files.
- **2026-12-28** Landing on the Moon by itself ("Land here"), about 3 m/s and upright, with throttled and unthrottled engines. Flights can begin in
  an orbit round the Earth or the Moon. Near the Moon the camera takes the Moon's ground as below. Ten missions, checked after every flight and kept
  in the browser; `app/test` shows that the suggested rockets can do seven of them.
- **2026-12-28** Crashes by force direction: walls fold where the force vectors of the blows meet. Fixes to the world on the way: fins square to
  the wind have drag, soil pushes back harder the faster it is hit, rolling parts slow down, loose parts hit each other. Buried parts leave
  a pit. Calisto still reaches 3,308.6 m, as before.
- **2026-12-28** **Trees look full from above**: closed leafy crowns made in code in place of crossed pictures, rounder painted woods,
  tree shade on the ground. **The Moon's ground** close by has craters, grain, stones and shadows, and lights the rocket from below.
  **Weather** from orbit has cyclones and separate heaps; a disc on the night side is gone. Weak points in `docs/GRAPHICS.md`.
- **2026-12-28** Graphics: the cliff coast's worst view down to about 217,500 triangles with more trees; lit, leafier crowns and real palm stars;
  softer clouds from orbit; no square whitecaps; hills and rayed craters on the Moon.
- **2026-12-28** Landing on the engine on Earth, and landing legs as a part kind to make. The engine burns all the way down: it has to swivel and to
  push with less than the rocket weighs. New engine Jasper for it. The mission "Hop" is proven in `app/test`; ten landings between 60 m and
  3 km up, with and without legs and wind, touch down at 1.8 m/s and upright (`core/tests/home.rs`). First tries as they came: 5.4 m/s, because the
  plan for braking left out the push that braking itself takes; then legs that broke because they were too weak for the rocket, as the
  part maker's own number had said.
- **2026-12-28** Air brakes as a part kind, with the rule "turn round at". The mission "On the mark" uses them and is proven: 2,000 m in the app.
- **2026-12-28** Dropped first stages land on their engines ("Two ways home", proven). First tries as they came: the stack tumbled because an engine that
  swivels does not steer without a path; then because a wide body without tail fins cannot be held past 70 m/s in a wind, so it now climbs at 45 m/s;
  then the open legs turned the stage over, because the safe speed only counted fins. **Fault found in the crash physics**: the friction that slows
  a rolling wreck was missing from the loads on the joints, and appeared as a bend at the topmost joint that nothing caused. Put right.
- **2026-12-28** Rotors that spin the rocket down in place of a parachute. The time step stays fixed at 1/240 s.
  Measured with half of it: the flight times of First Flight, Two Step, Space Shot and Lantern change by 0.15% at most.
- **2026-12-28** The sea is water now (`core/src/water.rs`, `sea.rs`): rockets float, sink or break in it. New mission "Splashdown". Seen in the app:
  First Flight and the capsule of Lantern float, off Florida and off the cliff coast. Still to draw: a splash, and foam round what floats.
- **2026-12-28** Heat from fast air (`core/src/heat.rs`): skin temperature of every part, a warning, a curve in the graphs, heat shields that char, and a cork cover
  as a choice in the part maker.
- **2026-12-28** Side boosters come back: they stop with a chosen share of their propellant left, drop off, and land on their engines. Mission "Three ways home".
  Boosters of one set swing their legs out together, at the moment the first of them needs to.
- **2026-12-28** Gliding wing (`core/src/world/glide.rs`): a cloth wing that steers back to the pad and lands against the wind. Mission "Glide home".
- **2026-12-28** The Moon is drawn from its measured colour and height maps, with a mesh from 120 km down to touchdown, self shadows and stones.
- **2026-12-28** The solar system (`core/src/planets.rs`): Sun and eight planets on their real ellipses, checked against JPL Horizons and NASA's fact
  sheets, pulling on whatever flies far out; the Moon now feels the Sun. Window "Solar system" with a map to scale. Missions are achievements now, earned by
  any flight. "Meridian with a lander" goes from the pad to the Moon's ground. On the way there a fault came out: the landing's rule for
  the last metres took over 40 km up and throttled down, so landings from high orbits hit the ground at 1,400 m/s.
- **2026-12-28** The Sun and planets are drawn where the core says they are, points far off and globes through a long lens (`view.gazeAt`); the sunlight turns with the Sun in long flights.
- **2026-12-28** The Sun and the planets are solid: running into one ends the flight and says how fast (Mars from 1,000 km up at 4 km/s: 4,672 m/s, by energy 4,662;
  the rest is the 5 s step). "Look at" in the flight bar points the long lens at the Sun, the Moon, the Earth or a planet once the rocket is above 9 km.
- **2026-12-28** Splashes are drawn: `view.splashAt(body, speed)` for spray and a column of water, rings and foam round what floats.
- **2026-12-28** A hit in the sea now throws up water where and when it happens, live and in the replay, and foam lies round what floats (`view.splashAt`, `landing.water`).
- **2026-12-28** **Real launch sites in place of the flat maps**: the west coast of Kauaʻi (main site, was Florida), the Alvord Desert under Steens Mountain
  (was the dry lake) and Wadi Rum (was the high desert). Measured heights, shores and colours, `tools/terrain.py`; the core flies over them and
  rockets hit the mountains. Saved designs move to the new places. The cliff coast stays invented. First tries as they came: Jabal Ram 1,645 m, because
  the test looked 800 m beside the summit; "Splashdown" fell on land, because the pad stood 1.6 km from the beach, so it now stands 540 m from it; and
  "Three ways home" broke a joint on sloping ground in a light wind, so that achievement's suggested rocket now flies in calm air.
  **To do:** drawing them. The view still shows its old ground there.
- **2026-12-28** The real places are drawn (`view/terra.ts`): measured heights with finer tiles near the camera, the colour seen from above with detail close by, mountain shadows, and on Kauaʻi the shore, reef and surf. Plants, air and clouds per site still to come.
- **2026-12-28** **The pad of a real site stands on a mound in the flight core too** (8, 4 or 3 m high by the width of the rocket, shape in `app/src/ground.ts`):
  its top is the level heights are measured from, and bodies land on its top, its sides or the yard. The yard is level to 260 m, the land as measured from 560 m.
  **To do:** laying the three sites out as launch places (roads, tank yards, masts, trench), from satellite pictures of real ones.
- **2026-12-28** Kauaʻi is laid out as a launch place (`view/base.ts`): roads, cleared ground, soot and ponds marked on the land; masts, water tower, tank yards, compound and fence on it; the pad as a raised mound down to the yard.
- **2026-12-28** Alvord and Wadi Rum are laid out as launch places too, with their own plants, rocks and air.
- **2026-12-28** **UI reworked** after a mission-control picture, taking only its quiet parts: a line of the flight with its phases, height and speed under it
  (dashed = the same launch flown ahead in the core), readings at the left, a map at the right, and a ring on the ground under a rocket landing on its engine
  (`screens/timeline.ts`, `view/landing.ts`). "Air and balance" no longer fails on rockets with landing legs.
- **2026-12-28** **The three real sites are laid out as launch places** (`view/base.ts`, `terra.ts`, `flora.ts`), with darker trees, dark corners, faint sun shafts, sheen and a
  new splash (`view/post.ts`, docs/GRAPHICS.md). **Known faults:** kit casts no shadow on the measured ground, the apron is plain at eye level, boulders are smooth
  close up, tower legs stand partly in the big mound, and the cliff coast needs 216 draws from the ground (limit 200).
- **2026-12-28** Textures are filtered 4x along the way they lean from the camera by default (`view/sharp.ts`); less where a graphics card cannot.
- **2026-12-28** **Fault mended:** the g the crew feels was only engine and air, so it read 0 on the pad. It now holds every push but gravity: the pad, the rail, parachutes, side boosters and the ground after a landing. `core/tests/felt.rs` checks it against the motion itself, in all three directions: the largest gap over two whole flights is 0.04 g, for the moment a parachute fills, and comes from comparing neighbouring steps.
- **2026-12-28** The timeline measured height from the balance point and the readings from the pad, 30 m apart on Meridian. Both now start at zero (`FlightLog.above`).
- **2026-12-28** Playable by anyone: `npm run release` packs the whole game into one page that opens with a double click, without a network, with a
  guide. New players start with First Flight ready on the pad. Own rockets are kept on a shelf and can be saved to a file. The picture starts by the
  kind of graphics card and follows how fast it runs, and can be set by hand. After a flight the next achievement is offered.
- **2026-12-28** The four-fan craft and everything for it is gone (owner). Its code is in the history before this entry.
- **2026-12-28** A review before handing the game out found twelve faults; eleven are mended. Air could throw a very light loose piece so hard that the
  flight lost its numbers (`breakup.rs`: air never takes away more speed than there is, `a_part_of_one_gram_survives_a_crash_as_numbers`). The typeface now
  comes with the game, so nothing waits for another server. The page says so when it cannot start, when the land does not load and when the core stops.
  A hard landing is called "Crashed" in the line of the flight. The twelfth, a hard edge under a rocket landed on a slope, is with the graphics.
- **2026-12-28** **Shadows of the launch places fixed**: kit and hall cast them from the real Sun on the yard, the mound and the measured ground; the tower
  stands on footings on the big pad instead of in it (over the cliff coast its legs straddle the trench); the sheet under a landed rocket follows the slope
  and no longer cuts holes in the ground. Still: a rocket's long shadow ends about 500 m from the pad, and a frame that redraws the Sun's map at Kauai takes
  200 draws (199 before).
- **2026-12-28** **Closing gaps to other programs** (checked against a review the owner sent; only what held up in our own code was done):
  engines take their start time to reach full push; running engines take away part of the suction behind them; solid motors with a known nozzle push harder in thin
  air; air tables may have a drag column for running engines, and tables with a row for each angle can be read; players can write own code for a flight; motors can be
  looked up by name or made up from it. **First tries as they came**, calm air, before and after start time and suction: First Flight 2,569 and 2,594 m, Two Step
  4,082 and 4,126 m, Hybrid Hauler 6,819 and 6,881 m, Space Shot 160.0 and 168.3 km, Lantern 181.2 and 180.5 km, Tandem 227 and 225 km orbit, Meridian unchanged.
- **2026-12-28** **Hybrid Hauler and Space Shot flew faster than their fins could stand** (2.3 and 3.5 times the speed where flutter may begin) and came down hard. They now have
  thicker fins (6.35 and 9.53 mm) and a 6.4 m main parachute against that. In calm air they now reach 6,131 m and 109.6 km, at 0.74 and 0.63 of the flutter speed,
  and land at 4.3 and 5.8 m/s (first tried with fins of 12.7 mm: 97 km). Space Shot may still crack a joint when its seven metres of empty tanks fall over after the landing.
- **2026-12-28** **Fault mended: landing on the engine.** The speed to come down at was planned as if the engine pushed with the whole weight. In fast air most of it is carried by
  the air, the engine runs low and cannot hold the rocket against the wind; "Two ways home" turned over when its legs opened. The plan now counts with the real push, and the
  rocket may lean out of the wind only as far as the engine can hold.
- **2026-12-28** The motor search was tried against the real ThrustCurve.org (`npm run motors`): 1,157 motors, asked one at a time and only when the player presses the button. Six motors from A to O
  come back with curves whose push is within 6 % of their certificates. It works from the downloaded game file; the page on claude.ai may not ask other sites and says so.
