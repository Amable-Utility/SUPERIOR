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
import realparts
import shapes as sh
import weights as wt
from meshlib import write_glb

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets"
MODELS = []
CF, FG, AL = "carbon_nomex_panel", "fiberglass_panel", "aluminum_6061_t6"
R31, R4, RH, RM = 0.084455, 0.1524, 0.05842, 0.0612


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


def comp(i, name, length, mass, mesh, material, cg=None, kind="module", collider="cylinder",
         mass_source="published"):
    return {"id": i, "name": name, "kind": kind, "length": length, "mass": mass, "mesh": mesh,
            "material": material, "cg": length / 2 if cg is None else cg, "collider": collider,
            "mass_source": mass_source}


def vehicle(vid, display, radius, comps, fin, fin_mesh, engine, aero, recovery, provenance,
            reference, notes, engine_mesh=None, propellant=None, boat_r=None):
    """comps run nose to tail. fin: planform plus trailing-edge height above the base."""
    total = sum(c["length"] for c in comps)
    x, items, out, nodes = 0.0, [], [], []
    for c in comps:
        y0 = total - x - c["length"]
        solid_of_rev = c["kind"] == "nose"
        col = ({"shape": "cone", "radius_m": radius, "height_m": c["length"]} if solid_of_rev else
               {"shape": "cylinder", "radius_m": radius, "height_m": round(c["length"], 6)})
        entry = {"id": c["id"], "name": c["name"], "kind": c["kind"], "node": c["id"],
                 "material": c["material"], "station_front_m": round(x, 5),
                 "length_m": round(c["length"], 6), "base_y_m": round(y0, 5),
                 "mass_kg": round(c["mass"], 4), "cg_from_front_m": round(c["cg"], 5),
                 "mass_source": c["mass_source"], "collider": col}
        if boat_r and c is comps[-1]:
            entry["aft_radius_m"] = boat_r
        out.append(entry)
        nodes.append((c["id"], c["mesh"], (0, y0, 0), {"component": c["id"]}))
        items.append((c["mass"], x + c["cg"], c["length"], radius, True))
        x += c["length"]
    fin = dict(fin)
    fin["leading_edge_from_nose_m"] = round(total - fin["trailing_edge_y_m"] - fin["root_chord_m"], 5)
    half = fin["thickness_m"] / 2
    ya = fin["trailing_edge_y_m"]
    cr, ct, sw, s = (fin[k] for k in ("root_chord_m", "tip_chord_m", "sweep_length_m", "span_m"))
    fin["collider"] = {
        "shape": "convex_hull", "instances": fin["count"],
        "first_azimuth_deg": 45, "note": "Fin 0 before azimuth; rotate copies about +Y.",
        "points_m": [[round(px, 5), round(py, 5), pz] for pz in (-half, half) for px, py in
                     ((radius, ya), (radius, ya + cr), (radius + s, ya + cr - sw),
                      (radius + s, ya + cr - sw - ct))]}
    nodes.append(("fins", fin_mesh, (0, 0, 0), {"component": "fins"}))
    if fin["mass_kg"]:
        r_mid = radius + s * 0.42
        items.append((fin["mass_kg"], fin["leading_edge_from_nose_m"] + cr * 0.6, cr, r_mid, True))
    if engine_mesh:
        nodes.append(("engine", engine_mesh, (0, 0, 0), {"component": "engine"}))
    dry = list(items)
    if propellant["case"]:
        dry.append(propellant["case"])
    wet = dry + propellant["loads"]
    tail = comps[-1]["length"]
    cn, cp = ph.barrowman(comps[0]["length"], radius, fin,
                          (total - tail, tail, boat_r) if boat_r else None)

    def props(its):
        m, cg, il, ia = ph.mass_properties(its)
        return {"mass_kg": round(m, 3), "cg_from_nose_m": round(cg, 4),
                "cg_y_m": round(total - cg, 4), "inertia_transverse_kg_m2": round(il, 3),
                "inertia_axial_kg_m2": round(ia, 4)}

    full, empty = props(wet), props(dry)
    data = {
        "schema": "superior/vehicle@1", "id": vid, "display": display, "provenance": provenance,
        "notes": notes, "model": f"models/vehicles/{vid}.glb",
        "frame": "Origin at centre of the airframe base, +Y to the nose. Stations are from the nose tip.",
        "length_m": round(total, 5), "diameter_m": round(2 * radius, 5),
        "reference_area_m2": round(math.pi * radius ** 2, 7),
        "engine": engine, "aero_table": aero, "components": out, "fins": fin,
        "propellant_loads": [
            {"id": n, "mass_kg": round(l[0], 4), "cg_full_from_nose_m": round(l[1], 4),
             "length_full_m": round(l[2], 4), "radius_m": l[3],
             "drains": propellant["drains"]} for n, l in zip(propellant["names"], propellant["loads"])],
        "recovery": recovery,
        "derived": {"method": "component sums; Barrowman subsonic centre of pressure",
                    "loaded": full, "burnout": empty,
                    "normal_force_slope_per_rad": round(cn, 3), "cp_from_nose_m": round(cp, 4),
                    "static_margin_cal_loaded": round((cp - full["cg_from_nose_m"]) / (2 * radius), 2),
                    "static_margin_cal_burnout": round((cp - empty["cg_from_nose_m"]) / (2 * radius), 2)},
        "reference_flight": reference}
    if propellant["case"]:
        c = propellant["case"]
        data["motor_case"] = {"mass_kg": round(c[0], 4), "cg_from_nose_m": round(c[1], 4),
                              "length_m": c[2], "radius_m": c[3]}
    save_json(f"vehicles/{vid}.json", data)
    save_glb(f"models/vehicles/{vid}.glb", nodes, {"vehicle": vid, "schema": data["schema"]})


