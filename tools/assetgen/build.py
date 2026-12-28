"""Generate everything under assets/. Run: python3 tools/assetgen/build.py"""
import hashlib
import json
import math
import re
import shutil
from pathlib import Path

import assembly
import environment as env
import physical as ph
import interiors
import bigparts
import ownshapes
import shapes as sh
import weights as wt
from meshlib import write_glb

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets"
MODELS = []
CF, FG, AL = "carbon_sandwich", "fiberglass_panel", "aluminum_6061_t6"
R31, R4 = 0.084455, 0.1524


def save_json(rel, data):
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, indent=1)
    # keep numeric rows on one line
    text = re.sub(r"\[\s+([^\[\]{}\"]+?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m[1]) + "]", text)
    p.write_text(text + "\n", newline="\n")


def save_glb(rel, nodes, extras=None):
    write_glb(OUT / rel, nodes, ph.MATERIALS, extras)
    lo = [min(m.bounds()[0][i] + t[i] for _, m, t, _ in nodes) for i in range(3)]
    hi = [max(m.bounds()[1][i] + t[i] for _, m, t, _ in nodes) for i in range(3)]
    MODELS.append({"path": rel, "triangles": sum(m.triangle_count() for _, m, _, _ in nodes),
                   "nodes": [n for n, _, _, _ in nodes],
                   "bounds_min": [round(float(x), 4) for x in lo],
                   "bounds_max": [round(float(x), 4) for x in hi]})


def parts():
    """Two kits. The small one is 0.3048 m wide, so parts match the LV4 reference data. The full-size one is
    in bigparts.py. Every weight is volume x density (weights.py); published weights are only a check."""
    catalogue = []

    def part(pid, name, cat, bill, r, mesh, prov, *, family, top=None, bottom=None, r_top=None, model=None,
             outline=None, surface=False, **kw):
        length, r_top = bill.length, r if r_top is None else r_top
        nodes = []
        if top is not None:
            nodes.append({"id": "top", "position_m": [0, length, 0], "direction": [0, 1, 0], "size_m": round(top, 4)})
        if bottom is not None:
            nodes.append({"id": "bottom", "position_m": [0, 0, 0], "direction": [0, -1, 0], "size_m": round(bottom, 4)})
        if surface:
            nodes.append({"id": "surface", "position_m": [r, 0, 0], "direction": [-1, 0, 0], "size_m": 0})
        entry = {"id": pid, "display": name, "family": family, "category": cat, "length_m": length,
                 "diameter_m": round(2 * r, 4), "made_of": bill.items, "model": model or f"models/parts/{pid}.glb",
                 "attach_nodes": nodes, "provenance": prov, **kw}
        if not surface:
            # Body radius down the part, measured from its front face.
            entry["outline_m"] = [list(p) for p in outline or [[0.0, r_top], [length, r]]]
        pieces = interiors.inside(entry)
        if pieces:
            entry["interior"] = f"models/interior/{pid}.glb"
            save_glb(entry["interior"], [(what, m, (0, 0, 0), {"cut": True} if getattr(m, "cut", False) else None) for what, m in pieces])
        catalogue.append(entry)
        if mesh is not None:
            save_glb(f"models/parts/{pid}.glb", [(pid, mesh, (0, 0, 0), {"part": pid})])

    small_kit(part)
    bigparts.add(part, lambda rel, name, mesh: save_glb(rel, [(name, mesh, (0, 0, 0), None)]))
    save_json("parts/catalogue.json", {
        "schema": "superior/parts@2",
        "notice": "Virtual parts for simulation. Not a design for real hardware.",
        "weights": "Dry weight is the sum of volume_m3 x density over made_of. Densities are in "
                   "materials/densities.json. A published weight, where given, is a check and is not used.",
        "stacking": "Join a part's bottom node to the next part's top node; sizes must match.",
        "parts": catalogue})


