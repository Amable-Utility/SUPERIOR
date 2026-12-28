"""Checks the generated assets against physics and against the published sources."""
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
A = ROOT / "assets"
sys.path.insert(0, str(ROOT / "tools/assetgen"))
import assembly  # noqa: E402
import environment as env  # noqa: E402


def load(rel):
    return json.loads((A / rel).read_text())


MANIFEST = load("manifest.json")["files"]
ENGINES = {e["id"]: e for e in load("propulsion/engines.json")["engines"]}
STUDIED = A.parent / "core/tests/data"  # rockets others have flown: test data only
DRAG = {t["id"]: t["cd_vs_mach"] for f in (A / "aero/drag.json", STUDIED / "drag.json") for t in json.loads(f.read_text())["tables"]}
PARTS = {p["id"]: p for p in load("parts/catalogue.json")["parts"]}
VEHICLES = [json.loads(p.read_text()) for p in sorted((STUDIED / "vehicles").glob("*.json"))]
BUILDS = [load(p.relative_to(A)) for p in sorted((A / "builds").glob("*.json"))]


def glb_json(rel):
    raw = (A / rel).read_bytes()
    magic, version, total = struct.unpack_from("<4sII", raw)
    assert (magic, version, total) == (b"glTF", 2, len(raw))
    n = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20:20 + n])


def extent(rel):
    """Lowest and highest corner of a model, m, read from the model file itself."""
    g, lo, hi = glb_json(rel), [math.inf] * 3, [-math.inf] * 3
    whole = {5120: 127, 5121: 255, 5122: 32767, 5123: 65535}  # what 1.0 is stored as, by number type

    def walk(i, at, size):
        n = g["nodes"][i]
        assert not {"matrix", "rotation"} & n.keys(), rel
        at = [a + s * t for a, s, t in zip(at, size, n.get("translation", (0, 0, 0)))]
        size = [s * t for s, t in zip(size, n.get("scale", (1, 1, 1)))]
        for q in g["meshes"][n["mesh"]]["primitives"] if "mesh" in n else ():
            a = g["accessors"][q["attributes"]["POSITION"]]
            k = whole[a["componentType"]] if a.get("normalized") else 1
            for j in range(3):
                ends = [at[j] + size[j] * v / k for v in (a["min"][j], a["max"][j])]
                lo[j], hi[j] = min(lo[j], *ends), max(hi[j], *ends)
        for c in n.get("children", ()):
            walk(c, at, size)

    for i in g["scenes"][g.get("scene", 0)]["nodes"]:
        walk(i, (0, 0, 0), (1, 1, 1))
    return lo, hi


def test_manifest_matches_files():
    on_disk = {p.relative_to(A).as_posix() for p in A.rglob("*")
               if p.is_file() and p.name not in ("manifest.json", "README.md")}
    assert on_disk == {f["path"] for f in MANIFEST}
    for f in MANIFEST:
        assert hashlib.sha256((A / f["path"]).read_bytes()).hexdigest() == f["sha256"], f["path"]


@pytest.mark.parametrize("z,t,p", [(0, 288.15, 101325), (11019, 216.65, 22632.1),
                                   (20063, 216.65, 5474.89), (32162, 228.65, 868.02),
                                   (47350, 270.65, 110.91), (71802, 214.65, 3.9564)])
def test_atmosphere_matches_us76(z, t, p):
    got = env.us76(z)
    assert got[0] == pytest.approx(t, abs=0.05)
    assert got[1] == pytest.approx(p, rel=1e-3)


def test_atmosphere_is_hydrostatic():
    for z in range(1000, 85000, 1700):
        g = env.G0 * (env.US76_R / (env.US76_R + z)) ** 2
        dp = (env.us76(z + 1)[1] - env.us76(z - 1)[1]) / 2
        assert -dp == pytest.approx(env.us76(z)[2] * g, rel=5e-3)


def test_upper_air_meets_us76():
    for f107, ap in ((70, 4), (150, 15), (250, 150)):
        got = env.upper_air(86000, env.upper_profile(f107, ap))
        assert got == pytest.approx(env.us76(86000)[:4], rel=1e-9)


