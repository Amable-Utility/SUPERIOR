"""Snap parts into a rocket, compute its flight properties, and estimate a vertical flight.

This is the reference for the build rules. The Rust core must reproduce these numbers;
it is not the simulation core (no attitude, wind, rotation or contacts here).
"""
import math

import environment as env
import physical as ph
from weights import DENSITY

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


def node(part, which):
    return next((n["size_m"] for n in part["attach_nodes"] if n["id"] == which), None)


def check(build, parts):
    """Return a list of human-readable problems. Empty means the rocket can fly."""
    errors = []
    flat = [pid for st in build["stages"] for pid in st["stack"]]
    unknown = [p for p in flat + [s["part"] for st in build["stages"] for s in st.get("surface", [])]
               if p not in parts]
    if unknown:
        return [f"unknown part: {p}" for p in unknown]
    for upper, lower in zip(flat, flat[1:]):
        a, b = node(parts[upper], "bottom"), node(parts[lower], "top")
        nozzle_over_interstage = parts[upper]["category"] == "engine" and parts[lower].get("separates")
        if b is None:
            errors.append(f"nothing can sit on top of {lower}")
        elif a is not None and a != b:
            errors.append(f"{upper} and {lower} have different diameters")
        elif a is None and not nozzle_over_interstage:
            errors.append(f"{upper} has no bottom node; put an interstage under an engine")
        elif a is None and node(parts[upper], "top") != b:
            errors.append(f"{upper} and {lower} have different diameters")
    # Tank domes and nozzles reach into hollow neighbours. Two that meet need an intertank or adapter between.
    above, room = None, 0.0
    for pid in flat:
        if "clear_m" not in parts[pid]:
            room += parts[pid]["length_m"]
            continue
        low, high = parts[pid]["clear_m"]
        if above and room + high < -1e-6:
            errors.append(f"{above} and {pid} run into each other inside; put a longer hollow part between them")
        above, room = pid, low
    if not flat or parts[flat[0]]["category"] not in ("nose", "escape", "capsule"):
        errors.append("the first part must be a nose")
    for i, st in enumerate(build["stages"]):
        cats = [parts[p]["category"] for p in st["stack"]]
        engines = [p for p in st["stack"] if parts[p]["category"] == "engine"]
        # A capsule on top may ride without an engine of its own.
        capsule_only = not engines and i == 0 and len(build["stages"]) > 1 and "capsule" in cats
        if len(engines) != 1 and not capsule_only:
            errors.append(f"stage {i + 1} needs exactly one engine")
        elif engines and ENGINE_TYPES[parts[engines[0]]["engine"]] == "liquid":
            held = {t["holds"] for p in st["stack"] for t in parts[p].get("tanks", [])}
            errors += [f"stage {i + 1} needs a {k} tank" for k in ("fuel", "oxidizer") if k not in held]
        elif engines and ENGINE_TYPES[parts[engines[0]]["engine"]] == "electric" and i == len(build["stages"]) - 1:
            errors.append("an electric engine cannot lift off")
        for s in st.get("surface", []):
            p = parts[s["part"]]
            if not 0 <= s["on"] < len(st["stack"]):
                errors.append(f"{s['part']} is attached to a part that does not exist")
                continue
            host = parts[st["stack"][s["on"]]]
            if s["offset_y_m"] < 0 or s["offset_y_m"] + p["length_m"] > host["length_m"] + 1e-9:
                errors.append(f"{s['part']} hangs off {st['stack'][s['on']]}")
            if p.get("fits", p["diameter_m"]) != host["diameter_m"]:
                errors.append(f"{s['part']} is made for a different diameter than {st['stack'][s['on']]}")
    if not any("recovery" in parts[p] for p in flat):
        errors.append("add a recovery bay, or the rocket cannot land")
    return errors


ENGINE_TYPES = {e["id"]: e["type"] for e in ph.engines()["engines"]}
NO_ENGINE = {"id": "none", "type": "none", "propellant_mass_kg": 0.0}


def weigh(part):
    """Dry mass and its height above the part's aft face, from volumes and densities."""
    items = [(DENSITY[i["material"]] * i["volume_m3"], i["at_m"]) for i in part["made_of"]]
    m = sum(a for a, _ in items)
    return m, sum(a * y for a, y in items) / m


