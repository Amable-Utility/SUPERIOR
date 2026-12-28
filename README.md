# SUPERIOR

A 3D build-a-rocket simulator that runs in the browser. Build a rocket from ready parts or draw your own, plan its path, launch it, and see why it flew as it did.

**[Play it now](https://claude.ai/artifact/62YnafDnyhh1BNWK1YTzFj)**, or build the single file below and play offline.

![The four small ready-made rockets](docs/previews/builds.jpg)

For play and learning, with virtual designs only. It is not a tool for designing real hardware.

## What it can do
- **Build**: ready-made parts, or your own noses, tubes, tanks, engines, fins, wings, legs and parachutes. Weight comes from volume and material.
- **Motors**: open `.eng` and `.rse` files, or look up real thrust curves at ThrustCurve.org by name.
- **Fly**: full 3D motion with stages, side boosters, wind, gusts, engine landings, orbits and a flight to the Moon.
- **Control**: draw the path by hand, set rules, or write a few lines of code that run during the flight.
- **Learn**: stability, drag and flutter, graphs, many flights with small changes, a search for a better design, and crashes that bend and break parts.
- **Places**: Kauaʻi, the Alvord Desert and Wadi Rum from measured land, an invented cliff coast, the Moon and the solar system.

![Parts](docs/previews/parts.jpg)

## Run it
You need Node 22.18 or newer, and Rust with the browser target:

```bash
rustup target add wasm32-unknown-unknown
```

```bash
cd app && npm install && npm run dev
```

To pack the whole game into one file that opens with a double click (`app/release/out/SUPERIOR.zip`), run this in `app/`:

```bash
npm run release
```

## Build on it
This project is finished, and no further updates are planned. You are free to fork it, change it and share or sell what you make, under the [Apache License 2.0](LICENSE). Keep the licence and the [NOTICE](NOTICE) file, and say what you changed. Pictures and data from others keep their own terms, listed in the notice.

| Folder | Holds |
|---|---|
| `core/` | Flight simulation in Rust. Works without the game |
| `bridge/` | Questions and answers between game and core, as JSON |
| `app/` | The game: TypeScript, Three.js, Vite |
| `assets/` | Parts, rockets, models and launch sites. Made by the tools, so do not edit by hand |
| `tools/` | Python and Node tools that make the assets |
| `tests/` | Tests of the assets |

Good places to start:
- **A new part or ready-made rocket**: `tools/assetgen/build.py`, then `python3 tools/assetgen/build.py`
- **Physics**: `core/src/world.rs`, `drag.rs` and `propulsion.rs`
- **A new achievement**: `app/src/missions.ts`
- **A new launch site**: `tools/terrain.py`
- **Flights without the window**: `node tools/fly.mjs two_step --csv flight.csv` in `app/`

Run the checks before you share a change:

```bash
cargo test && node core/check-wasm.mjs
```

```bash
cd app && npm run check && npm test
```

```bash
python3 -m pytest -q
```

The Python tools need `numpy`, `pillow` and `pytest`.

## Known limits
- Drag near the speed of sound can be 10 to 35% off.
- Rockets do not collide with cliffs, buildings or trees. Heat only gives a warning.
- It runs slowly on built-in graphics. Firefox, Safari and Mac have not been tested.
