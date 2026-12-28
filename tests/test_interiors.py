"""The insides: they fit in their part, agree with the weights and stay cheap to draw."""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/assetgen"))
import interiors  # noqa: E402
import bigparts as rp  # noqa: E402

PARTS = {p["id"]: p for p in json.loads((ROOT / "assets/parts/catalogue.json").read_text())["parts"]}
INSIDES = {i: interiors.inside(p) for i, p in PARTS.items() if "interior" in p}


def points(m):
    return np.concatenate([t.reshape(-1, 3) for g in m.groups.values() for t, *_ in g])


@pytest.mark.parametrize("pid", INSIDES)
def test_inside_fits_its_part(pid):
    part = PARTS[pid]
    low, high = part.get("clear_m", [0.0, 0.0])
    outline = part["outline_m"]
    s, r = [x for x, _ in outline], [y for _, y in outline]
    for name, mesh in INSIDES[pid]:
        p = points(mesh)
        # Domes and nozzles may reach into the neighbour as far as clear_m says; feed lines reach up to the tank above.
        assert p[:, 1].min() >= min(low, 0) - 0.95 and p[:, 1].max() <= part["length_m"] - min(high, 0) + 0.16, name
        inside = (p[:, 1] >= 0) & (p[:, 1] <= part["length_m"])
        room = np.interp(part["length_m"] - p[inside, 1], s, r)
        over = (np.hypot(p[inside, 0], p[inside, 2]) - room).max(initial=-1)
        assert over < 0.02 + 0.02 * max(r), f"{name} sticks out {over:.3f} m"


@pytest.mark.parametrize("pid", INSIDES)
def test_inside_is_labelled_and_light(pid):
    names = [n for n, _ in INSIDES[pid]]
    assert len(set(names)) == len(names) and all(names)
    assert sum(m.triangle_count() for _, m in INSIDES[pid]) < 16000


@pytest.mark.parametrize("key", ["m1_ox", "m1_fuel", "boreas_ox", "boreas_fuel", "lantern_ox", "lantern_fuel"])
def test_drawn_tank_holds_what_the_weight_says(key):
    """Volume enclosed by the drawn tank, against the one the propellant weight is taken from."""
    walls = dict(interiors.liquid_tank(key))["tank wall"]
    p = np.concatenate([t for g in walls.groups.values() for t, *_ in g])
    drawn = abs(np.einsum("ij,ij->i", p[:, 0], np.cross(p[:, 1], p[:, 2])).sum()) / 6
    assert math.isclose(drawn / interiors.SKIN ** 2, rp.volume(key), rel_tol=0.01)


def test_interiors_carry_no_weight_of_their_own():
    """Weight comes only from volume x density in made_of, so drawing more or less inside changes nothing."""
    for p in PARTS.values():
        assert set(p["made_of"][0]) == {"what", "material", "volume_m3", "at_m"}
        assert "mass_kg" not in p