def add_volumes(a, build, parts):
    """What a finished rocket is filled with, in cubic metres and kg. Must agree with core/src/rocket.rs."""
    out = math.pi / 3 * sum((x1 - x0) * (r0 * r0 + r0 * r1 + r1 * r1) for (x0, r0), (x1, r1) in zip(a["outline"], a["outline"][1:]) if x1 > x0)
    sums = {}

    def add(material, m3):
        sums[material] = sums.get(material, 0.0) + m3

    fins = 0.0
    for st in build["stages"]:
        for p in st["stack"] + [s["part"] for s in st.get("surface", [])]:
            for i in parts[p]["made_of"]:
                add(i["material"], i["volume_m3"])
        fins += sum(i["volume_m3"] for s in st.get("surface", []) for i in parts[s["part"]]["made_of"])
    hardware = sum(sums.values())
    liquid = 0.0
    for material, kg in ((m, k) for s in a["stages"] for m, k in s["held"]):
        add(material, kg / DENSITY[material])
        liquid += kg / DENSITY[material]
    kg = sum(DENSITY[m] * v for m, v in sums.items())
    held = sum(s["propellant"] for s in a["stages"])
    return {"outside_m3": round(out, 3), "hardware_m3": round(hardware, 4), "propellant_m3": round(liquid, 3),
            "empty_m3": round(out - liquid - hardware + fins, 3), "dry_kg": round(kg - held, 2),
            "propellant_kg": round(held, 2), "total_kg": round(kg, 2)}