def fin_spec(count, cr, ct, span, sweep, t, y, mass, material, prov):
    return {"count": count, "root_chord_m": cr, "tip_chord_m": ct, "span_m": span,
            "sweep_length_m": sweep, "thickness_m": t, "trailing_edge_y_m": y, "mass_kg": mass,
            "material": material, "provenance": prov}


def solid_propellant(total, overhang=0.01303, loaded=13.303, grain=8.699, length=1.01, radius=0.049):
    cg = total + overhang - length / 2
    return {"case": (loaded - grain, cg, length, radius, True), "drains": "radial",
            "names": ["motor_grain"],
            "loads": [(grain, cg, round(length - 0.11, 3), radius - 0.005, False)]}


def lv31():
    # The published stage override (20.865 kg) wins over the module list (25.614 kg);
    # the difference is taken from the main can, see docs/SOURCES.md.
    main_can = round(20.86524902 - 19.13751, 5)
    c = [comp("nose", "Von Karman nose cone and drogue can", 1.049147, 4.337704,
              sh.nose(1.049147, R31, "painted_white"), CF, 0.828991, "nose"),
         comp("ers_drogue", "Separation module, drogue", 0.120142, 2.048423,
              sh.bay(0.120142, R31, AL), AL, 0.04682, "separation"),
         comp("main_can", "Main parachute can", 0.32385, main_can,
              sh.bay(0.32385, R31, AL, stripe=(0.1, 0.22, "painted_orange")), AL, 0.161378,
              "recovery", mass_source="derived"),
         comp("ers_main", "Separation module, main", 0.120142, 2.046155,
              sh.bay(0.120142, R31, AL), AL, 0.046861, "separation"),
         comp("camera", "Camera pass-through module", 0.1844, 3.089871,
              sh.bay(0.1844, R31, AL, windows=4), AL, 0.103354, "payload"),
         comp("avionics", "Avionics module", 0.611632, 2.031187,
              sh.bay(0.611632, R31, FG), FG, 0.350152, "avionics"),
         comp("body", "Body module", 0.61214, 1.549472,
              sh.bay(0.61214, R31, "painted_white"), CF, 0.282985, "body"),
         comp("fin_can", "Fin can, fins included", 0.7668768, 3.764363,
              sh.bay(0.7668768, R31, CF), CF, 0.460584, "fin_can"),
         comp("thrust_flange", "Thrust flange", 0.0127, 0.2703,
              sh.bay(0.0127, R31, AL, bands=False), AL, 0.004595, "structure")]
    total = sum(k["length"] for k in c)
    y = 0.0127 + 0.018542
    fin = fin_spec(3, 0.508, 0.1016, 0.1524, 0.254, 0.003175, y, 0.0, AL,
                   f"published: {ph.PSAS31}. Mass is inside the fin can.")
    motor = sh.solid_motor(1.01, 0.049)
    moved = sh.Mesh().merge(motor, (0, -0.01303, 0))
    vehicle("sounding_lv31", "LV3.1-class sounding rocket", R31, c, fin,
            sh.fins(3, 0.508, 0.1016, 0.1524, 0.254, 0.003175, R31, "painted_white", y,
                    "painted_orange"),
            "solid_n2501", "lv31",
            [{"id": "drogue", "model": "models/recovery/parachute_drogue.glb", "diameter_m": 1.524,
              "cd": 0.97, "lines": 4, "line_length_m": 1.27, "deploy": {"event": "apogee"}},
             {"id": "main", "model": "models/recovery/parachute_main.glb", "diameter_m": 3.048,
              "cd": 2.2, "lines": 12, "line_length_m": 3.9878,
              "deploy": {"event": "descent_below_agl", "altitude_m": 304.8}}],
            f"published: {ph.PSAS31}",
            {"source": "OpenRocket RK4/Barrowman result stored in the PSAS file (simulated)",
             "launch_altitude_m": 1402.08, "wind_m_s": 2.0, "rail_m": 1.0,
             "apogee_agl_m": 4727.3, "time_to_apogee_s": 29.84, "max_speed_m_s": 373.8,
             "max_mach": 1.133, "liftoff_mass_kg": 34.17, "burnout_mass_kg": 25.47,
             "cg_loaded_from_nose_m": 2.375, "cg_burnout_from_nose_m": 2.056,
             "cp_mach_0p5_from_nose_m": 2.735, "inertia_transverse_loaded_kg_m2": 48.73,
             "ground_hit_speed_m_s": 5.12},
            "Dimensions from PSAS. The livery is SUPERIOR's own; this is not a PSAS product.",
            moved, solid_propellant(total))