def small_kit(part):
    est, r, w = "estimated", R4, "painted_white"
    joint = {"top": 2 * R4, "bottom": 2 * R4}
    # One set of coupling rings per joint end, 8 mm deep.
    rings = lambda b, n=2: b.shell("coupling rings", AL, R4 - 0.004, 0.0188 * n, 0.008)

    def p(pid, name, cat, bill, mesh, prov, **kw):
        part(pid, name, cat, bill, R4, mesh, prov, family="Small rockets", **kw)

    def tube_part(length, material=CF, wall=0.008255):
        return rings(wt.Bill(length).shell("tube", material, r - wall / 2, length, wall))

    b = rings(wt.Bill(1.13548), 1)
    b.add("shell", CF, 2 * math.pi * r * 1.13548 * 0.68 * 0.008255, 0.42).add("metal tip", AL, 0.00035, 1.08)
    b.add("camera and antennas", "electronics", 0.0030, 0.3)
    p("nose_von_karman", "Von Karman nose", "nose", b, sh.nose(1.13548, r, w, 0.12), est, bottom=2 * r,
      outline=[[0.0, 0.0], [1.13548, r]], pointed=True)
    b = tube_part(0.60).disc("shelf", AL, r - .01, 0.003).add("experiment", "electronics", 0.0040)
    p("payload_bay", "Payload bay", "payload", b, sh.bay(0.60, r, FG, stripe=(0.2, 0.4, "painted_orange")), est, **joint)
    b = tube_part(0.3048, FG, 0.0016).add("flight computer, radios and battery", "electronics", 0.0040)
    p("avionics_bay", "Avionics bay", "avionics", b, sh.bay(0.3048, r, FG, windows=4), est, **joint)
    b = tube_part(0.82542, AL, 0.0032).add("parachutes", "ripstop_nylon", 0.0021).add("lines", "aramid_cord", 0.0010)
    p("recovery_bay", "Recovery bay", "recovery", b.disc("bulkheads", AL, r - .004, 0.012),
      sh.bay(0.82542, r, w, stripe=(0.3, 0.45, "painted_orange")), est, **joint,
      recovery=[{"id": "drogue", "diameter_m": 1.524, "cd": 0.7854, "deploy": {"event": "apogee"}},
                {"id": "main", "diameter_m": 3.048, "cd": 2.2,
                 "deploy": {"event": "descent_below_agl", "altitude_m": 500.0}}])
    b = tube_part(0.82542, AL, 0.0032).add("parachutes", "ripstop_nylon", 0.0079).add("lines", "aramid_cord", 0.0026)
    p("recovery_bay_wide", "Recovery bay, wide parachute", "recovery", b.disc("bulkheads", AL, r - .004, 0.012),
      sh.bay(0.82542, r, w, stripe=(0.2, 0.55, "painted_orange")), est, **joint,
      recovery=[{"id": "drogue", "diameter_m": 1.524, "cd": 0.7854, "deploy": {"event": "apogee"}},
                {"id": "main", "diameter_m": 6.4, "cd": 2.2,
                 "deploy": {"event": "descent_below_agl", "altitude_m": 500.0}}])
    b = tube_part(0.1524).add("gas bottle and valves", "titanium", 0.0011).add("driver", "electronics", 0.001)
    p("rcs_module", "Cold-gas RCS", "rcs", b, sh.rcs_module(0.1524, r), est, **joint,
      thrusters={"count": 8, "thrust_N": 3.085, "total_impulse_ns": 1014.5})
    p("body_short", "Body tube, short", "structure", tube_part(0.3048), sh.bay(0.3048, r, CF), est, **joint)
    p("body_long", "Body tube, long", "structure", tube_part(0.762), sh.bay(0.762, r, CF), est, **joint)
    p("interstage", "Interstage", "structure", tube_part(0.40, AL, 0.0032).add("release springs", "carbon_steel", 0.00012),
      sh.bay(0.40, r, AL, stripe=(0.17, 0.23, "warning_red")), est, separates=True, **joint)
    # The wall is standard 1/8 inch tube. Pressure alone would need less.
    for pid, name, holds, liquid, length, load, colour, real in (
            ("tank_fuel", "Fuel tank", "fuel", "alcohol", 1.92712, 92.5, "painted_orange", 24.0),
            ("tank_oxidizer", "Oxidizer tank", "oxidizer", "liquid_oxygen", 2.15428, 149.7, "solar_blue", 27.0)):
        b = wt.Bill(length).shell("wall", AL, r - .0016, length, 0.003175)
        for at in (0.05, length - 0.05):
            b.dome("dome", AL, r - .003, 0.35 * r, 0.006, at)
        b.baffles(AL, 0.14, [0.3 * k for k in range(1, 6) if 0.3 * k < length - 0.2], 0.025, 0.8e-3)
        b.add("anti-swirl plates", AL, 2 * 0.10 * 0.09 * 0.8e-3, 0.075)
        rings(b)
        p(pid, name, "tank", b, sh.tank(length, r, w, colour), est, max_pressure_pa=1966743, **joint,
          tanks=[{"holds": holds, "material": liquid, "volume_m3": round(load / wt.DENSITY[liquid], 6),
                  "base_m": round(0.04 * length, 4), "length_m": round(0.92 * length, 4), "radius_m": 0.146}])
    b = tube_part(1.08010).add("chamber and nozzle", "nickel_alloy", 0.00075, 0.2)
    b.add("pumps and valves", "stainless_304", 0.0010, 0.5).add("thrust frame", AL, 0.0013, 0.6)
    b.add("motor drive and batteries", "electronics", 0.0060, 0.7)
    p("engine_liquid", "Liquid engine, 14 kN", "engine", b, sh.liquid_engine(1.08010, r, 0.069455, 0.09752), est, top=2 * r,
      engine="liquid_lfe_14kn")
    motor = sh.bay(1.05, r, CF).merge(sh.solid_motor(1.01, 0.049))
    from meshlib import tube
    for y in (0.02, 0.5, 1.03):
        tube(motor, AL, r - 0.009, 0.0495, y, y + 0.01)
    b = tube_part(1.05).add("centring plates", AL, 3 * 0.01 * math.pi * (r ** 2 - 0.049 ** 2) * 0.35)
    b.add("motor hardware, from its published 4.604 kg", AL, 4.604 / wt.DENSITY[AL])
    p("engine_solid", "Solid motor, N class", "engine", b, motor, "motor published; mount estimated", top=2 * r,
      engine="solid_n2501", grain={"base_m": 0.0788, "length_m": 0.8925, "radius_m": 0.05})
    b = tube_part(1.40).add("oxidizer tank and case", AL, 0.0042, 0.8).add("nozzle", "graphite", 0.0009, 0.1)
    b.add("valves", "stainless_304", 0.0003, 0.5)
    p("engine_hybrid", "Hybrid engine, 5 kN", "engine", b, sh.hybrid_engine(1.40, r), est, top=2 * r, engine="hybrid_5kn",
      grain={"base_m": 0.105, "length_m": 1.19, "radius_m": 0.05})
    b = wt.Bill(0.12).disc("plate", AL, r, 0.004, 0.11).add("thruster", "stainless_304", 0.00030, 0.04)
    p("engine_electric", "Hall thruster", "engine", b.add("power unit", "electronics", 0.0005, 0.1), sh.hall_thruster(r),
      est, top=2 * r, engine="electric_hall_1350w")
    for pid, name, spec in (("fins_large", "Fin set, large (4)", (4, 0.762, 0.3302, 0.4064, 0.34101, 0.003175)),
                            ("fins_large_stiff", "Fin set, large and stiff (4)", (4, 0.762, 0.3302, 0.4064, 0.34101, 0.00635)),
                            ("fins_large_heavy", "Fin set, large and very stiff (4)", (4, 0.762, 0.3302, 0.4064, 0.34101, 0.009525)),
                            ("fins_small", "Fin set, small (4)", (4, 0.42, 0.18, 0.24, 0.22, 0.003175))):
        area = 4 * spec[3] * (spec[1] + spec[2]) / 2
        b = wt.Bill(spec[1]).add("aluminium plates", AL, area * spec[5], 0.4 * spec[1])
        b.add("root fittings", AL, 4 * 0.72 * spec[1] * 2 * 0.012 * 0.010, 0.48 * spec[1])
        p(pid, name, "fins", b, sh.fins(*spec, r, CF, 0, "painted_orange"), est,
          surface=True, fins=bigparts.planform(spec))


