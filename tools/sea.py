"""Where the sea is, for the flight core: read from the same picture of the Earth that the app draws.

    python tools/sea.py     needs numpy and pillow. Run it after tools/sky.py.

Half a degree to a cell. Each row is a list of run lengths, sea first, then land and sea in turn, from 180 degrees
west to 180 degrees east. The first row is the northernmost. White sea ice counts as land.
"""
import hashlib, json, re
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).parent.parent / "assets"
land = np.asarray(Image.open(ROOT / "sky/earth_more.jpg").convert("RGB").resize((720, 360), Image.BOX))[..., 1] > 127
rows = []
for r in land:
    runs, now, n = [], False, 0
    for x in r:
        if x != now:
            runs.append(n)
            now, n = x, 0
        n += 1
    rows.append(runs + [n])
OUT = ROOT / "environment/sea.json"
OUT.write_text('{"schema": "superior/sea@1", "provenance": "derived from sky/earth_more.jpg by tools/sea.py", "rows": '
               + json.dumps(rows, separators=(",", ":")) + "}\n")

man = json.loads((ROOT / "manifest.json").read_text())
raw = OUT.read_bytes()
name = "environment/sea.json"
old = next((f for f in man["files"] if f["path"] == name), {"path": name, "kind": "data"})
new = {**old, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
man["files"] = sorted([f for f in man["files"] if f["path"] != name] + [new], key=lambda f: f["path"])
text = re.sub(r"\[\s+([^\[\]{}\"]+?)\s+\]", lambda x: "[" + re.sub(r"\s+", " ", x[1]) + "]", json.dumps(man, indent=1))
(ROOT / "manifest.json").write_text(text + "\n")