def lv4():
    est = {"mass_source": "estimated"}
    orange = "painted_orange"
    c = [comp("nose", "Von Karman nose cone", 1.13548, 11.0, sh.nose(1.13548, R4, "painted_white", 0.12),
              CF, 0.62, "nose", **est),
         comp("nose_sep", "Nose separation ring", 0.3048, 3.5, sh.bay(0.3048, R4, CF), CF,
              kind="separation", **est),
         comp("recovery", "Recovery module", 0.82542, 16.0,
              sh.bay(0.82542, R4, "painted_white", stripe=(0.3, 0.45, orange)), AL, kind="recovery", **est),
         comp("rcs", "Cold-gas roll and attitude module", 0.1524, 7.0, sh.rcs_module(0.1524, R4), AL,
              kind="rcs", **est),
         comp("pressurant", "Nitrogen module", 0.762, 14.0, sh.bay(0.762, R4, CF), CF,
              kind="pressurant", **est),
         comp("avionics", "Avionics and camera module", 0.3048, 5.0,
              sh.bay(0.3048, R4, FG, windows=4), FG, kind="avionics", **est),
         comp("fuel_tank", "Fuel tank", 1.92712, 24.0, sh.tank(1.92712, R4, "painted_white", orange), AL,
              kind="tank"),
         comp("lox_tank", "LOX tank", 2.15428, 27.0, sh.tank(2.15428, R4, "painted_white", "solar_blue"),
              AL, kind="tank", **est),
         comp("engine_bay", "Engine bay with engine", 1.08010, 30.382,
              sh.liquid_engine(1.08010, R4, 0.069455, 0.09752), CF, 0.72, "engine", **est)]
    y = 0.091567
    fin = fin_spec(4, 0.762, 0.3302, 0.4064, 0.34101, 0.003175, y, 14.0, CF,
                   f"planform published: {ph.PSAS4}; mass estimated")
    front = sum(k["length"] for k in c[:6])
    fuel, lox, ri = 92.440, 149.656, 0.14605
    lf, ll = 1.80, 2.02  # filled lengths, leaving ullage at the top
    loads = [(fuel, front + 1.92712 - 0.02 - lf / 2, lf, ri, False),
             (lox, front + 1.92712 + 2.15428 - 0.02 - ll / 2, ll, ri, False)]
    vehicle("liquid_lv4", "LV4-class liquid space shot", R4, c, fin,
            sh.fins(4, 0.762, 0.3302, 0.4064, 0.34101, 0.003175, R4, CF, y, orange),
            "liquid_lfe_14kn", "lv4",
            [{"id": "drogue", "model": "models/recovery/parachute_drogue.glb", "diameter_m": 1.524,
              "cd": 0.7854, "lines": 8, "line_length_m": 0.6096, "deploy": {"event": "apogee"}},
             {"id": "main", "model": "models/recovery/parachute_main.glb", "diameter_m": 3.048,
              "cd": 2.2, "lines": 12, "line_length_m": 1.8288,
              "deploy": {"event": "descent_below_agl", "altitude_m": 2000.0}}],
            f"published: {ph.PSAS4} for totals, tanks, fins and engine. Module mass split is "
            "estimated so that it adds up to the published dry mass.",
            {"source": "PSAS optimizer trajectory, psas_rocket_traj.txt (simulated)",
             "launch_altitude_m": 1384.4, "rail_m": 9.8, "apogee_agl_m": 100288.0,
             "time_to_apogee_s": 164.4, "burnout_s": 33.925, "liftoff_mass_kg": 393.978,
             "dry_mass_kg": 151.882, "burnout_mass_kg": 156.543,
             "liftoff_net_acceleration_g": 2.6558, "max_dynamic_pressure_pa": 126220.0,
             "max_acceleration_m_s2": 79.2, "rail_exit_speed_m_s": 31.01, "launch_elevation_deg": 89.3,
             "input_note": "31.0 m/s at rail exit needs an 18.3 m rail; PSAS's current code says 9.8 m",
             "length_m": 8.6464, "liftoff_thrust_N": 14134.3},
            "Unflown student design. Recovery module shortened to reconcile two PSAS files; see "
            "docs/SOURCES.md.",
            None, {"case": None, "drains": "from_top", "names": ["fuel", "oxidizer"], "loads": loads})