def builds():
    """Starter rockets. The same file format is what players save and share."""
    parts_by_id = {p["id"]: p for p in json.loads((OUT / "parts/catalogue.json").read_text())["parts"]}
    engines = {e["id"]: e for e in ph.engines()["engines"]}

    def stage(stack, fin, on=-1, offset=0.03):
        return {"stack": stack, "surface": [{"part": fin, "on": on % len(stack), "offset_y_m": offset}]}

    head = ["nose_von_karman", "avionics_bay", "recovery_bay"]
    starters = [
        ("first_flight", "First Flight", "Simplest rocket that works: one solid motor.",
         [stage(head + ["engine_solid"], "fins_small")]),
        ("hybrid_hauler", "Hybrid Hauler", "Throttleable hybrid with a payload bay.",
         [stage(["nose_von_karman", "payload_bay", "avionics_bay", "recovery_bay_wide", "engine_hybrid"],
                "fins_large_stiff")]),
        ("two_step", "Two Step", "Two solid stages: teaches staging and stability.",
         [stage(head + ["engine_solid"], "fins_small"),
          stage(["interstage", "engine_solid"], "fins_large")]),
        ("space_shot", "Space Shot", "A liquid rocket that touches space.",
         [stage(["nose_von_karman", "body_short", "recovery_bay_wide", "rcs_module", "body_long",
                 "avionics_bay", "tank_fuel", "tank_oxidizer", "engine_liquid"], "fins_large_heavy",
                offset=0.0916)])]
    full_size = [
        ("lantern", "Lantern", "One crew member, one short trip to the edge of space.", "SUPERIOR",
         [{"stack": ["escape_lantern", "capsule_lantern"]},
          stage(["lantern_instruments", "lantern_tank_fuel", "lantern_tank_oxidizer", "engine_flint"], "fins_lantern")],
         {"site": "kauai", "aim": "height", "height_m": 180000, "stop_speed_m_s": 1950, "azimuth_deg": 100, "limit_g": None}),
        ("meridian", "Meridian", "Our moon rocket: three stages to orbit, with a lander aboard.", "SUPERIOR",
         [{"stack": ["escape_meridian", "capsule_meridian", "service_meridian"]},
          {"stack": ["adapter_meridian_lander", "meridian_instruments", "meridian3_tank_fuel", "meridian3_tank_oxidizer", "engine_cobalt"]},
          {"stack": ["interstage_meridian3", "meridian2_tank_fuel", "meridian2_tank_oxidizer", "engine_cobalt_cluster"]},
          stage(["interstage_meridian2", "meridian1_tank_oxidizer", "meridian1_intertank", "meridian1_tank_fuel", "engine_basalt_cluster"], "fins_meridian",
                offset=3.2)],
         {"site": "kauai", "aim": "orbit", "height_m": 190000, "azimuth_deg": 75, "limit_g": 4}),
        ("tandem", "Tandem", "Two crew on one solid booster, with a small hydrogen stage to reach orbit.", "SUPERIOR",
         [{"stack": ["capsule_tandem"]},
          {"stack": ["adapter_320_320", "tandem_tank_fuel", "tandem_tank_oxidizer", "engine_quartz"]},
          {"stack": ["adapter_320_390", "booster_onyx"]}],
         {"site": "kauai", "aim": "orbit", "height_m": 200000, "azimuth_deg": 90, "limit_g": 6})]
    for bid, name, blurb, stages in starters:
        b = {"schema": "superior/build@1", "id": bid, "name": name, "description": blurb,
             "author": "SUPERIOR", "based_on": None, "stages": stages}
        problems = assembly.check(b, parts_by_id)
        if problems:
            raise SystemExit(f"{bid}: {problems}")
        b["expected"] = {
            "provenance": "derived: tools/assetgen/assembly.py; vertical, windless, sea-level "
                          "launch on a non-rotating Earth with the reference drag table. A check of the sums, not "
                          "the flight in the game, which works its drag out from the shape",
            **assembly.summarise(b, parts_by_id, engines, ph.REFERENCE_CD)}
        save_json(f"builds/{bid}.json", b)
    for bid, name, blurb, author, stages, flight in full_size:
        b = {"schema": "superior/build@1", "id": bid, "name": name, "description": blurb,
             "author": author, "based_on": None, "stages": stages, "flight": flight}
        problems = assembly.check(b, parts_by_id)
        if problems:
            raise SystemExit(f"{bid}: {problems}")
        b["expected"] = {"provenance": "derived: tools/assetgen/assembly.py",
                         **assembly.summarise(b, parts_by_id, engines, None)}
        save_json(f"builds/{bid}.json", b)


