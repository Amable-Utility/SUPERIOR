# SUPERIOR
Superior is a simulation software for testing out space related technologies and ideas.

Build a rocket from parts, fly it in a realistic simulation, improve it and share it.
Or fly a four-fan drone with a PS4 controller.
Virtual designs only: not a tool for designing real hardware.

![Starter rockets](docs/previews/builds.jpg)

| Read | For |
|---|---|
| [SUPERIOR.md](SUPERIOR.md) | Goal, decisions, development order |
| [TRACKING.md](TRACKING.md) | Status, accuracy checks, known issues |
| [docs/FIRST_ROCKET.md](docs/FIRST_ROCKET.md) | Your first rocket, step by step |
| [docs/METHODS.md](docs/METHODS.md) | Every formula and who published it |
| [docs/TECH_STACK.md](docs/TECH_STACK.md) | Stack and how the physics step works |
| [docs/SOURCES.md](docs/SOURCES.md) | Where every number comes from |
| [assets/README.md](assets/README.md) | Asset conventions and the build file format |

## Commands
Rebuild and test the assets (Python 3 with `numpy`, `pillow`, `pytest`):

```bash
python3 tools/assetgen/build.py
```

```bash
python3 -m pytest -q
```

Test the simulation core (Rust):

```bash
cargo test
```

Run the game (Node, and Rust with the `wasm32-unknown-unknown` target):

```bash
cd app && npm install && npm run dev
```

Fly a design from the command line, without the game's window. It takes a design saved in the game, an OpenRocket file, or the
name of a ready-made rocket. Run it without a design to see every option (a table of the flight, many flights, wind):

```bash
cd app && node tools/fly.mjs two_step --csv flight.csv
```

Fly the reference rockets and compare them with their sources:

```bash
cargo run --release --example compare
```

Plan a path for one of the big rockets and fly it:

```bash
cargo run --release --example fly -- saturn_v 72.058 orbit 185000 4.0
```

Compare our weights with the real ones:

```bash
python3 tools/assetgen/compare_weights.py
```

Check that the browser and native builds agree bit for bit (needs the `wasm32-unknown-unknown` target and Node):

```bash
node core/check-wasm.mjs
```

Validate and render the models (Node; the first run may also need `npx playwright install chromium`):

```bash
cd tools/preview && npm install && npm run validate && npm run render
```
