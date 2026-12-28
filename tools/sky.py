"""Pack what is seen from space into small files: stars, planets, Moon and Earth.

    python tools/sky.py <folder with the downloads>     needs astropy and pillow

Downloads: `stars.6.json` from the npm package d3-celestial (BSD-3-Clause, Hipparcos stars down to
magnitude 6), `earth-blue-marble.jpg` and `earth-night.jpg` from the npm package three-globe (NASA Visible
Earth), and `PIA14011.jpg` from images.nasa.gov (Lunar Reconnaissance Orbiter, near side).
Moon and planets stand where they stood on 20 March 2025 at 9:01 UTC, the equinox: day and night are
equally long, as the game's sunlight has it, and the Sun stands at right ascension 0.
"""
import base64, hashlib, json, re, sys
from pathlib import Path

import astropy.units as u
import numpy as np
from astropy.coordinates import GCRS, get_body
from astropy.time import Time
from PIL import Image

IN, ROOT = Path(sys.argv[1]), Path(__file__).parent.parent / "assets"
OUT = ROOT / "sky"
OUT.mkdir(exist_ok=True)

# Stars: right ascension, declination, brightness and colour as four 16 bit numbers each.
stars = json.loads((IN / "stars.6.json").read_text())["features"]
rows = []
for s in stars:
    (ra, dec), p = s["geometry"]["coordinates"], s["properties"]
    rows.append((round(ra % 360 / 360 * 65535), round((dec + 90) / 180 * 65535),
                 round((p["mag"] + 2) * 1000), round((min(max(float(p["bv"] or 0.6), -0.4), 2.0) + 1) * 1000)))
rows.sort(key=lambda r: r[2])
packed = base64.b64encode(np.array(rows, "<u2").tobytes()).decode()

when = Time("2025-03-20T09:01:00")
MAG = {"venus": -4.2, "jupiter": -2.2, "mars": 0.2, "mercury": 2.0, "saturn": 1.1}
COLOUR = {"venus": 0.8, "jupiter": 0.85, "mars": 1.35, "mercury": 0.95, "saturn": 1.0}


def at(name):
    c = get_body(name, when, ephemeris="builtin").transform_to(GCRS(obstime=when))
    return {"ra_deg": round(float(c.ra.deg), 3), "dec_deg": round(float(c.dec.deg), 3)}, c


moon, c = at("moon")
moon["width_deg"] = round(float(np.degrees(2 * np.arcsin(1737.4 / c.distance.to(u.km).value))), 4)
(OUT / "bodies.json").write_text(json.dumps({
    "when": "2025-03-20T09:01Z",
    "provenance": "Places from astropy's built-in ephemeris. Brightness of the planets: round figures for that date.",
    "moon": moon, "planets": [{"name": k, **at(k)[0], "mag": MAG[k], "colour": COLOUR[k]} for k in MAG],
    "stars": packed}, indent=1) + "\n")

m = Image.open(IN / "PIA14011.jpg").convert("L")
m = m.crop(m.point(lambda x: 255 * (x > 24)).getbbox()).resize((1024, 1024), Image.LANCZOS)
m.save(OUT / "moon.jpg", quality=82, optimize=True)

Image.open(IN / "earth-blue-marble.jpg").convert("RGB").resize((2048, 1024), Image.LANCZOS).save(
    OUT / "earth_day.jpg", quality=74, optimize=True, progressive=True)
# Only the lamps: the picture lays them over a dark blue Earth, which has next to no red.
n = np.asarray(Image.open(IN / "earth-night.jpg").convert("RGB").resize((2048, 1024), Image.LANCZOS), float)
# In green, where there is land: everything that is not clearly bluer than it is red.
lamps = np.clip((n[..., 0] - 0.28 * n[..., 2] - 4) * 2.2, 0, 255)
day = np.asarray(Image.open(IN / "earth-blue-marble.jpg").convert("RGB").resize((2048, 1024), Image.BOX), float)
land = np.clip((1.75 - (day[..., 2] + 4) / (day[..., 0] + 4)) * 2 + 0.5, 0, 1) * 255
Image.fromarray(np.dstack([lamps, land, lamps * 0]).astype("uint8")).save(
    OUT / "earth_more.jpg", quality=72, optimize=True, subsampling=0)

# List the new files.
man = json.loads((ROOT / "manifest.json").read_text())
old = {f["path"]: f for f in man["files"]}
kinds = {".glb": "model", ".json": "data", ".f32": "heightfield", ".png": "mask", ".jpg": "picture", ".bin": "data"}
files = []
for p in sorted(ROOT.rglob("*")):
    rel = p.relative_to(ROOT).as_posix()
    if p.is_file() and p.name not in ("manifest.json", "README.md"):
        raw = p.read_bytes()
        files.append({**old.get(rel, {"path": rel, "kind": kinds.get(p.suffix, "source")}),
                      "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})
man["files"] = files
text = re.sub(r"\[\s+([^\[\]{}\"]+?)\s+\]", lambda x: "[" + re.sub(r"\s+", " ", x[1]) + "]", json.dumps(man, indent=1))
(ROOT / "manifest.json").write_text(text + "\n")
