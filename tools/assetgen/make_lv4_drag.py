"""Print the LV4 drag table by running PSAS's own drag model. Needs numpy, scipy and a clone of
https://github.com/psas/liquid-engine-analysis (GPL: we keep only the numbers, not the code).

    python3 make_lv4_drag.py /path/to/liquid-engine-analysis
"""
import json
import math
import sys
import types

import numpy as np
import scipy
import scipy.interpolate

import environment as env

# Mach number and altitude (m) on the way up under power. Friction drag depends on both.
CLIMB = [(0.05, 1390), (0.1, 1409), (0.2, 1480), (0.35, 1636), (0.6, 2084), (0.75, 2420), (0.85, 2723),
         (0.9, 2872), (0.95, 3027), (1.0, 3190), (1.05, 3359), (1.1, 3532), (1.2, 3894), (1.3, 4274),
         (1.45, 4872), (1.7, 5924), (1.95, 7013), (2.2, 8114), (2.45, 9210), (2.7, 10287), (2.95, 11407),
         (3.2, 12681), (3.45, 13956), (3.7, 15230), (3.95, 16499), (4.2, 17766), (4.45, 19026), (4.7, 20298)]


def model(clone):
    path = f"{clone}/Simulation_and_Optimization/Aerodynamics_Model.ipynb"
    cells = ["".join(c["source"]) for c in json.load(open(path))["cells"] if c["cell_type"] == "code"]
    space = {"np": np, "scipy": scipy}
    exec(next(c for c in cells if "class AeroModel" in c), space)
    root, tip, span, thick = 0.762, 0.3302, 0.4064, 0.003175
    fin = types.SimpleNamespace(root=root, tip=tip, semispan=span, thickness=thick,
                                sweep_angle=math.radians(40), volume=span * (root + tip) / 2 * thick)
    return space["AeroModel"](0.3048, 8.6464, 1.13548, fin)


if __name__ == "__main__":
    aero = model(sys.argv[1])
    for mach, alt in CLIMB:
        temp, _, rho, sound, _ = env.us76(alt)
        aero.mu = env.viscosity(temp) / rho
        print(f"({mach}, {float(sum(aero.C_D_0(aero.Reynold(mach * sound), mach))):.3f}),", end=" ")
    print()