def scenery():
    def one(rel, name, mesh, extras=None):
        save_glb(rel, [(name, mesh, (0, 0, 0), extras)])

    surface, clouds, shell = sh.earth()
    save_glb("models/planet/earth.glb", [("surface", surface, (0, 0, 0), {"unit_radius": 1.0}),
                                         ("clouds", clouds, (0, 0, 0), {"cosmetic": True}),
                                         ("atmosphere", shell, (0, 0, 0), {"cosmetic": True})])
    one("models/recovery/parachute_drogue.glb", "drogue", sh.parachute(1.524, 8, 1.27),
        {"nominal_diameter_m": 1.524})
    one("models/recovery/parachute_main.glb", "main", sh.parachute(3.048, 12, 3.9878),
        {"nominal_diameter_m": 3.048})
    s = "models/scenery/"
    one(s + "launch_pad.glb", "launch_pad", sh.launch_pad(),
        {"vehicle_mount_m": [0, 1.0, 0], "rail_length_m": 9.8, "rail_face_z_m": -0.195})
    for name in ("hangar", "ground_station", "windsock", "tree", "shrub", "rock", "cloud"):
        one(f"{s}{name}.glb", name, getattr(sh, name)())
    base = next(p for p in json.loads((OUT / "builds/meridian.json").read_text())["expected"]["placements"] if p["part"] == "capsule_meridian")["base_y_m"]
    deck, arm, hinge = ownshapes.launch_tower(base + 0.4)
    save_glb(s + "launch_tower.glb", [("tower", deck, (0, 0, 0), None), ("arm", arm, hinge, None)])
    one(s + "assembly_hall.glb", "assembly_hall", ownshapes.assembly_hall())
    one(s + "terrain_basin.glb", "terrain_basin", sh.terrain_mesh())


