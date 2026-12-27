# Goal: do everything the open source rocket programs can, and more

Status: **started.** Own parts and drag from shape are in. Written 2026-12-27.
The owner wants every feature of https://openrocket.info/features.html. That page has **not been read yet** (the network blocked it).
*Owner:* "our software must surpass and be able to do everything that other open source free rocket softwares can."

The list below is written from general knowledge. **First step when work starts: check each line against the current
manual of the program.** Licences too.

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
| Own nose, tube and fin shapes | OpenRocket | Have, straight or rounded outlines and four-sided fins; no free fin outlines yet |
| Drag worked out from the shape | OpenRocket | Have, 10 to 35% off near the speed of sound |
| Thrust curves and a motor database | OpenRocket | **Partly**: presets only |
| Side boosters and clusters | OpenRocket | **Partly**: clusters yes, side boosters no |
| Gusts and turbulence | OpenRocket, RocketPy | **Missing** (steady wind only) |
| Real weather of a day and place | RocketPy | **Missing** |
| Many flights with small changes, landing area on a map | RocketPy, Cambridge | **Missing** |
| Air brakes and own control rules | RocketPy | **Partly**: path following only |
| Graphs of any value, export as a table | All | **Missing** |
| Automatic improvement of a design (highest, most stable) | OpenRocket | **Missing** |
| Compare two designs or flights side by side | OpenRocket | **Missing** |
| Open and save OpenRocket files | OpenRocket | **Missing** |
| Running from code or the command line | RocketPy, openMotor | **Missing** as a public feature; the core is a separate library already |
| Bending of fins and body in flight, fin flutter | Mostly add-ons | **Missing**; fits with the folding work |
| Orbits, transfers, Moon | GMAT, Orekit, Tudat | **Partly**: reaching orbit, not flying on |
| Inside of solid motors | openMotor | **Not planned, see below** |

## Where we can already be ahead

Life-sized 3D world and launch sites, a path drawn by hand, looking inside, joints that break, a drone, running in a browser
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
2. Graphs, export as a table, compare two flights.
3. More preset motors, side boosters.
4. Gusts, then real weather.
5. Many flights and the landing area.
6. Automatic improvement.
7. OpenRocket files in and out.
8. Flying on in orbit, transfers.
9. Bending and flutter in flight.

The part maker still comes first. Known errors in `TRACKING.md` (Hyak-1 12% high, LV4 7.6% high) must be explained before we
claim to be more accurate than anyone.
