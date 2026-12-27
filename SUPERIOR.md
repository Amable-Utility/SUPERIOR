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
| Atmosphere | US76 below 86 km, NRLMSISE-00 above. Not MSIS 2.0: its licence restricts commercial use | model named by owner, version chosen by Claude |
| Tech stack | Rust core to WASM and native, Rapier contacts, TypeScript + Three.js | delegated to Claude, see `docs/TECH_STACK.md` |

"Hyper-realistic" describes how faithful the physics is. It does not make a result safe to use for
real hardware, so the game should still say it is not a hardware design tool.

## Development order
1. **Build layer** (data done): parts kit, snap rules, shareable build files, 4 starter rockets.
2. **Flight core** (started: atmosphere and wind done): Rust `World` with sync in, `step(dt)`, sync out. 6-DOF flight on full-scale Earth.
3. **Builder screen**: 3D part picker with live mass, thrust-to-weight, stability and delta-v.
4. **Flight view**: launch, staging, parachutes, graphs, replay.
5. **Failure physics**: heating, buckling, flutter, over-pressure.
6. **Sharing**: accounts, challenges, leaderboards; the server re-flies each build to check scores.

Why the build layer comes first: the build file is what the core flies, the screen edits and the
server re-checks. Fixing it first lets the other three be built against real rockets.

## Open questions
- Audience: students, hobbyists or general players?
- Should a "small Earth" with 1/10 radius be a player option? The data exists, but is off by default.
