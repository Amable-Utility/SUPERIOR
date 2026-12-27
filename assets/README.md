# Assets

Generated. Do not edit by hand: change `tools/assetgen/` and rebuild.

```bash
python3 tools/assetgen/build.py
```

- **Units** are SI. **Models** are glTF 2.0 (`.glb`), +Y up.
- **Rockets and parts**: origin at the centre of the aft face, nose along +Y. Stations in the JSON are
  measured from the nose tip.
- **Earth** has unit radius; scale it by `model.scale_m`. ECEF to glTF is `(x, y, z) -> (x, z, -y)`.
- `manifest.json` lists every file with size, hash, triangle count and bounds.

## Parts
`parts/catalogue.json` lists every part.

- `made_of` is the bill of materials: volume, material and height. **Weight = volume x density**, with
  densities from `materials/densities.json`. Change one there and every part made of it changes weight.
- `clear_m` is the free height inside, below and above the contents. Negative means a dome or nozzle
  reaches into the neighbour. Parts whose insides would meet cannot be stacked.
- `interior` is a model of what is inside, one named piece per thing, for cutaway views. It has no weight
  of its own. See `docs/ROCKET_INTERIOR.txt`.
- `nasa/` holds models made from NASA's free 3D files by `tools/nasa/import.mjs`. NASA does not endorse
  this project.

## Build files
`builds/*.json` is the format players will save and share.

```json
{"schema": "superior/build@1", "name": "First Flight", "based_on": null,
 "stages": [{"stack": ["nose_von_karman", "avionics_bay", "recovery_bay", "engine_solid"],
             "surface": [{"part": "fins_small", "on": 3, "offset_y_m": 0.03}]}]}
```

- `stages` run top to bottom and fire bottom first. `stack` runs nose to tail.
- `surface` parts attach to `stack[on]`, raised `offset_y_m` above that part's aft face.
- `expected` in the starter builds is a reference result. Never trust it in a player's file.
- Snap rules are in `check()` in `tools/assetgen/assembly.py`.
