# SUPERIOR
Superior is a simulation software for testing out space related technologies and ideas.

Build a rocket from parts, fly it in a realistic simulation, improve it and share it.
Virtual designs only: not a tool for designing real hardware.

![Starter rockets](docs/previews/builds.jpg)

| Read | For |
|---|---|
| [SUPERIOR.md](SUPERIOR.md) | Goal, decisions, development order |
| [TRACKING.md](TRACKING.md) | Status, accuracy checks, known issues |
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

Validate and render the models (Node; the first run may also need `npx playwright install chromium`):

```bash
cd tools/preview && npm install && npm run validate && npm run render
```
