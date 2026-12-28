# Goal: do everything the open source rocket programs can, and more

Status: **started.** Written 2026-12-27.
*Owner:* "our software must surpass and be able to do everything that other open source free rocket softwares can."

The list below is written from general knowledge. **First step when work starts: check each line against the current
manual of the program.** Licences too.

## OpenRocket's own feature list

The owner asked for every feature on https://openrocket.info/features.html and pasted its contents (2026-12-27). We write our own
code for all of it: theirs is under the GPL.

| Their feature | Us |
|---|---|
| Runs on every system | Have, in a browser |
| Open source | Have, Apache 2.0 |
| Documented simulation methods | Have: `docs/METHODS.md` |
| Easy interface | Have |
| Balance point and centre of pressure, live | Have, in the tab "Air and balance" |
| Height, speed, acceleration from a flight in the background while designing | Have, with a warning when a rocket becomes unstable on the way up. Steered rockets need a path first |
| Side and rear drawing with zoom and turning | Have: drawing with sizes, from the side and behind, zoom and turning |
| Many components | Have, plus own parts |
| Trapezoidal, elliptical, free-form and tube fins | Have |
| Canted fins that spin the rocket | Have |
| Staging and clusters | Have |
| Pods | Have: a set without an engine beside the lowest stage |
| Weight and balance point from shape and density | Have |
| Typed-in weight, balance point and drag, per part or stage | Have |
| 6 degrees of freedom | Have |
| Stability by extended Barrowman | Have |
| Automatic optimisation | Have, for rockets off the rail: any mix of own part sizes, tank fill and lean |
| Realistic wind | Have: wind by height and Dryden gusts, other gusts for every seed |
| What each part does to stability, drag and spin | Have, at five Mach numbers |
| Graphs with presets | Have |
| CSV export | Have, 30 columns, and own formulas over all of them |
| Own code during a flight | Have: a few lines run 40 times a second, on the Path screen under Control rules. No loops, no files, no plug-ins |
| Export to RockSim and RASAero II | **Missing** |
| Export to OBJ for 3D printing | Have, STL too: whole rocket to scale or one part. Shapes have thin surfaces and are not checked for printing |
| *Planned there:* flight animation | Have |
| *Planned there:* better supersonic support | Have, not better proven near Mach 1 |
| *Planned there:* import of measured flights | Have, CSV from flight computers and other programs |
| *Planned there:* hybrids | Have as presets. Water rockets missing |
| *Planned there:* guide for a first design | Have: `docs/FIRST_ROCKET.md` and under Rockets |
| *Planned there:* saving pictures and drawings | Have: PNG of the view, SVG of graphs and drawing |
| *Planned there:* flow computation (CFD) | **Missing**, not planned for the browser |

## Who we compare with

| Program | Known for |
|---|---|
| OpenRocket | Designing model and high-power rockets, stability, flight simulation, motor database |
| RocketPy | Accurate flights in code, real weather, many flights at once to predict the landing area |
| openMotor | Inside of solid motors |
| MAPLEAF, CamPyRoS, Cambridge Rocketry Simulator | Research flight simulators, uncertainty |
| JSBSim | General flight dynamics, aircraft too |
| GMAT, Orekit, Tudat | Orbits and missions |

## What they can do, and where we stand