# Vallado's mean-activity table, entered separately from the model it checks.
@pytest.mark.parametrize("km,rho", [(110, 9.661e-8), (150, 2.070e-9), (200, 2.789e-10),
                                    (300, 2.418e-11), (400, 3.725e-12), (500, 6.967e-13)])
def test_upper_density_against_vallado(km, rho):
    assert 0.6 < env.upper_air(km * 1000, env.upper_profile())[2] / rho < 1.7


def test_planets():
    e, s = load("environment/earth.json"), load("environment/earth_small.json")
    for p in (e, s):
        assert p["mu_m3_s2"] / p["equatorial_radius_m"] ** 2 == pytest.approx(9.798, abs=0.002)
    assert e["default"] and not s["default"]


def test_land_mask_places():
    from PIL import Image
    im = Image.open(A / "environment/land_mask.png").convert("L")

    def land(lat, lon):
        return im.getpixel((int((lon + 180) * 2), int((90 - lat) * 2))) > 0

    assert all(land(*p) for p in [(42.98, -120), (32.9, -106.9), (0, 25), (-25, 135), (-80, 0), (65, 100)])
    assert not any(land(*p) for p in [(0, 0), (-17, -20), (-17, 0), (30, -40), (0, -150), (-40, 90)])


def test_terrain_pad_is_flat_and_matches_model():
    m = load("environment/terrain_basin.json")
    raw = (A / m["data"]).read_bytes()
    n = m["rows"]
    h = struct.unpack(f"<{n * n}f", raw)
    assert abs(h[(n // 2) * n + n // 2]) < 1e-6
    model = next(f for f in MANIFEST if f["path"] == m["model"])
    assert model["bounds_max"][1] == pytest.approx(max(h), abs=1e-3)


def test_liquid_engine_agrees_with_source():
    e = ENGINES["liquid_lfe_14kn"]
    assert e["efficiency"] == pytest.approx(1, abs=0.02)
    pa = env.us76(1384.4)[1]
    assert assembly.thrust(e, 1, pa) == pytest.approx(14134.3, rel=0.005)
    # PSAS's "vacuum" thrust, read at burnout near 20 km. Not used to set the preset.
    assert assembly.thrust(e, 1, env.us76(20000)[1]) == pytest.approx(16560, rel=0.005)


@pytest.mark.parametrize("motor,impulse", [("solid_n2501", 15282.5), ("solid_n3800", 17631.7),
                                           ("solid_m1850", 7658.6)])
def test_solid_motor_impulse(motor, impulse):
    assert ENGINES[motor]["total_impulse_ns"] == pytest.approx(impulse, rel=0.02)  # thrustcurve.org


def test_no_formulations():
    """Community rule: presets only, never a composition or mixture."""
    text = " ".join((A / f).read_text().lower() for f in
                    ("propulsion/engines.json", "propulsion/propellants.json"))
    for word in ("mixture_ratio", "o/f", "wt%", "perchlorate", "grain_geometry", "chamber_temperature"):
        assert word not in text


@pytest.mark.parametrize("v", VEHICLES, ids=lambda v: v["id"])
def test_vehicle_consistency(v):
    assert sum(c["length_m"] for c in v["components"]) == pytest.approx(v["length_m"], abs=1e-4)
    x = 0
    for c in v["components"]:
        assert c["station_front_m"] == pytest.approx(x, abs=1e-4)
        x += c["length_m"]
    d = v["derived"]
    parts = sum(c["mass_kg"] for c in v["components"]) + v["fins"]["mass_kg"]
    assert (parts + v.get("motor_case", {}).get("mass_kg", 0)) == pytest.approx(d["burnout"]["mass_kg"], abs=0.01)
    assert d["static_margin_cal_loaded"] > 1
    assert v["engine"] in ENGINES and v["aero_table"] in DRAG


def test_sounding_rocket_as_published():
    v = json.loads((STUDIED / "vehicles/ref_sounding.json").read_text())
    r, d = v["reference_flight"], v["derived"]
    assert d["loaded"]["mass_kg"] == pytest.approx(r["liftoff_mass_kg"], abs=0.01)
    assert d["cp_from_nose_m"] == pytest.approx(r["cp_mach_0p5_from_nose_m"], abs=0.02)
    for a, b in (("loaded", "cg_loaded_from_nose_m"), ("burnout", "cg_burnout_from_nose_m")):
        assert abs(d[a]["cg_from_nose_m"] - r[b]) < 0.03 * v["length_m"]
    f = assembly.ascend([(ENGINES[v["engine"]], 8.699, 34.168)], v["reference_area_m2"],
                        DRAG["sounding"], r["launch_altitude_m"])
    assert f["apogee_agl_m"] == pytest.approx(r["apogee_agl_m"], rel=0.02)
    assert f["max_mach"] == pytest.approx(r["max_mach"], rel=0.02)
    assert f["time_to_apogee_s"] == pytest.approx(r["time_to_apogee_s"], rel=0.02)


def test_liquid_rocket_as_published():
    v = json.loads((STUDIED / "vehicles/ref_liquid.json").read_text())
    r, d, e = v["reference_flight"], v["derived"], ENGINES["liquid_lfe_14kn"]
    assert v["length_m"] == pytest.approx(r["length_m"], abs=1e-3)
    assert d["loaded"]["mass_kg"] == pytest.approx(r["liftoff_mass_kg"], abs=0.01)
    usable = 242.096 * (1 - e["residual_fraction"])
    assert r["liftoff_mass_kg"] - usable == pytest.approx(r["burnout_mass_kg"], rel=0.005)
    f = assembly.ascend([(e, usable, 393.978)], v["reference_area_m2"], DRAG["liquid"], 1384.4)
    assert usable / e["mass_flow_kg_s"] == pytest.approx(r["burnout_s"], rel=0.001)
    assert f["max_dynamic_pressure_pa"] == pytest.approx(r["max_dynamic_pressure_pa"], rel=0.02)
    # A vertical point mass must overshoot PSAS's 6-DOF result a little.
    assert 1.0 < f["apogee_agl_m"] / r["apogee_agl_m"] < 1.10


def solid_flight(v):
    e = ENGINES[v["engine"]]
    return assembly.ascend([(e, e["propellant_mass_kg"], v["derived"]["loaded"]["mass_kg"])],
                           v["reference_area_m2"], DRAG[v["aero_table"]],
                           v["reference_flight"]["launch_altitude_m"])


def test_second_solid_rocket_as_published():
    v = json.loads((STUDIED / "vehicles/ref_solid_b.json").read_text())
    r, d, f = v["reference_flight"], v["derived"], solid_flight(v)
    assert d["loaded"]["mass_kg"] == pytest.approx(r["liftoff_mass_kg"], abs=0.01)
    assert abs(d["loaded"]["cg_from_nose_m"] - r["cg_loaded_from_nose_m"]) < 0.03 * v["length_m"]
    assert abs(d["cp_from_nose_m"] - r["cp_subsonic_from_nose_m"]) < 0.04 * v["length_m"]
    assert f["max_mach"] == pytest.approx(r["max_mach"], rel=0.05)
    # UVic launched at 84 degrees; a vertical flight must overshoot. Tighten with the 6-DOF core.
    assert 1.0 < f["apogee_agl_m"] / r["apogee_agl_m"] < 1.15


def test_first_solid_rocket_as_published():
    v = json.loads((STUDIED / "vehicles/ref_solid_a.json").read_text())
    r, d, f = v["reference_flight"], v["derived"], solid_flight(v)
    assert d["loaded"]["mass_kg"] == pytest.approx(r["liftoff_mass_kg"], abs=0.01)
    assert abs(d["loaded"]["cg_from_nose_m"] - r["cg_loaded_from_nose_m"]) < 0.03 * v["length_m"]
    assert abs(d["cp_from_nose_m"] - r["cp_from_nose_m"]) < 0.04 * v["length_m"]
    lo, hi = r["apogee_agl_range_m"]
    assert lo * 0.95 < f["apogee_agl_m"] < hi * 1.05


@pytest.mark.parametrize("p", PARTS.values(), ids=lambda p: p["id"])
def test_part(p):
    extra = [m for m in p.get("extra_models", ()) if m.startswith("models/")]
    assert {p["model"], *p.get("extra_models", ())} <= {f["path"] for f in MANIFEST}
    top = max([extent(p["model"])[1][1] * p.get("model_scale", 1) + p.get("model_base_m", 0)]
              + [extent(m)[1][1] for m in extra])
    assert top == pytest.approx(p["length_m"], abs=0.001)
    assert assembly.weigh(p)[0] > 0 and p["attach_nodes"]
    assert "engine" not in p or p["engine"] in ENGINES


@pytest.mark.parametrize("b", BUILDS, ids=lambda b: b["id"])
def test_starter_build_flies(b):
    assert assembly.check(b, PARTS) == []
    steered = "flight" in b
    e = assembly.summarise(b, PARTS, ENGINES, None if steered else DRAG["reference"])
    assert e == {k: v for k, v in b["expected"].items() if k != "provenance"}
    if not steered:
        for s in e["firing_order"]:
            assert s["twr"] > 1.5 and s["static_margin_cal"] >= 1
        return
    # Full-size rockets swivel their engines, so they may be unstable without steering, and only the
    # first stage has to lift the whole rocket.
    assert e["firing_order"][0]["twr"] > 1.1
    used = [PARTS[p]["engine"] for st in b["stages"] for p in st["stack"] if "engine" in PARTS[p]]
    assert all(ENGINES[i]["gimbal_deg"] > 0 for i in used)
    # Enough speed for the flight's aim, before any loss to air or gravity.
    earth, aim = load("environment/earth.json"), b["flight"]
    ground = earth["equatorial_radius_m"]
    high = ground + aim["height_m"]
    least = (math.sqrt(earth["mu_m3_s2"] / high) if aim["aim"] == "orbit" else
             math.sqrt(2 * earth["mu_m3_s2"] * (1 / ground - 1 / high)))
    assert e["ideal_delta_v_m_s"] > least


@pytest.mark.parametrize("stack,expect", [
    (["avionics_bay", "recovery_bay", "engine_solid"], "first part must be a nose"),
    (["nose_von_karman", "engine_solid"], "recovery bay"),
    (["nose_von_karman", "recovery_bay", "tank_fuel", "engine_liquid"], "oxidizer tank"),
    (["nose_von_karman", "recovery_bay", "engine_solid", "body_short"], "interstage"),
    (["nose_von_karman", "recovery_bay", "engine_electric"], "cannot lift off"),
    (["nose_von_karman", "warp_core"], "unknown part")])
def test_bad_builds_are_explained(stack, expect):
    errors = assembly.check({"stages": [{"stack": stack}]}, PARTS)
    assert any(expect in e for e in errors), errors


@pytest.mark.parametrize("stack,upper,lower", [
    (["lantern_tank_fuel", "lantern_tank_oxidizer"], None, None),
    (["boreas_tank_oxidizer", "boreas_tank_fuel"], "boreas_tank_oxidizer", "boreas_tank_fuel"),
    (["boreas_tank_oxidizer", "boreas_intertank", "boreas_tank_fuel"], None, None),
    (["meridian1_tank_oxidizer", "meridian1_tank_fuel", "engine_basalt_cluster"], "meridian1_tank_oxidizer", "meridian1_tank_fuel"),
    (["meridian3_tank_oxidizer", "meridian3_tank_fuel"], "meridian3_tank_oxidizer", "meridian3_tank_fuel")])
def test_insides_never_overlap(stack, upper, lower):
    clash = [e for e in assembly.check({"stages": [{"stack": stack}]}, PARTS) if "inside" in e]
    assert clash == ([f"{upper} and {lower} run into each other inside; put a longer hollow part between them"] if upper else [])
