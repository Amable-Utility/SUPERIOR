"""Average the NRLMSISE-00 model into tools/assetgen/data/nrlmsise00.json.

Only needed to change the table; the normal asset build reads the saved file.
Needs: pip install pymsis==0.13.0 (MIT). Uses model version 0 (NRLMSISE-00, public domain).
MSIS 2.x is not used because its licence limits what a released product may do.
"""
import json
from pathlib import Path

import numpy as np
import pymsis

ALTS = [*range(86, 130, 2), *range(130, 200, 5), *range(200, 500, 20), *range(500, 1001, 50)]
F107 = [70, 110, 150, 200, 250]
AP = [4, 15, 50, 150]
# Equal-area latitudes, evenly spaced longitudes and hours, and four seasons.
LATS = np.degrees(np.arcsin((np.arange(8) + 0.5) / 4 - 1))
LONS = np.arange(0, 360, 90)
TIMES = np.array([np.datetime64(f"2001-{m:02d}-21T00:00") + np.timedelta64(h, "h")
                  for m in (3, 6, 9, 12) for h in range(0, 24, 3)])


def average(alts, f107, ap):
    n = len(TIMES)
    out = pymsis.calculate(TIMES, LONS, LATS, alts, [f107] * n, [f107] * n, [[ap] * 7] * n, version=0)
    out = np.nan_to_num(out.reshape(-1, len(alts), 11))
    rho, temp = out[..., 0].mean(0), out[..., 10].mean(0)
    diatomic = out[..., [1, 2]].sum(-1).mean(0)          # N2, O2
    monatomic = out[..., 3:9].sum(-1).mean(0)  # O, He, H, Ar, N, anomalous O
    number = diatomic + monatomic
    # Ratio of specific heats: cv is 5/2 k per diatomic and 3/2 k per monatomic particle.
    cv = (2.5 * diatomic + 1.5 * monatomic) / number
    return temp, rho, number, 1 + 1 / cv


def sig(a, n=6):
    return [float(f"{x:.{n}g}") for x in a]


if __name__ == "__main__":
    profiles = []
    for f in F107:
        for a in AP:
            t, rho, num, gamma = average(ALTS, f, a)
            profiles.append({"f107": f, "ap": a, "temperature_K": sig(t), "density_kg_m3": sig(rho),
                             "number_density_m3": sig(num), "gamma": sig(gamma)})
    path = Path(__file__).parent / "data/nrlmsise00.json"
    path.write_text(json.dumps({"altitude_km": ALTS, "f107": F107, "ap": AP,
                                "profiles": profiles}, separators=(",", ":")) + "\n")
    print(path, path.stat().st_size, "bytes")