def assemble(build, parts, engines):
    """Stations run from the nose tip. Stages are listed top first and fire bottom first."""
    total = sum(parts[p]["length_m"] for st in build["stages"] for p in st["stack"])
    x, placements, stages, fins, body, escape = 0.0, [], [], [], [], None
    outline = [(0.0, 0.0)]
    for si, st in enumerate(build["stages"]):
        dry, loads, kinds, front, fronts = [], [], [], x, []
        engine, count, limit = NO_ENGINE, 1, math.inf
        for p in st["stack"]:
            if "engine" in parts[p]:
                engine, count = engines[parts[p]["engine"]], parts[p].get("count", 1)
                limit = engine.get("propellant_mass_kg", math.inf)
        fill = st.get("fill", 1.0)
        for p in st["stack"]:
            d = parts[p]
            length, r = d["length_m"], d["diameter_m"] / 2
            fronts.append(x)
            mass, height = weigh(d)
            lump = (mass, x + length - height, length, r, True)
            if d["category"] == "escape":
                escape = lump
            else:
                dry.append(lump)
            placements.append({"part": p, "stage": si, "base_y_m": round(total - x - length, 5)})
            for t in d.get("tanks", []):
                kinds.append(t["material"])
                loads.append([DENSITY[t["material"]] * t["volume_m3"] * fill,
                              x + length - t["base_m"] - t["length_m"] * fill / 2, t["length_m"] * fill, t["radius_m"], False])
            if d["category"] == "engine" and engine["type"] in ("solid", "hybrid"):
                g = d["grain"]
                kinds.append("solid_propellant")
                loads.append([limit, x + length - g["base_m"] - g["length_m"] / 2, g["length_m"], g["radius_m"], False])
            for s, r1 in d["outline_m"]:
                (x0, r0), x1 = outline[-1], x + s
                if d.get("pointed") and r1 > r0:  # a rounded nose, not a cone
                    outline += [(x0 + (x1 - x0) * k / 16, r1 * math.sqrt(k / 16)) for k in range(1, 17)]
                else:
                    outline.append((x1, r1))
                if r1 != r0:
                    if d.get("pointed"):
                        body.append((si, r1 * r1 - r0 * r0, x0 + (x1 - x0) / 2))
                    else:
                        body.append((si, r1 * r1 - r0 * r0, x0 + (x1 - x0) / 3 * (1 + r1 / (r0 + r1))))
            x += length
        if engine["type"] == "liquid":  # burn no more than the engine preset is rated for
            k = min(1, limit / sum(l[0] for l in loads))
            for l in loads:
                l[0] *= k
        for s in st.get("surface", []):
            d, host = parts[s["part"]], parts[st["stack"][s["on"]]]
            le = fronts[s["on"]] + host["length_m"] - s["offset_y_m"] - d["length_m"]
            f = {**d["fins"], "leading_edge_from_nose_m": le}
            f.setdefault("body_radius_m", d["diameter_m"] / 2)
            dry.append((weigh(d)[0], le + 0.6 * f["root_chord_m"], f["root_chord_m"],
                        f["body_radius_m"] + f["span_m"] * 0.42, True))
            fins.append((si, f))
            placements.append({"part": s["part"], "stage": si,
                               "base_y_m": round(total - le - d["length_m"], 5)})
        stages.append({"usable": 1 - engine.get("residual_fraction", 0.0), "engine": engine, "count": count,
                       "dry": dry, "loads": [tuple(l) for l in loads],
                       "held": [(k, l[0]) for k, l in zip(kinds, loads)],
                       "propellant": sum(l[0] for l in loads), "front": front})
    return {"length": total, "radius": max(r for _, r in outline), "placements": placements, "stages": stages,
            "fins": fins, "body": body, "escape": escape, "outline": outline}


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
    a = assemble(build, parts, engines)
    r, stages = a["radius"], a["stages"]
    out, burns, dv = [], [], 0.0
    for i in reversed(range(len(stages))):  # firing order
        e, count = stages[i]["engine"], stages[i]["count"]
        if e["type"] == "none":
            continue
        above = stages[:i + 1]
        tower = [a["escape"]] if a["escape"] and not out else []  # dropped soon after the first burnout
        items = [m for s in above for m in s["dry"] + s["loads"]] + tower
        m, cg, long, axial = ph.mass_properties(items)
        burnt = [m2 for s in above for m2 in s["dry"]] + [l for s in above[:-1] for l in s["loads"]] + tower
        left = 1 - above[-1]["usable"]  # leftover liquid settles at the bottom of its tank
        full = left if e["type"] == "liquid" else 1
        burnt += [(m0 * left, x + length * (1 - full) / 2, length * full, *rest)
                  for m0, x, length, *rest in above[-1]["loads"]]
        m1, cg1, _, _ = ph.mass_properties(burnt)
        cn = moment = 0.0
        for si, change, at in a["body"]:
            if si <= i:
                c = 2 * change / r ** 2
                cn, moment = cn + c, moment + c * at
        for si, f in a["fins"]:
            if si <= i:
                # barrowman() adds a nose of slope 2 at station 0; take it off again.
                c, cp = ph.barrowman(0.0, f["body_radius_m"], f)
                k = (f["body_radius_m"] / r) ** 2
                cn, moment = cn + (c - 2.0) * k, moment + c * cp * k
        cp = moment / cn
        f0 = count * thrust(e, 0.34, 101325.0 if not out else 0.0)
        f1 = f0 if e["type"] == "solid" else count * thrust(e, 0.34, 0.0)
        ve = (ph.impulse(e["thrust_curve_s_N"]) / e["propellant_mass_kg"] if e["type"] == "solid"
              else e["thrust_vacuum_N"] / e["mass_flow_kg_s"])
        dv += ve * math.log(m / m1)
        burns.append((e, stages[i]["propellant"] * stages[i]["usable"], m))
        report = {"stage": i, "ignition_mass_kg": round(m, 2), "burnout_mass_kg": round(m1, 2),
                  "twr": round(f0 / (m * env.G0), 2), "cg_from_nose_m": round(cg, 3),
                  "cp_from_nose_m": round(cp, 3),
                  "static_margin_cal": round((cp - cg) / (2 * r), 2),
                  "static_margin_cal_burnout": round((cp - cg1) / (2 * r), 2),
                  "inertia_transverse_kg_m2": round(long, 2)}
        if e["type"] != "solid":
            report["burnout_g"] = round(f1 / (m1 * env.G0), 2)
        out.append(report)
    result = {"length_m": round(a["length"], 4), "ideal_delta_v_m_s": round(dv, 1), "firing_order": out,
              "volume": add_volumes(a, build, parts), "placements": a["placements"]}
    if drag:
        flight = ascend(burns, math.pi * r * r, drag, 0.0)
        result["vertical_flight"] = {k: round(v, 2) for k, v in flight.items()}
    return result
