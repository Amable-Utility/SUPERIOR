"""Pack the measured Moon into small files: its colour and its heights.

    python3 -I tools/moon.py <folder with the two pictures below>

From NASA's CGI Moon Kit (Scientific Visualization Studio, 4720; public domain; credit: NASA's Scientific
Visualization Studio): `ldem_16_uint.tif`, heights by the LOLA laser of Lunar Reconnaissance Orbiter, in half metres
from 10 km below the mean radius of 1,737.4 km, and `lroc_color_poles_8k.tif`, colour by the camera of the same craft.

Both come out as plain maps: north up, 180 degrees west at the left edge, the middle of the near side in the middle.
moon_colour.webp  what the ground gives back, sRGB
moon_height.webp  lossless; height in m = (red * 256 + green) / 2 - 10,000
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
IN, OUT = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / "assets" / "sky"
WIDE = 2880

raw = np.asarray(Image.open(IN / "ldem_16_uint.tif"), float)
k = raw.shape[1] // WIDE
high = np.rint(raw.reshape(raw.shape[0] // k, k, WIDE, k).mean((1, 3))).astype(np.uint16)
# To whole 4 m: finer than the laser map is true, and the file is much smaller.
high = high // 8 * 8 + 4
both = np.dstack([high >> 8, high & 255, np.zeros_like(high)]).astype(np.uint8)
Image.fromarray(both).save(OUT / "moon_height.webp", lossless=True, quality=100, method=6, exact=True)

Image.open(IN / "lroc_color_poles_8k.tif").convert("RGB").resize((4096, 2048), Image.LANCZOS).save(
    OUT / "moon_colour.webp", quality=80, method=6)

back = np.asarray(Image.open(OUT / "moon_height.webp").convert("RGB"), int)
metres = (back[..., 0] * 256 + back[..., 1]) / 2 - 10_000
for name, lat, lon in (("Copernicus", 9.6, -20), ("South Pole basin", -55, -170), ("Tranquility", 0.67, 23.47)):
    print(name, metres[int((90 - lat) / 180 * metres.shape[0]), int((lon + 180) / 360 * WIDE)])
print({p.name: p.stat().st_size for p in OUT.glob("moon_*")})