| Feature | Others | Us |
|---|---|---|
| Full 3D flight with rotation, stages, parachutes | OpenRocket, RocketPy | Have |
| Stability margin | OpenRocket, RocketPy | Have |
| Weight from material and shape | OpenRocket | Have, own parts too |
| Own nose, tube and fin shapes | OpenRocket | Have, straight or rounded outlines; fins four-sided, elliptical, free or tubes |
| Drag worked out from the shape | OpenRocket | Have, 10 to 35% off near the speed of sound |
| Thrust curves and a motor database | OpenRocket | Have: opens and saves the usual motor files (.eng, .rse). No large collection built in: the curves belong to others. Any motor can be looked up at ThrustCurve.org from the game (not tried against the real site yet), or made up from its name |
| Side boosters and clusters | OpenRocket | Have, beside the lowest stage; each dropped booster flies and lands by itself |
| Gusts and turbulence | OpenRocket, RocketPy | Have (Dryden) |
| Real weather of a day and place | RocketPy | Have from a file or pasted rows, balloon soundings too. Not fetched by itself |
| Many flights with small changes, landing area on a map | RocketPy, Cambridge | Have: 17 things may differ, dropped stages too, and what decides the result |
| Drag and lift from a table | OpenRocket, RocketPy | Have, by Mach number, with a second drag for running engines. Tables with a row for each angle can be read; only straight flight is taken from them |
| Surface finish and fin edges | OpenRocket | Have, per part or stage |
| Air brakes and own control rules | RocketPy | Have: rules, own code, and air brakes that turn round at a chosen height |
| Graphs of any value, export as a table | All | Have |
| Automatic improvement of a design (highest, most stable) | OpenRocket | Have, not for steered rockets |
| Compare two designs or flights side by side | OpenRocket | Have, for flights of the same visit |
| Open and save OpenRocket files | OpenRocket | Have, see below. Saved files are tested by reading them again here, not yet in OpenRocket itself |
| Open RockSim and RASAero designs | OpenRocket | **Missing**: no public description of either file and no sample to check against. A sample from a player would help |
| Running from code or the command line | RocketPy, openMotor | Have: `app/tools/fly.mjs`, one flight or many, results as text, table or JSON. The core is a Rust library of its own |
| Fin flutter | Mostly add-ons | Have for plate fins: the speed where it may begin, on the Build screen and in flight. Fins do not tear off yet |
| Bending of fins and body in flight | Mostly add-ons | **Missing**; fits with the folding work |
| Orbits, transfers, Moon | GMAT, Orekit, Tudat | **Partly**: flying on around the Earth, turning, measured burns, coming home. No other planets, no meeting another craft |
| Inside of solid motors | openMotor | **Not planned, see below** |

## OpenRocket files

Rockets > Open a file. We read the file by its published description with our own code (`app/src/ork.ts`). Taken over: noses, tubes, narrower
and wider pieces, fins, inner parts, set weights and balance points, parachutes, motors, stages, and a flight stored in the file, which
can be laid over ours in the graphs. Side boosters and pods beside the lowest stage come along too. Not taken over: launch site, wind, streamers. The game lists what it left
out each time. A file names its motor but does not hold its thrust. If the file has a stored flight, the thrust comes from there. If not,
we make up an even thrust from the motor's name and say so, until the player opens the real motor file.

First try with two real designs from a student team (calm air here, 2 m/s wind there, the same height, rail and thrust curve):

| Design | Highest point, OpenRocket | Ours | Difference |
|---|---|---|---|
| LV3.1, Launch 14 | 4,727 m | 4,554 m | -3.7 % |
| LV3.1, simulation 2026 | 4,458 m | 4,372 m | -1.9 % |

Nothing was changed to bring them closer. All 37 sample files open without an error; 25 are ready to fly as opened. The other 12 hold no motor we know: 9 are lists of parts, 3 are designs.

## Where we can already be ahead

Life-sized 3D world and launch sites, a path drawn by hand, looking inside, joints that break, running in a browser
with nothing to install. Next: folding wrecks.

## Limits

- **Solid motor design** (openMotor) clashes with the owner's rule: preset propellants only, no recipes, grain shapes or
  chamber values. We match it with a larger set of preset motors instead. The same goes for templates for building real hardware.
- **Licences.** OpenRocket and openMotor are under the GPL, as far as we know. We may learn from what they do and compare results.
  We do not copy their code or data unless the licence fits ours.
- **"Better" must be shown.** Fly the same rocket in the other program and in ours, then against a real flight. A difference is
  an error to find, never a number to tune.
- Large professional orbit programs hold decades of work. We match what a rocket game or student team would use first.

## Order

1. Drag from shape (also needed by the part maker). **Done.**
2. Graphs, export as a table, compare two flights. **Done.**
3. Side boosters (**done**), more preset motors.
4. Gusts (**done**), then real weather (**done**, from files).
5. Many flights and the landing area. **Done.**
6. Automatic improvement. **Done.**
7. OpenRocket files in and out.
8. Flying on in orbit, transfers.
9. Bending and flutter in flight.

Known errors in `TRACKING.md` (Hyak-1 12% high, LV4 7.6% high) must be explained before we
claim to be more accurate than anyone.
