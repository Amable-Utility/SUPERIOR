"""Snap parts into a rocket, compute its flight properties, and estimate a vertical flight.

This is the reference for the build rules. The Rust core must reproduce these numbers;
it is not the simulation core (no attitude, wind, rotation or contacts here).
"""
import math

import environment as env
import physical as ph

MU, RE = 3.986004418e14, 6371000.0


def interp(table, x):
    if x <= table[0][0]:
        return table[0][1]
    for (x0, y0), (x1, y1) in zip(table, table[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return table[-1][1]


UPPER = env.upper_profile()


def density_pressure_sound(z):
    if z < 86000:
        _, p, rho, a, _ = env.us76(max(z, -5000))
    else:
        _, p, rho, a = env.upper_air(z, UPPER)
    return rho, p, a


def check(build, parts):
    """Return a list of human-readable problems. Empty means the rocket can fly."""
    errors = []
    flat = [pid for st in build["stages"] for pid in st["stack"]]
    unknown = [p for p in flat + [s["part"] for st in build["stages"] for s in st.get("surface", [])]
               if p not in parts]
    if unknown:
        return [f"unknown part: {p}" for p in unknown]
    for upper, lower in zip(flat, flat[1:]):
        a = {n["id"]: n for n in parts[upper]["attach_nodes"]}
        b = {n["id"]: n for n in parts[lower]["attach_nodes"]}
        nozzle_over_interstage = parts[upper]["category"] == "engine" and parts[lower].get("separates")
        if "top" not in b:
            errors.append(f"nothing can sit on top of {lower}")
        elif "bottom" in a and a["bottom"]["size_m"] != b["top"]["size_m"]:
            errors.append(f"{upper} and {lower} have different diameters")
        elif "bottom" not in a and not nozzle_over_interstage:
            errors.append(f"{upper} has no bottom node; put an interstage under an engine")
    if not flat or parts[flat[0]]["category"] != "nose":
        errors.append("the first part must be a nose")
    for i, st in enumerate(build["stages"]):
        engines = [p for p in st["stack"] if parts[p]["category"] == "engine"]
        if len(engines) != 1:
            errors.append(f"stage {i + 1} needs exactly one engine")
        elif engines[0] == "engine_liquid":
            held = {parts[p].get("holds") for p in st["stack"]}
            errors += [f"stage {i + 1} needs a {k} tank" for k in ("fuel", "oxidizer") if k not in held]
        elif engines[0] == "engine_electric" and i == len(build["stages"]) - 1:
            errors.append("an electric engine cannot lift off")
        for s in st.get("surface", []):
            if not 0 <= s["on"] < len(st["stack"]):
                errors.append(f"{s['part']} is attached to a part that does not exist")
            elif (s["offset_y_m"] < 0 or s["offset_y_m"] + parts[s["part"]]["length_m"]
                  > parts[st["stack"][s["on"]]]["length_m"] + 1e-9):
                errors.append(f"{s['part']} hangs off {st['stack'][s['on']]}")
    if not any("parachutes" in parts[p] for p in flat):
        errors.append("add a recovery bay, or the rocket cannot land")
    return errors


def assemble(build, parts, engines):
    """Stations run from the nose tip. Stages are listed top first and fire bottom first."""
    total = sum(parts[p]["length_m"] for st in build["stages"] for p in st["stack"])
    x, placements, stages, fins = 0.0, [], [], []
    for si, st in enumerate(build["stages"]):
        dry, loads, front = [], [], x
        engine = next(engines[parts[p]["engine"]] for p in st["stack"] if "engine" in parts[p])
        fronts = []
        for p in st["stack"]:
            d = parts[p]
            length = d["length_m"]
            fronts.append(x)
            dry.append((d["dry_mass_kg"], x + length / 2, length, ph_radius(d), True))
            placements.append({"part": p, "stage": si, "base_y_m": round(total - x - length, 5)})
            cap = d.get("propellant_capacity_kg")
            if cap:
                loads.append([cap, x + length / 2, length * 0.92, 0.146, False])
            if d["category"] == "engine" and engine["type"] in ("solid", "hybrid"):
                loads.append([engine["propellant_mass_kg"], x + length / 2, length * 0.85, 0.05, False])
            x += length
        if engine["type"] == "liquid":  # burn no more than the engine preset is rated for
            k = min(1, engine["propellant_mass_kg"] / sum(l[0] for l in loads))
            for l in loads:
                l[0] *= k
        for s in st.get("surface", []):
            d, host = parts[s["part"]], parts[st["stack"][s["on"]]]
            le = fronts[s["on"]] + host["length_m"] - s["offset_y_m"] - d["length_m"]
            f = d["fins"]
            dry.append((d["dry_mass_kg"], le + 0.6 * f["root_chord_m"], f["root_chord_m"],
                        ph_radius(d) + f["span_m"] * 0.42, True))
            fins.append((si, {**f, "leading_edge_from_nose_m": le}))
            placements.append({"part": s["part"], "stage": si,
                               "base_y_m": round(total - le - d["length_m"], 5)})
        stages.append({"usable": 1 - engine.get("residual_fraction", 0.0), "engine": engine, "dry": dry, "loads": [tuple(l) for l in loads],
                       "propellant": sum(l[0] for l in loads), "front": front})
    return total, placements, stages, fins


def ph_radius(part):
    return part["diameter_m"] / 2


def thrust(engine, t, pa):
    if engine["type"] == "solid":
        c = engine["thrust_curve_s_N"]
        return interp(c, t) if t < c[-1][0] else 0.0
    ideal = (engine["mass_flow_kg_s"] * engine["exhaust_velocity_m_s"]
             + engine["exit_pressure_pa"] * engine["exit_area_m2"])
    return engine["efficiency"] * ideal - pa * engine["exit_area_m2"]


def ascend(burns, area, cd_table, launch_alt, dt=0.01):
    """Vertical point-mass flight. burns: [(engine, usable propellant, mass at ignition)]."""
    h = v = t = vmax = mach_max = qmax = 0.0
    for i, (engine, prop, mass) in enumerate(burns):
        left, tb = prop, 0.0
        itot = ph.impulse(engine["thrust_curve_s_N"]) if engine["type"] == "solid" else 1
        last = i == len(burns) - 1
        while True:
            z = h + launch_alt
            rho, pa, a = density_pressure_sound(z)
            f = thrust(engine, tb, pa) if left > 1e-9 else 0.0
            if left <= 1e-9 or (engine["type"] == "solid" and tb > engine["burn_time_s"]):
                if not last or v <= 0:
                    break
                f = 0.0
            q = 0.5 * rho * v * v
            drag = q * area * interp(cd_table, abs(v) / a) * (1 if v >= 0 else -1)
            acc = (f - drag) / mass - MU / (RE + z) ** 2
            if h <= 0 and acc < 0 and v <= 0:
                acc = 0.0
                if tb > 1:
                    return None  # never leaves the pad
            v += acc * dt
            h += v * dt
            burn = min(left, (prop * f / itot if engine["type"] == "solid" else
                              engine["mass_flow_kg_s"]) * dt) if f > 0 else 0.0
            left -= burn
            mass -= burn
            t, tb = t + dt, tb + dt
            vmax, mach_max, qmax = max(vmax, v), max(mach_max, v / a), max(qmax, q)
    return {"apogee_agl_m": h, "time_to_apogee_s": t, "max_speed_m_s": vmax,
            "max_mach": mach_max, "max_dynamic_pressure_pa": qmax}


def summarise(build, parts, engines, drag):
    total, placements, stages, fins = assemble(build, parts, engines)
    r = 0.1524
    nose = parts[build["stages"][0]["stack"][0]]["length_m"]
    out, burns, dv = [], [], 0.0
    for i in reversed(range(len(stages))):  # firing order
        above = stages[:i + 1]
        items = [m for s in above for m in s["dry"] + s["loads"]]
        m, cg, long, axial = ph.mass_properties(items)
        burnt = [m2 for s in above for m2 in s["dry"]] + [l for s in above[:-1] for l in s["loads"]]
        left = 1 - above[-1]["usable"]  # leftover liquid settles at the bottom of its tank
        full = left if above[-1]["engine"]["type"] == "liquid" else 1
        burnt += [(m0 * left, x + length * (1 - full) / 2, length * full, *rest)
                  for m0, x, length, *rest in above[-1]["loads"]]
        m1, cg1, _, _ = ph.mass_properties(burnt)
        cn, moment = 2.0, 2.0 * 0.5 * nose
        for si, f in fins:
            if si <= i:
                c, cp = ph.barrowman(nose, r, f)
                cn += c - 2.0
                moment += c * cp - 2.0 * 0.5 * nose
        cp = moment / cn
        e = stages[i]["engine"]
        f0 = thrust(e, 0.34, 101325.0 if not out else 0.0)
        ve = (ph.impulse(e["thrust_curve_s_N"]) / e["propellant_mass_kg"] if e["type"] == "solid"
              else e["thrust_vacuum_N"] / e["mass_flow_kg_s"])
        dv += ve * math.log(m / m1)
        burns.append((e, stages[i]["propellant"] * stages[i]["usable"], m))
        out.append({"stage": i, "ignition_mass_kg": round(m, 2), "burnout_mass_kg": round(m1, 2),
                    "twr": round(f0 / (m * env.G0), 2), "cg_from_nose_m": round(cg, 3),
                    "cp_from_nose_m": round(cp, 3),
                    "static_margin_cal": round((cp - cg) / (2 * r), 2),
                    "static_margin_cal_burnout": round((cp - cg1) / (2 * r), 2),
                    "inertia_transverse_kg_m2": round(long, 2)})
    flight = ascend(burns, math.pi * r * r, drag, 0.0)
    return {"length_m": round(total, 4), "ideal_delta_v_m_s": round(dv, 1), "firing_order": out,
            "vertical_flight": {k: round(v, 2) for k, v in flight.items()}, "placements": placements}
