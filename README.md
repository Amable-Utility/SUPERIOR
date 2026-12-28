# SUPERIOR

A 3D build-a-rocket simulator that runs in the browser. Build a rocket from parts, or draw your own parts, plan its path, launch it, and
see why it flew as it did.

A game and simulator for play and learning with virtual designs. It is not a tool for designing real hardware.

![The four small ready-made rockets](docs/previews/builds.jpg)

## Play
Take `SUPERIOR.html` out of the release zip and double-click it. It needs a browser with WebGL 2 and nothing else.
First flight, controls and saving are in [HOW TO PLAY.txt](app/release/HOW%20TO%20PLAY.txt).
To build your own rocket, follow [Your first rocket](docs/FIRST_ROCKET.md).

## Build from source
You need Node 22.18 or newer, and Rust with the browser target:

```bash
rustup target add wasm32-unknown-unknown
```

Run the game. This also compiles the flight core, and prints the address to open:

```bash
cd app && npm install && npm run dev
```

Make the single file for players, `app/release/out/SUPERIOR.zip`:

```bash
npm run release
```

Build it into `app/dist`, then look at the result. This build needs a web server, which the second command starts:

```bash
npm run build
npx vite preview
```

Check it. From `app/`:

```bash
npm run check
npm test
```

From the root of the repository, the flight core, and that browser and native builds agree bit for bit:

```bash
cargo test
node core/check-wasm.mjs
```

Rebuild and test the parts, models and data (Python 3 with `numpy`, `pillow` and `pytest`):

```bash
python3 tools/assetgen/build.py
python3 -m pytest -q
```

Fly without the window, from `app/`. It takes a design saved as text, an OpenRocket file or the name of a ready-made rocket. Without a
design it lists its options:

```bash
node tools/fly.mjs two_step --csv flight.csv
```

## What is where
| Folder | Holds |
|---|---|
| `core/` | Flight simulation in Rust |
| `bridge/` | Calls from the game to the core |
| `app/` | The game: TypeScript, Three.js, Vite |
| `assets/` | Parts, rockets, models, launch sites and other data. See [assets/README.md](assets/README.md) |
| `tools/` | Python and Node tools that make and check the assets |
| `tests/` | Tests of the assets |
| `docs/` | Methods, sources and plans |
| `dev/` | Comparisons with other programs and measured rockets. Not part of the game |

[SUPERIOR.md](SUPERIOR.md) has the goal and the decisions, [TRACKING.md](TRACKING.md) the status, and
[docs/TECH_STACK.md](docs/TECH_STACK.md) the reasons for the tools.

## How the physics was checked
The world comes first, without a rocket: gravity, orbits, falling and spinning bodies and the air are compared with textbook answers and
published tables. Rockets are flown after that, and nothing is adjusted to make a result match.

- [Results and known faults](TRACKING.md#world-physics-checks-no-rocket-involved): our number beside the expected one.
- [Methods](docs/METHODS.md): every formula, who published it, and the limits we know of.
- [Sources](docs/SOURCES.md): where the numbers come from, and which of them are estimates.

It is not exact. For example, drag comes out up to 35% too high near the speed of sound, and hot parts keep their strength.

## Licence
[Apache License 2.0](LICENSE). Data and pictures from others keep their own terms, listed in [docs/SOURCES.md](docs/SOURCES.md).
