# SUPERIOR: project handoff

Read this first, then `TRACKING.md` for what is done and what is next.

## Goal
A **build-a-rocket simulator**. Players snap parts into a rocket, fly it in a **hyper-realistic**
simulation, read the results, improve it and share it.

Core loop: Build -> Check -> Fly -> Read results -> Improve -> Share

## Decisions
| Topic | Decision | Set by |
|---|---|---|
| Name | SUPERIOR | owner |
| Genre | "Build a rocket" simulator that keeps the full simulation | owner, 27 Dec 2026 |
| Realism | Hyper-realistic. Replaces the earlier "simplified" wording in idea.txt | owner, 27 Dec 2026 |
| View | 3D (the first handoff suggested 2D) | owner, 27 Dec 2026 |
| Earth | Small, low-detail model; detailed environment and physics | owner, 27 Dec 2026 |
| Content limits | Virtual designs and preset propellants only. No propellant recipes, manufacturing steps, real engine-test instructions or weapon content | owner, original handoff |
| What to develop first | **The build layer** (parts, snap rules, build files), then the flight core | delegated to Claude |
| How physics is proven | World physics first, checked alone against textbook answers. Rockets are then flown only as a check against their sources. A mismatch means an error in the rocket system, the world physics or the source's own inputs: find it, **never tune to match** | owner, 27 Dec 2026 (the third cause added by Claude) |
| Atmosphere | US76 below 86 km, NRLMSISE-00 above. Not MSIS 2.0: its licence restricts commercial use | model named by owner, version chosen by Claude |
| Rocket weights | Volume x density for every piece, metric. Published weights are only a check. The volumes are added up once, when a rocket is finished; the inside of the rocket is what fills that sum | owner, 27 Dec 2026 |
| Interiors | Basic, life size. They exist to get volume and weight right, not for show | owner, 27 Dec 2026 |
| Drone | A second thing to test, next to the rocket: main menu with ROCKET TEST and DRONE TEST, game controller mapped like a real transmitter, slow battery drain | owner, 27 Dec 2026 |
| Breakable joints | Every part, of rockets and drone, is held by joints that break in a hard crash. The force each one takes is worked out from its metal and shown in the game | owner, 27 Dec 2026 |
| Breakable joints, details | Our own contact and joint code instead of Rapier; stiff parts; a crash test that keeps parachutes packed | delegated to Claude |
| Graphics round | Procedural generation, PBR textures, ambience, volumetrics, environmental blend. Comes after the joints | owner, 27 Dec 2026, plan in `docs/GRAPHICS.md` |
| Drone details | Our own design "Kestrel", mode 2 sticks, three flight modes (Steady, Tilt, Manual) | delegated to Claude |
| Tech stack | Rust core to WASM and native, TypeScript + Three.js | delegated to Claude, see `docs/TECH_STACK.md` |

"Hyper-realistic" describes how faithful the physics is. It does not make a result safe to use for
real hardware, so the game should still say it is not a hardware design tool.

## Development order
1. **Build layer** (data done): parts kit, snap rules, shareable build files, 4 starter rockets.
2. **Flight core** (flies whole missions and breaks on landing; gusts still to do): Rust `World` with sync in, fixed step, sync out. 6-DOF flight on full-scale Earth.
3. **Builder screen**: 3D part picker with live mass, thrust-to-weight, stability and delta-v.
4. **Flight view**: launch, staging, parachutes, graphs, replay.
5. **Failure physics**: heating, buckling, flutter, over-pressure.
6. **Sharing**: accounts, challenges, leaderboards; the server re-flies each build to check scores.

Why the build layer comes first: the build file is what the core flies, the screen edits and the
server re-checks. Fixing it first lets the other three be built against real rockets.

## Open questions
- Audience: students, hobbyists or general players?
- Should a "small Earth" with 1/10 radius be a player option? The data exists, but is off by default.