def boat_tail(length, r, r_end):
    m = sh.Mesh()
    return sh.lathe(m, "aluminum_6061_t6", [(r_end - 0.003, 0), (r_end, 0), (r, length),
                                            (r - 0.003, length), (r_end - 0.003, 0)], 64)


def hyak1():
    est = {"mass_source": "estimated"}
    thin = {"wall": 0.003}
    c = [comp("nose", "Nose cone with drogue", 0.5842, 1.9, sh.nose(0.5842, RH, "painted_white", 0.06),
              FG, 0.38, "nose", **est),
         comp("main_bay", "Main parachute bay", 0.75, 2.4, sh.bay(0.75, RH, "painted_orange", **thin),
              CF, kind="recovery", **est),
         comp("payload", "Payload bay", 0.45, 5.0, sh.bay(0.45, RH, CF, **thin), CF,
              kind="payload", **est),
         comp("avionics", "Avionics bay with radio window", 0.49, 0.8,
              sh.bay(0.49, RH, "painted_white", windows=2, **thin), FG, kind="avionics", **est),
         comp("booster", "Lower fuselage and motor mount", 1.1929, 1.7, sh.bay(1.1929, RH, CF, **thin), CF,
              kind="fin_can", **est),
         comp("boat_tail", "Boat tail", 0.0508, 0.1, boat_tail(0.0508, RH, 0.0515), AL,
              kind="boattail", **est)]
    y = 0.0708
    fin = fin_spec(3, 0.3302, 0.115824, 0.11176, 0.193574, 0.01016, y, 0.488, CF,
                   f"planform published: {ph.HYAK}, table 1 (mean thickness); mass and position estimated")
    total = sum(k["length"] for k in c)
    vehicle("solid_hyak1", "Hyak-1-class supersonic solid rocket", RH, c, fin,
            sh.fins(3, 0.3302, 0.115824, 0.11176, 0.193574, 0.01016, RH, "painted_orange", y),
            "solid_n3800", "hyak1",
            [{"id": "drogue", "model": "models/recovery/parachute_drogue.glb", "diameter_m": 0.5,
              "cd": 1.1, "lines": 4, "line_length_m": 0.6, "deploy": {"event": "apogee"}},
             {"id": "main", "model": "models/recovery/parachute_main.glb", "diameter_m": 3.65,
              "cd": 2.2, "lines": 12, "line_length_m": 3.65,
              "deploy": {"event": "descent_below_agl", "altitude_m": 457.2}}],
            f"published: {ph.HYAK} for length, diameter, fins, motor, payload and total mass. The split of "
            "the airframe into bays is estimated.",
            {"source": "Team's ASTOS and OpenRocket simulations, not a measured flight",
             "launch_altitude_m": 1400.6, "launch_elevation_deg": 84, "rail_m": 5.18,
             "apogee_agl_m": 9256.0, "max_mach": 1.88, "max_speed_m_s": 618.0,
             "time_to_apogee_s": 40.0, "rail_exit_speed_m_s": 36.1, "max_acceleration_m_s2": 211.0,
             "liftoff_mass_kg": 26.649, "cg_loaded_from_nose_m": 2.24, "cg_burnout_from_nose_m": 1.945,
             "cp_subsonic_from_nose_m": 2.51},
            "Main parachute cd is derived from the published 3.5 m/s descent.",
            sh.Mesh().merge(sh.solid_motor(1.239, 0.049), (0, -0.01, 0)),
            solid_propellant(total, 0.01, 14.261, 8.449, 1.239, 0.049), boat_r=0.0515)