def environment():
    real, small = env.planets()
    save_json("environment/earth.json", real)
    save_json("environment/earth_small.json", small)
    save_json("environment/atmosphere.json", env.atmosphere())
    save_json("environment/wind.json", env.wind())
    save_json("environment/surfaces.json", env.surfaces())
    save_json("environment/sites.json", env.sites())
    ax, h = env.terrain()
    (OUT / "environment/terrain_basin.f32").write_bytes(h.astype("<f4").tobytes())
    save_json("environment/terrain_basin.json", {
        "schema": "superior/heightfield@1", "id": "terrain_basin",
        "provenance": "estimated: synthetic desert basin, not surveyed terrain",
        "data": "environment/terrain_basin.f32", "format": "float32 little-endian, metres",
        "layout": "row i is x, column j is z: height[i * columns + j]",
        "rows": len(ax), "columns": len(ax), "size_m": [2000.0, 2000.0],
        "min_m": float(h.min()), "max_m": float(h.max()), "flat_radius_m": 90,
        "model": "models/scenery/terrain_basin.glb", "surface": "desert_soil",
        "triangulation": "each cell splits on the (i, j) to (i+1, j+1) diagonal"})
    sh.land_mask().convert("1").save(OUT / "environment/land_mask.png", optimize=True)


def manifest():
    kinds = {".glb": "model", ".json": "data", ".f32": "heightfield", ".png": "mask", ".jpg": "picture", ".webp": "picture"}
    info = {m["path"]: m for m in MODELS}
    files = []
    for p in sorted(OUT.rglob("*")):
        rel = p.relative_to(OUT).as_posix()
        if p.is_file() and p.name not in ("manifest.json", "README.md"):
            raw = p.read_bytes()
            files.append({"path": rel, "kind": kinds.get(p.suffix, "source"), "bytes": len(raw),
                          "sha256": hashlib.sha256(raw).hexdigest(),
                          **{k: v for k, v in info.get(rel, {}).items() if k != "path"}})
    save_json("manifest.json", {"schema": "superior/manifest@1", "units": "SI",
                                "axes": "glTF: +Y up, right-handed", "files": files})
    print(f"{len(files)} files, {sum(f['bytes'] for f in files) / 1e6:.1f} MB")


def strengths():
    save_json("materials/strengths.json", {
        "schema": "superior/strengths@1", "unit": "Pa",
        "note": "Set in tools/assetgen/weights.py. Breaking strength when pulled. Joints and crumpling use these.",
        "provenance": "Metals: handbook values at room temperature, the same ones that size the walls. "
                      "Woods: bending strength along the grain, Wood Handbook 2010. "
                      "Carbon fibre, sandwich panel, glass fibre, rubber, cardboard and ABS: estimates.",
        "strength_pa": {**wt.STRENGTH, **wt.STRENGTH_OF_JOINED},
        "buckling_share": wt.BUCKLING, "riveted_share": wt.RIVETED, "shear_share": wt.SHEAR,
    })


def densities():
    save_json("materials/densities.json", {
        "schema": "superior/densities@1", "unit": "kg per cubic metre",
        "note": "Set in tools/assetgen/weights.py. Every weight in the game is volume x one of these.",
        "density_kg_m3": wt.DENSITY, "propellants_and_gases": list(wt.FLUIDS)})


def main():
    # The map of the sea is made by tools/sea.py from a picture, and kept.
    sea = (OUT / "environment/sea.json").read_bytes()
    # Only the generated subfolders are cleared.
    for sub in ("environment", "materials", "propulsion", "aero", "parts", "models", "builds"):
        shutil.rmtree(OUT / sub, ignore_errors=True)
    environment_dir = OUT / "environment"
    environment_dir.mkdir(parents=True, exist_ok=True)
    save_json("materials/materials.json", {"schema": "superior/materials@1", "colour_space": "linear",
                                           "materials": ph.MATERIALS})
    strengths()
    densities()
    save_json("propulsion/engines.json", ph.engines())
    save_json("propulsion/propellants.json", ph.propellants())
    save_json("aero/drag.json", ph.aero())
    environment()
    (OUT / "environment/sea.json").write_bytes(sea)
    parts()
    builds()
    scenery()
    manifest()


if __name__ == "__main__":
    main()