def matterhorn():
    est = {"mass_source": "estimated"}
    c = [comp("nose", "Nose cone with telemetry", 0.56, 1.261, sh.nose(0.56, RM, "painted_white", 0.05),
              FG, 0.38, "nose", **est),
         comp("payload", "Payload bay", 0.30, 4.753, sh.bay(0.30, RM, CF, 0.0012), CF, kind="payload", **est),
         comp("recovery", "Reefed parachute bay", 0.45, 3.278,
              sh.bay(0.45, RM, CF, 0.0012, stripe=(0.2, 0.26, "painted_orange")), CF, kind="recovery", **est),
         comp("avionics", "Control avionics bay", 0.345, 1.844, sh.bay(0.345, RM, CF, 0.0012), CF,
              kind="avionics", **est),
         comp("airbrakes", "Airbrake module", 0.07, 1.347, sh.bay(0.07, RM, AL, 0.0012), AL,
              kind="airbrake", **est),
         comp("lower_frame", "Lower airframe", 0.635, 1.5, sh.bay(0.635, RM, CF, 0.0012), CF, kind="body", **est),
         comp("fin_module", "Fin module, fins included", 0.26, 1.0, sh.bay(0.26, RM, CF, 0.0012), CF,
              kind="fin_can", **est),
         comp("boat_tail", "Boat tail", 0.05, 0.258, boat_tail(0.05, RM, 0.05167), AL, kind="boattail", **est)]
    fin = fin_spec(3, 0.24, 0.12, 0.11, 0.06, 0.004, 0.06, 0.0, CF,
                   f"planform published: {ph.MATT}, table 2; thickness and position estimated. "
                   "Mass is inside the fin module.")
    vehicle("solid_matterhorn", "Matterhorn-class 10k ft rocket", RM, c, fin,
            sh.fins(3, 0.24, 0.12, 0.11, 0.06, 0.004, RM, CF, 0.06, "painted_orange"),
            "solid_m1850", "lv31",
            [{"id": "reefed", "model": "models/recovery/parachute_main.glb", "diameter_m": 4.5,
              "cd": 0.0427, "lines": 12, "line_length_m": 4.5, "deploy": {"event": "apogee"}},
             {"id": "main", "model": "models/recovery/parachute_main.glb", "diameter_m": 4.5,
              "cd": 0.604, "lines": 12, "line_length_m": 4.5, "replaces_previous": True,
              "deploy": {"event": "descent_below_agl", "altitude_m": 200.0}}],
            f"published: {ph.MATT} for length, diameter, planform and subsystem masses. How structure mass "
            "is shared between bays is estimated.",
            {"source": "Team's OpenRocket (3853 m), RockSim (3482 m) and own 6-DOF (3486 m) simulations",
             "launch_altitude_m": 1401.0, "wind_m_s": 2.0, "rail_m": 5.0,
             "launch_elevation_deg": 84, "rail_exit_speed_m_s": 29.2,
             "input_note": "Table 9 gives 1011 mbar and 15 C at the 1401 m site: sea-level air",
             "air_altitude_m": 0.0,
             "apogee_agl_m": 3853.0, "apogee_agl_range_m": [3482.0, 3853.0], "time_to_apogee_s": 28.24,
             "max_speed_m_s": 284.4, "max_acceleration_m_s2": 99.7, "liftoff_mass_kg": 21.96,
             "cg_loaded_from_nose_m": 1.54, "cg_no_motor_from_nose_m": 1.30,
             "cp_from_nose_m": 1.9188, "airbrake_apogee_cut_m": 180.0},
            "One parachute, held partly closed by a reefing line until 200 m: modelled as two drag states "
            "of the same canopy, not two parachutes. Borrows the LV3.1 drag table.",
            sh.Mesh().merge(sh.solid_motor(0.923, 0.0375, 0.028), (0, -0.01, 0)),
            solid_propellant(2.67, 0.01, 6.719, 3.962, 0.923, 0.0375), boat_r=0.05167)


def parts():
    """Two kits. The small one is 0.3048 m wide, so parts match the LV4 reference data. The full-size one is
    in realparts.py. Every weight is volume x density (weights.py); published weights are only a check."""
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
    realparts.add(part, lambda rel, name, mesh: save_glb(rel, [(name, mesh, (0, 0, 0), None)]))
    save_json("parts/catalogue.json", {
        "schema": "superior/parts@2",
        "notice": "Virtual parts for simulation. Not a design for real hardware.",
        "weights": "Dry weight is the sum of volume_m3 x density over made_of. Densities are in "
                   "materials/densities.json. A published weight, where given, is a check and is not used.",
        "stacking": "Join a part's bottom node to the next part's top node; sizes must match.",
        "parts": catalogue})


def small_kit(part):
    est, p4, r, w = "estimated", f"dimensions published: {ph.PSAS4}", R4, "painted_white"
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
    p("nose_von_karman", "Von Karman nose", "nose", b, sh.nose(1.13548, r, w, 0.12), p4, bottom=2 * r,
      outline=[[0.0, 0.0], [1.13548, r]], pointed=True)
    b = tube_part(0.60).disc("shelf", AL, r - .01, 0.003).add("experiment", "electronics", 0.0040)
    p("payload_bay", "Payload bay", "payload", b, sh.bay(0.60, r, FG, stripe=(0.2, 0.4, "painted_orange")), est, **joint)
    b = tube_part(0.3048, FG, 0.0016).add("flight computer, radios and battery", "electronics", 0.0040)
    p("avionics_bay", "Avionics bay", "avionics", b, sh.bay(0.3048, r, FG, windows=4), p4, **joint)
    b = tube_part(0.82542, AL, 0.0032).add("parachutes", "ripstop_nylon", 0.0021).add("lines", "kevlar_cord", 0.0010)
    p("recovery_bay", "Recovery bay", "recovery", b.disc("bulkheads", AL, r - .004, 0.012),
      sh.bay(0.82542, r, w, stripe=(0.3, 0.45, "painted_orange")), p4, **joint,
      recovery=[{"id": "drogue", "diameter_m": 1.524, "cd": 0.7854, "deploy": {"event": "apogee"}},
                {"id": "main", "diameter_m": 3.048, "cd": 2.2,
                 "deploy": {"event": "descent_below_agl", "altitude_m": 500.0}}])
    b = tube_part(0.1524).add("gas bottle and valves", "titanium", 0.0011).add("driver", "electronics", 0.001)
    p("rcs_module", "Cold-gas RCS", "rcs", b, sh.rcs_module(0.1524, r), p4, **joint,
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
        p(pid, name, "tank", b, sh.tank(length, r, w, colour), p4, max_pressure_pa=1966743, **joint,
          published={"mass_kg": real, "source": ph.PSAS4 if holds == "fuel" else est},
          tanks=[{"holds": holds, "material": liquid, "volume_m3": round(load / wt.DENSITY[liquid], 6),
                  "base_m": round(0.04 * length, 4), "length_m": round(0.92 * length, 4), "radius_m": 0.146}])
    b = tube_part(1.08010).add("chamber and nozzle", "nickel_alloy", 0.00075, 0.2)
    b.add("pumps and valves", "stainless_304", 0.0010, 0.5).add("thrust frame", AL, 0.0013, 0.6)
    b.add("motor drive and batteries", "electronics", 0.0060, 0.7)
    p("engine_liquid", "Liquid engine, 14 kN", "engine", b, sh.liquid_engine(1.08010, r, 0.069455, 0.09752), p4, top=2 * r,
      engine="liquid_lfe_14kn", published={"mass_kg": 30.382, "source": ph.PSAS4})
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
      "thruster published (SPT-100 class); mount estimated", top=2 * r, engine="electric_hall_1350w")
    for pid, name, spec in (("fins_large", "Fin set, large (4)", (4, 0.762, 0.3302, 0.4064, 0.34101, 0.003175)),
                            ("fins_small", "Fin set, small (4)", (4, 0.42, 0.18, 0.24, 0.22, 0.003175))):
        area = 4 * spec[3] * (spec[1] + spec[2]) / 2
        b = wt.Bill(spec[1]).add("aluminium plates", AL, area * spec[5], 0.4 * spec[1])
        b.add("root fittings", AL, 4 * 0.72 * spec[1] * 2 * 0.012 * 0.010, 0.48 * spec[1])
        p(pid, name, "fins", b, sh.fins(*spec, r, CF, 0, "painted_orange"), p4 if pid == "fins_large" else est,
          surface=True, fins=realparts.planform(spec))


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
         [stage(["nose_von_karman", "payload_bay", "avionics_bay", "recovery_bay", "engine_hybrid"],
                "fins_large")]),
        ("two_step", "Two Step", "Two solid stages: teaches staging and stability.",
         [stage(head + ["engine_solid"], "fins_small"),
          stage(["interstage", "engine_solid"], "fins_large")]),
        ("space_shot", "Space Shot", "Liquid rocket in the class of the PSAS LV4.",
         [stage(["nose_von_karman", "body_short", "recovery_bay", "rcs_module", "body_long",
                 "avionics_bay", "tank_fuel", "tank_oxidizer", "engine_liquid"], "fins_large",
                offset=0.0916)])]
    full_size = [
        ("mercury_redstone", "Mercury-Redstone", "The rocket that flew the first American into space, 1961.", "SUPERIOR",
         [{"stack": ["escape_mercury", "capsule_mercury"]},
          stage(["redstone_instruments", "redstone_tank_fuel", "redstone_tank_oxidizer", "engine_a7"], "fins_redstone")],
         # Mercury-Redstone 3: height and speed over the ground from NASA SP-4001, appendix 3.
         {"site": "lc_5", "aim": "height", "height_m": 187500, "stop_speed_m_s": 1996.4, "azimuth_deg": 105, "limit_g": None}),
        ("saturn_v", "Saturn V", "Apollo 11's rocket: three stages to orbit, with the lunar module aboard.", "SUPERIOR",
         [{"stack": ["escape_apollo", "capsule_apollo", "service_module"]},
          {"stack": ["adapter_apollo_lander", "saturn_instrument_unit", "sivb_tank_fuel", "sivb_tank_oxidizer", "engine_j2"]},
          {"stack": ["interstage_sivb", "sii_tank_fuel", "sii_tank_oxidizer", "engine_j2_cluster"]},
          stage(["interstage_sii", "sic_tank_oxidizer", "sic_intertank", "sic_tank_fuel", "engine_f1_cluster"], "fins_saturn",
                offset=3.2)],
         # Apollo 11: launch direction and orbit height from NASA SP-4029.
         {"site": "lc_39a", "aim": "orbit", "height_m": 185000, "azimuth_deg": 72.058, "limit_g": 4}),
        ("gemini_booster", "Gemini on a Shuttle booster", "Real parts, made-up mix: Gemini, a Centaur stage and one Shuttle booster.",
         "SUPERIOR",
         [{"stack": ["capsule_gemini"]},
          {"stack": ["adapter_305_305", "centaur_tank_fuel", "centaur_tank_oxidizer", "engine_rl10"]},
          {"stack": ["adapter_305_371", "booster_srb"]}],
         {"site": "lc_39a", "aim": "orbit", "height_m": 200000, "azimuth_deg": 90, "limit_g": 6})]
    for bid, name, blurb, stages in starters:
        b = {"schema": "superior/build@1", "id": bid, "name": name, "description": blurb,
             "author": "SUPERIOR", "based_on": None, "stages": stages}
        problems = assembly.check(b, parts_by_id)
        if problems:
            raise SystemExit(f"{bid}: {problems}")
        b["expected"] = {
            "provenance": "derived: tools/assetgen/assembly.py; vertical, windless, sea-level "
                          "launch on a non-rotating Earth with the hyak1 drag table",
            **assembly.summarise(b, parts_by_id, engines, ph.HYAK_CD)}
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
    kinds = {".glb": "model", ".json": "data", ".f32": "heightfield", ".png": "mask"}
    info = {m["path"]: m for m in MODELS}
    files = []
    for p in sorted(OUT.rglob("*")):
        rel = p.relative_to(OUT).as_posix()
        if p.suffix in kinds and rel != "manifest.json":
            raw = p.read_bytes()
            files.append({"path": rel, "kind": kinds[p.suffix], "bytes": len(raw),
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
                      "Screws: ISO 898-1 class 8.8. Woods: bending strength along the grain, Wood Handbook 2010. "
                      "Hook and loop tape: 3M data sheet SJ3533N. "
                      "Carbon fibre, sandwich panel, glass fibre, blade nylon, rubber, cardboard and ABS: estimates.",
        "strength_pa": {**wt.STRENGTH, **wt.STRENGTH_OF_JOINED},
        "buckling_share": wt.BUCKLING, "riveted_share": wt.RIVETED, "shear_share": wt.SHEAR,
    })


def densities():
    save_json("materials/densities.json", {
        "schema": "superior/densities@1", "unit": "kg per cubic metre",
        "note": "Set in tools/assetgen/weights.py. Every weight in the game is volume x one of these.",
        "density_kg_m3": wt.DENSITY, "propellants_and_gases": list(wt.FLUIDS)})


def main():
    # Only the generated subfolders are cleared.
    for sub in ("environment", "materials", "propulsion", "aero", "vehicles", "parts", "models", "builds"):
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
    lv31()
    lv4()
    hyak1()
    matterhorn()
    parts()
    builds()
    scenery()
    manifest()


if __name__ == "__main__":
    main()
