"""SUPERIOR's own full-size parts, with their engine presets.

Every size, engine and shape here is invented for this game. The numbers lie inside the range that real
engines of the same kind reach, so nothing is stronger than physics allows. Weights are worked out in
weights.py from the sizes. Real rockets are kept apart, in core/tests/real, only to check the flight core.
"""
import math

import bigshapes as bs
import ownshapes as own
import weights as w
from meshlib import Mesh, cylinder
from weights import G0, Bill, tank_pressure, tank_volume

OWN = "SUPERIOR's own design"
ENGINE = f"{OWN}; performance inside the range of real engines that burn the same kind of propellant"
FILL = 0.97  # tanks are loaded with about 3% of gas space

# Body radii, m. Parts with the same radius fit together; adapters join the others.
GARNET, LANTERN, TANDEM, ONYX, CREW, UPPER, BOREAS, MERIDIAN = 0.80, 1.00, 1.60, 1.95, 2.10, 3.50, 4.40, 5.40


def liquid(eid, name, prop, vac_n, isp_vac, sea_n, exit_r, gimbal, throttle=(1.0, 1.0), restarts=0, source=ENGINE):
    """Performance only. The gap between vacuum and sea-level thrust is air pressing on the nozzle exit."""
    flow = vac_n / (isp_vac * G0)
    area = (vac_n - sea_n) / 101325.0 if sea_n else math.pi * exit_r ** 2
    return {"id": eid, "type": "liquid", "display": name, "propellant": prop,
            "provenance": source,
            "thrust_vacuum_N": vac_n, "isp_vacuum_s": isp_vac, "mass_flow_kg_s": round(flow, 5),
            "exhaust_velocity_m_s": round(isp_vac * G0, 4), "exit_pressure_pa": 0.0,
            "exit_area_m2": round(area, 5), "efficiency": 1.0,
            "thrust_model": "F = efficiency * (mdot * ve + pe * Ae) - pa * Ae",
            "residual_fraction": 0.005, "gimbal_deg": gimbal, "throttle": list(throttle), "restarts": restarts}


# Thrust of the booster over time: a strong start, a dip while the air is thickest, then a long tail.
ONYX_CURVE = [(0.0, 0.0), (0.4, 11.4e6), (6, 13.0e6), (15, 13.9e6), (24, 13.6e6), (36, 11.2e6), (48, 10.1e6), (60, 10.7e6),
              (74, 11.3e6), (86, 10.2e6), (98, 8.3e6), (106, 5.9e6), (111, 2.4e6), (115, 0.0)]
ONYX_ISP = 245.0  # s, at sea level
ONYX_KG = round(sum((b[0] - a[0]) * (a[1] + b[1]) / 2 for a, b in zip(ONYX_CURVE, ONYX_CURVE[1:])) / (ONYX_ISP * G0), -2)


def engines():
    onyx = {"id": "onyx", "type": "solid", "display": "Onyx solid booster", "propellant": "composite_solid", "provenance": ENGINE,
            "thrust_curve_s_N": [list(p) for p in ONYX_CURVE], "burn_time_s": ONYX_CURVE[-1][0],
            "propellant_mass_kg": ONYX_KG, "mass_model": "propellant remaining falls in proportion to impulse delivered",
            "ambient_correction": "none: the thrust is given at sea level",
            "gimbal_deg": 5.0, "throttle": [1.0, 1.0], "restarts": 0}
    return [
        liquid("basalt", "Basalt", "lox_kerosene", 6.2e6, 303, 6.2e6 * 265 / 303, 1.62, 5.5, (0.7, 1.0)),
        liquid("cobalt", "Cobalt", "lox_hydrogen", 1290e3, 428, None, 1.12, 6.5, restarts=2),
        liquid("glacier", "Glacier", "lox_hydrogen", 2050e3, 446, 1660e3, 1.14, 9.0, (0.6, 1.0)),
        liquid("quartz", "Quartz", "lox_hydrogen", 122e3, 456, None, 1.0, 4.5, restarts=3),
        liquid("flint", "Flint", "lox_alcohol", 455e3, 246, 402e3, 0.6, 5.0),
        liquid("garnet", "Garnet", "storable", 78e3, 296, None, 0.43, 3.0, restarts=3),
        liquid("amber", "Amber", "storable", 98e3, 315, None, 1.15, 7.0, restarts=40),
        liquid("opal", "Opal", "storable", 30e3, 314, None, 0.55, 6.0, restarts=80),
        liquid("topaz", "Topaz", "storable", 52e3, 309, None, 0.78, 6.0, (0.12, 1.0), 12),
        liquid("jasper", "Jasper", "storable", 80e3, 285, 80e3 * 250 / 285, 0.176, 8.0, (0.2, 1.0), 8),
        onyx,
        {"id": "halo", "type": "electric", "display": "Halo ion engine", "propellant": "xenon",
         "provenance": ENGINE, "thrust_vacuum_N": 0.110, "isp_s": 3000, "input_power_w": 2650,
         "mass_flow_kg_s": round(0.110 / 3000 / G0, 10), "propellant_mass_kg": 80.0,
         "thrust_model": "constant thrust; needs power and ambient pressure below 0.01 Pa",
         "gimbal_deg": 5.0, "throttle": [0.2, 1.0], "restarts": 5000}]


# What the shape rules need to know about each engine: chamber pressure, throat radius, exit radius,
# nozzle length, metals, whole weight. The weights follow the thrust as they do for real engines of each kind.
SHAPES = {
    "basalt": (8.2e6, 0.36, 1.62, 3.9, {}, 6500),
    "cobalt": (6.0e6, 0.20, 1.12, 2.5, {"hot": "stainless_304", "bell": "stainless_304"}, 1750),
    "glacier": (18.0e6, 0.132, 1.14, 2.95, {}, 2950),
    "quartz": (4.2e6, 0.075, 1.0, 2.9, {"hot": "stainless_304", "bell": "stainless_304"}, 325),
    "flint": (2.8e6, 0.19, 0.60, 1.2, {"hot": "carbon_steel", "bell": "carbon_steel"}, 740),
    "garnet": (3.4e6, 0.064, 0.43, 1.2, {"hot": "aluminum_6061_t6", "bell": "titanium"}, 138),
    "amber": (0.8e6, 0.150, 1.15, 2.6, {"hot": "titanium", "bell": "niobium", "pump": False}, 300),
    "opal": (0.9e6, 0.078, 0.55, 1.25, {"hot": "stainless_304", "bell": "niobium", "pump": False}, 122),
    "topaz": (0.75e6, 0.108, 0.78, 1.9, {"hot": "titanium", "bell": "niobium", "pump": False}, 190),
    "jasper": (6.0e6, 0.050, 0.176, 0.62, {"hot": "stainless_304", "bell": "stainless_304"}, 95),
}
LIQUIDS = {"lox_kerosene": ("liquid_oxygen", "kerosene"), "lox_hydrogen": ("liquid_oxygen", "liquid_hydrogen"),
           "lox_alcohol": ("liquid_oxygen", "alcohol"), "storable": ("nitrogen_tetroxide", "hydrazine_fuel")}

# ---- tank shapes: (radius, cylinder height, dome height, end domes) ----
# End domes 0: the lower dome is shared with the tank below and bulges up into this one, so what it takes
# away the upper dome gives back.
T = {
    "m1_ox": (MERIDIAN, 11.2, 3.4, 2), "m1_fuel": (MERIDIAN, 5.3, 3.4, 2),
    "m2_fuel": (MERIDIAN, 12.0, 3.0, 0), "m2_ox": (MERIDIAN, 0.0, 2.9, 2),
    "m3_fuel": (UPPER, 7.8, 1.8, 0), "m3_ox": (UPPER, 0.0, 1.7, 2),
    "boreas_fuel": (BOREAS, 21.5, 3.1, 2), "boreas_ox": (BOREAS, 5.5, 3.1, 2),
    "tandem_fuel": (TANDEM, 5.0, 1.12, 0), "tandem_ox": (TANDEM, 0.5, 1.10, 2),
    "lantern_fuel": (LANTERN, 3.9, 0.5, 2), "lantern_ox": (LANTERN, 3.7, 0.5, 2),
}
# Height of the bottom of each tank's straight wall above the lower face of its part.
BASE = {"m1_ox": 0.0, "m1_fuel": 0.0, "m2_fuel": 0.2, "m2_ox": 1.8, "m3_fuel": 0.2, "m3_ox": 1.8,
        "boreas_fuel": 3.2, "boreas_ox": 0.0, "tandem_fuel": 0.2, "tandem_ox": 1.3, "lantern_fuel": 0.53, "lantern_ox": 0.08}


def clear(key, length):
    """Free height inside the part below and above its tank, on the centre line. Negative: it sticks out."""
    _, h, dome, domes = T[key]
    base = BASE[key]
    return {"clear_m": [round(base - dome if domes else base + dome, 3), round(length - base - h - dome, 3)]}


# Slosh baffles: heights in the part, ring width, sheet thickness. Drawn by interiors.py, weighed here.
BAFFLES = {"m2_fuel": ((1.9, 3.7, 5.5, 7.3, 9.1, 10.9), 0.24, 1.6e-3), "m3_fuel": ((4.8,), 0.35, 1.6e-3),
           "m3_ox": ((0.8, 1.3, 1.75), 0.35, 1.6e-3), "boreas_ox": ((0.8, 1.7, 2.6, 3.5), 0.55, 1.6e-3),
           "tandem_fuel": ((3.1,), 0.12, 0.8e-3), "tandem_ox": ((0.9, 1.3), 0.15, 0.8e-3)}
BOTTLE_PA = 21e6  # helium and air bottles, about 3,000 psi
# Service module: one sump and one storage tank for each liquid, with round ends (radius, overall height).
SERVICE_TANKS = ((0.67, 3.75), (0.60, 3.78))


def volume(key):
    return tank_volume(*T[key])


def add_engine(b, eid, count, at, tanks):
    """tanks: volumes of the oxidizer and fuel tanks this engine is meant for. They set the pump sizes."""
    e = next(e for e in engines() if e["id"] == eid)
    pc, throat, exit_r, nozzle, how, whole = SHAPES[eid]
    names = LIQUIDS[e["propellant"]]
    load = [w.DENSITY[n] * v for n, v in zip(names, tanks)]
    flows = [(n, e["mass_flow_kg_s"] * m / sum(load)) for n, m in zip(names, load)]
    one = Bill(b.length)
    w.liquid_engine(one, at, e["thrust_vacuum_N"], pc, throat, exit_r, nozzle, flows, **how)
    found = one.fittings(whole, at=at)
    for i in one.items:
        b.add("engine " + i["what"], i["material"], i["volume_m3"] * count, i["at_m"])
    return {"mass_kg": whole, "shapes_alone_kg": round(found, 1), "source": OWN}


def tank(holds, material, key, fill=FILL):
    """The liquid, as a plain cylinder of the same volume and balance point."""
    r, h, dome, domes = T[key]
    v = tank_volume(r, h, dome, domes) * fill
    low = BASE[key] + dome * 2 / 3 * (-1 if domes else 1)
    return {"holds": holds, "material": material, "volume_m3": round(v, 4), "base_m": round(low, 3),
            "length_m": round(v / fill / (math.pi * r * r), 3), "radius_m": r}


def capsule(length, r, top_r, inside_m3, crew, shield, shield_m, skin="titanium"):
    """Pressure shell, outer skin, heat shield, crew and the boxes packed around them."""
    b = Bill(length)
    b.cone("pressure shell", skin, r * 0.9, top_r * 0.9, length, 1.6e-3, length * 0.4)
    b.cone("outer skin", "nickel_alloy", r, top_r, length, 0.9e-3, length * 0.4)
    b.dome("heat shield", shield, r, 0.2 * r, shield_m, 0.0)
    b.dome("heat shield backing", "stainless_304", r, 0.2 * r, 1.0e-3, 0.0)
    # Boxes, batteries, oxygen and couches fill about 30% of a capsule, mostly low down.
    b.add("instruments and life support", "electronics", 0.30 * inside_m3, length * 0.28)
    b.add("crew in suits", "people", 0.10 * crew, length * 0.3)
    b.add("windows", "glass", 0.004 * crew + 0.004, length * 0.5)
    return b


def canopy(b, count, diameter, at):
    """Nylon cloth, 0.06 mm thick, and lines as long as the canopy is wide."""
    area = math.pi / 4 * diameter ** 2
    b.add("parachute cloth", "ripstop_nylon", count * area * 6e-5 * 1.35, at)
    return b.add("parachute lines", "ripstop_nylon", count * 68 * 1.2 * diameter * 1.2e-5, at)


def add(part, save_model):
    """part(...) files one catalogue entry; save_model(...) writes an extra model."""
    white, black, bare, slate = "tank_white", "tank_black", "bare_metal", "tank_slate"
    sw, sb = "stringer_white", "stringer_slate"
    W, K, O = [white], [slate], ["painted_orange"]
    stripe, ribbed = own.stripes(), own.stripes(sw, sb)

    def p(pid, name, cat, bill, r, mesh, family, top=None, bottom=None, r_top=None, **kw):
        if "overhang_m" in kw:  # a nozzle or retro pack needs room in the part below
            kw["clear_m"] = [-kw["overhang_m"], kw.pop("clear_top", 0.0)]
        part(pid, name, cat, bill, r, mesh, OWN, top=top, bottom=bottom, family=family, r_top=r_top, **kw)

    def stack(r_top, r_bottom=None):
        r_bottom = r_top if r_bottom is None else r_bottom
        return {"top": 2 * r_top, "bottom": 2 * r_bottom}

    chute = lambda i, n, d, cd, h: {"id": i, "count": n, "diameter_m": d, "cd": cd,
                                    "deploy": {"event": "descent_below_agl", "altitude_m": h}}

    # ================= Lantern =================
    fam, R = "Lantern, one crew", LANTERN
    b = Bill(4.9)
    b.shell("rocket case", "case_steel", 0.20, 1.7, 3.2e-3, 3.9)
    b.add("escape propellant", "solid_propellant", math.pi * 0.195 ** 2 * 1.6 * 0.62, 3.9)
    b.pipe("truss", "carbon_steel", 0.06, 4 * 2.9 + 4 * 4 * 0.9, 2.6e-3, 1.5)
    b.cone("nozzles", "carbon_steel", 0.04, 0.09, 0.35, 4 * 0.010, 3.0)
    b.add("nose weight", "carbon_steel", 0.0035, 4.7)
    p("escape_lantern", "Lantern escape tower", "escape", b, 0.20,
      bs.escape_tower(4.9, 0.33, 0.20, 1.85, body=white, truss="painted_orange", legs=4),
      fam, bottom=0.66, r_top=0.02, outline=[[0.0, 0.02], [0.6, 0.20], [4.9, 0.20]])

    b = capsule(2.5, 1.0, 0.36, 3.6, 1, "ablator", 0.035)
    canopy(b, 2, 20.0, 2.0)
    b.add("retro rockets", "solid_propellant", 3 * 0.0115, -0.25).add("retro cases", "carbon_steel", 3 * 0.0032, -0.25)
    p("capsule_lantern", "Lantern capsule", "capsule", b, 1.0, own.capsule_one(),
      
      fam, top=0.66, bottom=2 * R, overhang_m=0.45,
      outline=own.outline(own.ONE), crew=1, crew_limit_g=11.0,
      recovery=[{**chute("drogue", 1, 1.83, 0.7, 6400.0)}, {**chute("main", 1, 20.0, 0.75, 3000.0)}])

    b = Bill(3.1)
    b.structure("skin", "aluminum_5052", R, R, 3.1, 2400, 8.0)
    b.add("guidance boxes and batteries", "electronics", 0.42, 1.9).add("wiring", "wiring", 0.022, 1.6)
    b.add("ballast", "carbon_steel", 0.040, 2.7).disc("shelves", "aluminum_6061_t6", R * 0.98, 3 * 2.0e-3, 1.7)
    p("lantern_instruments", "Lantern instrument section", "avionics", b, R,
      bs.section(3.1, R, R, [(0, .02, O), (.02, .7, stripe), (.7, 1, K)], (0.6, 0.6 + math.pi)),
      fam, separates=True, **stack(R))

    for key, holds, mat, pid, name, length, rows in (
            ("lantern_fuel", "fuel", "alcohol", "lantern_tank_fuel", "Lantern alcohol tank", 4.5,
             [(0, .02, O), (.02, 1, stripe)]),
            ("lantern_ox", "oxidizer", "liquid_oxygen", "lantern_tank_oxidizer", "Lantern oxygen tank", 4.3,
             [(0, .02, O), (.02, 1, stripe)])):
        r, h, dome, n = T[key]
        b = Bill(length)
        b.tank("tank", "aluminum_5052", r, h, dome, tank_pressure(mat, h, 2.0), BASE[key], carries_kg=16000, g=3.0)
        b.structure("skirts", "aluminum_5052", R, R, length - h, 16000, 3.0)
        b.shell("slosh baffles", "aluminum_5052", R, h, 0.4e-3)
        b.pipe("feed line", "aluminum_6061_t6", 0.25, length, 2.0e-3)
        p(pid, name, "tank", b, R, own.name_down(bs.section(length, R, R, rows, (0.8,)), R, 4.2, .37) if holds == "fuel" else bs.section(length, R, R, rows, (0.8,)),
      fam,
          tanks=[tank(holds, mat, key)], **clear(key, length), **stack(R))

    L = 3.65
    b = Bill(L)
    b.structure("tail skirt", "aluminum_5052", R, R, 2.9, 30000, 2.0, 2.2)
    b.add("thrust frame", "carbon_steel", 1.4 * 395e3 * 3 * R / (0.5 * 1.2e9), 2.6)
    b.add("peroxide tanks", "aluminum_5052", (4 * math.pi * 0.41 ** 2 + 4 * math.pi * 0.227 ** 2) * 4.0e-3, 2.36)
    b.add("pressure bottles", "titanium", 0.012, 2.8).add("exhaust vanes", "graphite", 4 * 0.004, 0.1)
    check = add_engine(b, "flint", 1, 1.6, (volume("lantern_ox"), volume("lantern_fuel")))
    m = bs.section(L - .55, R, R, [(0, .45, K), (.45, .5, O), (.5, 1, stripe)], ends=False)
    m = Mesh().merge(m, (0, .55, 0))
    nozzle = bs.bell_nozzle(0.19, 0.60, 1.9, hoops=5)
    m.merge(nozzle, (0, 1.9, 0))
    bs.end_plate(m, R, 0.9)
    m.merge(cylinder(Mesh(), "primer_green", R * 0.98, L - 0.05, L - 0.03, 48))
    p("engine_flint", "Flint engine and tail", "engine", b, R, m,
      fam, top=2 * R, engine="flint", engine_check=check, clear_m=[0.0, 0.9])

    spec = (3, 2.3, 0.80, 1.25, 1.35, 0.12)
    b = Bill(spec[1])
    b.add("skins", "aluminum_5052", 3 * 2 * 1.25 * (2.3 + .80) / 2 * 1.6e-3 * 1.4, 0.7)
    b.add("rudders and motors", "aluminum_6061_t6", 3 * 0.005, 0.2)
    p("fins_lantern", "Lantern fins (3)", "fins", b, R, bs.big_fins(*spec, R, slate),
      fam, fins=planform(spec), surface=True)

    # ================= Meridian =================
    fam = "Meridian, moon rocket"
    A, S4, S5 = CREW, UPPER, MERIDIAN
    b = Bill(8.2)
    b.shell("rocket case", "case_steel", 0.36, 4.3, 4.8e-3, 5.7)
    b.add("escape propellant", "solid_propellant", math.pi * 0.355 ** 2 * 3.6 * 0.66, 5.7)
    b.pipe("truss", "titanium", 0.09, 4 * 2.2 + 4 * 4 * 0.8, 5.0e-3, 3.0)
    b.cone("nozzles", "carbon_steel", 0.08, 0.22, 0.7, 4 * 0.014, 3.4)
    b.cone("cover over the capsule", "fiberglass_panel", A, 0.35, 2.8, 4.0e-3, -1.9)
    b.cone("cork on the cover", "cork", A, 0.35, 2.8, 12.0e-3, -1.9)
    b.add("nose weight", "carbon_steel", 0.035, 7.8)
    p("escape_meridian", "Meridian escape tower", "escape", b, 0.36,
      bs.escape_tower(8.2, 0.42, 0.36, 4.4, cover=own.bell_cover(), body=white, truss=slate, legs=3),
      fam, bottom=0.8, r_top=0.02, outline=[[0.0, 0.02], [0.9, 0.36], [4.4, 0.36], [8.2, 0.42]])

    b = capsule(3.0, A, 0.4, 17.0, 3, "ablator", 0.040, "aluminum_2014")
    b.cone("ablator on the sides", "ablator", A, 0.4, 3.0, 0.018, 1.2)
    canopy(b, 3, 27.0, 2.3)
    b.add("landing water ballast and wiring", "wiring", 0.05, 0.6)
    p("capsule_meridian", "Meridian capsule", "capsule", b, A, own.capsule_three(),
      fam, top=0.8, bottom=2 * A,
      crew=3, crew_limit_g=6.0,
      outline=own.outline(own.THREE),
      recovery=[chute("drogues", 2, 5.03, 0.7, 7300.0), chute("mains", 3, 27.0, 0.75, 3048.0)])

    L = 4.6
    v_ox = v_fuel = sum(math.pi * r * r * (tall - 2 * r / 3) for r, tall in SERVICE_TANKS)
    b = Bill(L)
    b.structure("outer panels", "aluminum_7075", A, A, L, 9700, 6.0)
    b.add("honeycomb filling and inner walls", "aluminum_5052", 6 * A * L * 1.6e-3, 2.3)
    for name in ("oxidizer", "fuel"):
        for (r, tall), which in zip(SERVICE_TANKS, ("sump", "storage")):
            b.tank(f"{name} {which} tank", "titanium", r, tall - 2 * r, r * 0.999, 1.3e6, 0.1 + r)
    b.add("helium bottles", "titanium", 0.18, 2.0)
    b.add("end bulkheads", "aluminum_7075", 2 * math.pi * (A ** 2 - 0.56 ** 2) * 2.0e-3, 2.1)
    b.add("fuel cells, tanks and radios", "electronics", 2.1, 2.6)
    b.add("wiring", "wiring", 0.08, 2.3)
    check = add_engine(b, "amber", 1, 0.2, (v_ox, v_fuel))
    p("service_meridian", "Meridian service module", "engine", b, A, own.service(L, A),
      fam, top=2 * A, engine="amber", overhang_m=2.32,
      engine_check=check, clear_top=0.0,
      tanks=[{"holds": "oxidizer", "material": "nitrogen_tetroxide", "volume_m3": round(v_ox * FILL, 4), "base_m": 0.2, "length_m": 3.7, "radius_m": 1.4},
             {"holds": "fuel", "material": "hydrazine_fuel", "volume_m3": round(v_fuel * FILL, 4), "base_m": 0.2, "length_m": 3.7, "radius_m": 1.4}],
      thrusters={"count": 16, "thrust_N": 490, "kind": "490 N steering thruster", "provenance": OWN})

    def lander(b):
        """Lunar module: thin shells, four descent and four ascent tanks, both engines, legs."""
        b.add("lander skins and beams", "aluminum_7075", 95 * 2.4e-3 + 0.12, 3.2)
        b.add("lander foil blankets", "aramid_cord", 95 * 1.2e-3, 3.2)
        b.add("lander tanks", "titanium", 4 * w.dome_area(0.65, 0.649) * 2 * 1.8e-3 + 4 * w.dome_area(0.62, 0.619) * 2e-3, 2.6)
        b.pipe("lander legs", "aluminum_7075", 0.14, 4 * 9.0, 4.0e-3, 2.0)
        b.add("lander equipment and cargo", "electronics", 1.6, 4.0)
        b.add("lander wiring", "wiring", 0.05, 4.0)
        add_engine(b, "topaz", 1, 2.2, (1, 1))
        b.add("lander oxidizer aboard", "nitrogen_tetroxide", (2 * 1.906 + 1.02) * FILL, 2.7)
        b.add("lander fuel aboard", "hydrazine_fuel", (2 * 1.906 + 1.02) * FILL, 2.7)
        return b

    for pid, name, lm in (("adapter_meridian_lander", "Adapter with moon lander", True), ("adapter_meridian", "Meridian adapter, empty", False)):
        L = 8.53
        b = Bill(L)
        b.structure("panels", "aluminum_7075", S4, A, L, 30000, 4.5)
        b.cone("cork", "cork", S4, A, L, 0.8e-3)
        if lm:
            b.pipe("arms that hold the lander", "aluminum_7075", 0.10, 8 * 1.1, 4.0e-3, 2.3)
        if lm:
            lander(b)
            save_model("models/parts/lander.glb", "lander", own.lander())
        p(pid, name, "structure", b, S4, bs.section(L, S4, A, [(0, .02, O), (.02, .9, stripe), (.9, 1, K)], ends=False),
      fam, separates=True, r_top=A, bottom=2 * S4, top=2 * A,
          **({"extra_models": ["models/parts/lander.glb"]} if lm else {}))

    b = Bill(0.91)
    b.structure("ring", "aluminum_7075", S4, S4, 0.91, 48000, 4.5)
    b.add("computer, gyros and cooling plates", "electronics", 1.6, .45).add("wiring", "wiring", 0.06, .45)
    p("meridian_instruments", "Meridian instrument ring", "avionics", b, S4,
      bs.section(0.91, S4, S4, [(0, .1, O), (.1, 1, [sb])], ends=False), fam, **stack(S4))

    # --- third stage ---
    r, h, dome, _ = T["m3_fuel"]
    b = Bill(9.0)
    b.tank("hydrogen tank", "aluminum_2014", r, h, dome, tank_pressure("liquid_hydrogen", h, 4, 2.2e5), 0.2, domes=1, carries_kg=48000, g=4.5)
    b.shell("hydrogen insulation", "foam", r * .99, h, 0.025)
    b.structure("forward skirt", "aluminum_7075", r, r, 2.0, 48000, 4.5, 8.0)
    b.add("helium bottles", "titanium", 0.10, 2.0).add("wiring", "wiring", 0.05)
    b.baffles("aluminum_2014", r, *BAFFLES["m3_fuel"])
    p("meridian3_tank_fuel", "Third stage hydrogen tank", "tank", b, S4,
      bs.section(9.0, S4, S4, [(0, .82, stripe), (.82, 1, ribbed)], (0.8, 2.4)),
      fam, tanks=[tank("fuel", "liquid_hydrogen", "m3_fuel")], **clear("m3_fuel", 9.0), **stack(S4))
    r, h, dome, _ = T["m3_ox"]
    b = Bill(1.6)
    b.tank("oxygen tank", "aluminum_2014", r, 0, dome, tank_pressure("liquid_oxygen", 2 * dome, 4, 2.7e5), 1.8)
    b.shell("shared bulkhead core", "fiberglass_panel", r * .8, 1.5, 0.004, 2.7)
    b.structure("aft skirt", "aluminum_7075", r, r, 1.6, 135000, 4.5)
    b.add("steering units and ullage rockets", "electronics", 0.6, .8)
    b.baffles("aluminum_2014", r, *BAFFLES["m3_ox"])
    p("meridian3_tank_oxidizer", "Third stage oxygen tank", "tank", b, S4, bs.section(1.6, S4, S4, [(0, .06, O), (.06, 1, ribbed)]), fam,
      tanks=[tank("oxidizer", "liquid_oxygen", "m3_ox")], **clear("m3_ox", 1.6), **stack(S4))

    def cobalt_stage(pid, name, count, r, length, spots, overhang, **kw):
        b = Bill(length)
        b.cone("thrust cone", "aluminum_7075", r * .95, r * .35, 2.0,
               STIFF(count * 1290e3, r * .35), 0.5)
        b.structure("aft skirt", "aluminum_7075", r, r, length, kw.pop("carries"), 4.5)
        check = add_engine(b, "cobalt", count, -0.4, (volume("m2_ox"), volume("m2_fuel")))
        b.pipe("feed lines", "stainless_304", 0.2, count * 8, 1.6e-3, 0.6)
        if pid == "engine_cobalt":
            b.bottles("helium bottles", "titanium", 8, 0.312, BOTTLE_PA, -0.1)
        e = bs.bell_nozzle(0.20, 1.12, 3.0, hoops=5)
        bs.pump(e, 0.2, 3.0), bs.pump(e, 0.2, 3.0, -1)
        m = bs.section(length, r, r, [(0, 1, ribbed)], ends=False)
        bs.lathe(m, "primer_green", [(r * .4, -0.1), (r * .97, length * .8)], 48)
        bs.end_plate(m, r * .4, -0.1, "primer_green")
        bs.cluster(e, spots, -0.35, m)
        p(pid, name, "engine", b, r, m, fam, top=2 * r, engine="cobalt", count=count,
          overhang_m=overhang, engine_check=check, nozzles_m=spots, **kw)

    def STIFF(thrust, r):
        return w.compression_wall("aluminum_7075", r, thrust) * w.STIFFENING

    cobalt_stage("engine_cobalt", "Cobalt engine", 1, S4, 0.96, [(0, 0)], 3.35, carries=135000, clear_top=0.8)

    b = Bill(5.6)
    b.structure("skin", "aluminum_7075", S5, S4, 5.6, 170000, 4.5)
    b.add("retro rockets", "solid_propellant", 0.3, 2.0).add("retro cases", "case_steel", 0.035, 2.0)
    p("interstage_meridian3", "Third stage joint", "structure", b, S5, bs.section(5.6, S5, S4, [(0, .03, O), (.03, 1, ribbed)], ends=False),
      fam, separates=True, r_top=S4, top=2 * S4, bottom=2 * S5)

    # --- second stage ---
    r, h, dome, _ = T["m2_fuel"]
    b = Bill(15.2)
    b.tank("hydrogen tank", "aluminum_2014", r, h, dome, tank_pressure("liquid_hydrogen", h, 3, 2.0e5), 0.2, domes=1, carries_kg=172000, g=4.0)
    b.shell("hydrogen insulation", "foam", r, h, 0.032)
    b.structure("forward skirt", "aluminum_7075", r, r, 3.2, 172000, 4.0, 13.6)
    b.add("wiring", "wiring", 0.12).add("electronics", "electronics", 0.6, 13.3)
    b.baffles("aluminum_2014", r, *BAFFLES["m2_fuel"])
    p("meridian2_tank_fuel", "Second stage hydrogen tank", "tank", b, S5, own.name_down(bs.section(15.2, S5, S5, [(0, .8, stripe), (.8, 1, ribbed)], (0.8, 3.9)), S5, 11.8, 1.05),
      fam, tanks=[tank("fuel", "liquid_hydrogen", "m2_fuel")], **clear("m2_fuel", 15.2), **stack(S5))
    r, h, dome, _ = T["m2_ox"]
    b = Bill(1.6)
    b.tank("oxygen tank", "aluminum_2014", r, 0, dome, tank_pressure("liquid_oxygen", 2 * dome, 3, 2.7e5), 1.8)
    b.shell("shared bulkhead core", "fiberglass_panel", r * .8, 2.4, 0.006, 3.4)
    b.shell("slosh baffles", "aluminum_7075", r * .9, 3.0, 1.2e-3, 1.8)
    b.structure("aft skirt", "aluminum_7075", r, r, 1.6, 640000, 4.0)
    p("meridian2_tank_oxidizer", "Second stage oxygen tank", "tank", b, S5, bs.section(1.6, S5, S5, [(0, .06, O), (.06, 1, ribbed)]), fam,
      tanks=[tank("oxidizer", "liquid_oxygen", "m2_ox")], **clear("m2_ox", 1.6), **stack(S5))
    cobalt_stage("engine_cobalt_cluster", "Four Cobalt engines", 4, S5, 1.3, bs.ring_of(4, 2.5), 3.35, carries=640000, clear_top=1.4)

    b = Bill(5.3)
    b.structure("skin", "aluminum_7075", S5, S5, 5.3, 665000, 4.0)
    b.add("ullage rockets", "solid_propellant", 0.35, 2.0).add("ullage cases", "case_steel", 0.05, 2.0)
    p("interstage_meridian2", "Second stage joint", "structure", b, S5, bs.section(5.3, S5, S5, [(0, .04, O), (.04, .5, [sb]), (.5, 1, ribbed)], ends=False),
      fam, separates=True, **stack(S5))

    # --- first stage ---
    r, h, dome, _ = T["m1_ox"]
    b = Bill(14.07)
    b.tank("oxygen tank", "aluminum_2219", r, h, dome, tank_pressure("liquid_oxygen", h + dome, 1.25), 0.0, carries_kg=665000, g=4.0)
    b.shell("slosh baffles", "aluminum_2219", r * .95, h, 2.0e-3)
    b.structure("forward skirt", "aluminum_7075", r, r, 2.87, 665000, 4.0, 12.6)
    b.add("helium bottles", "aluminum_2014", 0.45, 6.0).add("wiring", "wiring", 0.1)
    p("meridian1_tank_oxidizer", "First stage oxygen tank", "tank", b, S5, bs.section(14.07, S5, S5, [(0, .79, stripe), (.79, 1, ribbed)], (0.8, 3.9)),
      fam, tanks=[tank("oxidizer", "liquid_oxygen", "m1_ox")], **clear("m1_ox", 14.07), **stack(S5))
    b = Bill(6.9)
    b.structure("ribbed skin", "aluminum_7075", S5, S5, 6.9, 665000, 4.0)
    b.pipe("oxygen lines to the engines", "aluminum_2219", 0.38, 7 * 5.0, 4.0e-3)
    b.add("wiring", "wiring", 0.06)
    p("meridian1_intertank", "First stage middle", "structure", b, S5, bs.section(6.9, S5, S5, [(0, 1, ribbed)], (0.8, 3.9)),
      fam, **stack(S5))
    r, h, dome, _ = T["m1_fuel"]
    b = Bill(5.3)
    b.tank("kerosene tank", "aluminum_2219", r, h, dome, tank_pressure("kerosene", h + dome, 1.25), 0.0, carries_kg=2.2e6, g=1.25)
    b.shell("slosh baffles", "aluminum_2219", r * .95, h, 2.0e-3)
    b.pipe("tunnels for the oxygen lines", "aluminum_2219", 0.55, 7 * 12, 4.0e-3)
    b.pipe("oxygen lines", "aluminum_2219", 0.38, 7 * 11, 4.0e-3)
    p("meridian1_tank_fuel", "First stage kerosene tank", "tank", b, S5, bs.section(5.3, S5, S5, [(0, 1, stripe)], (0.8, 3.9)),
      fam, tanks=[tank("fuel", "kerosene", "m1_fuel")], **clear("m1_fuel", 5.3), **stack(S5))

    L = 13.2
    b = Bill(L)
    thrust = 7 * 5.42e6
    b.structure("thrust ring and skirt", "aluminum_7075", r, r, 6.0, thrust / G0, 1.0, 9.5)
    b.add("engine beams", "aluminum_7075", 1.4 * thrust * 2 * r / (0.5 * 572e6), 8.2)
    b.disc("base heat shield", "stainless_304", r, 3.0e-3, 6.2)
    b.cone("engine fairings", "aluminum_7075", 1.3, 0.4, 6.0, 6 * 0.5 * 5.0e-3, 5.0)
    b.add("hold-down fittings", "aluminum_7075", 4 * 0.12, 6.4)
    b.pipe("feed lines", "stainless_304", 0.38, 7 * 13, 3.0e-3, 9.0)
    b.add("steering jacks", "carbon_steel", 0.16, 5.0)
    b.add("retro rockets", "solid_propellant", 0.55, 5.0)
    check = add_engine(b, "basalt", 7, 3.6, (volume("m1_ox"), volume("m1_fuel")))
    e = bs.bell_nozzle(0.36, 1.62, 5.6, hoops=7, skirt="nozzle_skirt")
    bs.pump(e, 0.36, 5.6)
    m = Mesh().merge(bs.section(L - 5.9, S5, S5, [(0, .05, O), (.05, .4, K), (.4, 1, ribbed)], ends=False), (0, 5.9, 0))
    bs.end_plate(m, S5, 6.0, "base_shield")
    bs.cluster(e, bs.ring_of(6, 4.15, True), 5.6, m)
    m.merge(bs.fairings(4, 6.2, S5, 1.2, white), (0, 3.3, 0))
    p("engine_basalt_cluster", "Seven Basalt engines", "engine", b, S5, m, fam,
      top=2 * S5, engine="basalt", count=7, engine_check=check, clear_m=[0.0, 4.4],
      nozzles_m=bs.ring_of(6, 4.15, True))
    spec = (4, 4.4, 1.7, 2.5, 2.7, 0.35)
    b = Bill(spec[1])
    b.add("titanium skins", "titanium", 4 * 2 * 2.5 * (4.4 + 1.7) / 2 * 1.8e-3 * 1.5, 1.3)
    p("fins_meridian", "Meridian fins (4)", "fins", b, S5 + 1.0, bs.big_fins(*spec, S5 + 1.0, slate), fam,
      fins={**planform(spec), "body_radius_m": S5 + 1.0}, surface=True, fits=2 * S5)

    # ================= Boreas =================
    fam = "Boreas, core stage and wings"
    L, r = 37.5, ONYX
    b = Bill(L)
    steel = w.pressure_wall("case_steel", r, 6.9e6)
    b.shell("steel case", "case_steel", r, 32.8, steel, 18.5)
    b.dome("case ends", "case_steel", r, 0.7 * r, 2 * steel, 18.5)
    b.add("joints between segments", "case_steel", 2 * 2 * math.pi * r * 0.33 * 0.022, 18.5)
    b.shell("rubber liner", "rubber", r, 32.8, 0.022, 18.5)
    b.structure("aft skirt", "aluminum_2219", 2.55, r, 2.3, 650000, 2.2, 1.6)
    b.structure("forward skirt", "aluminum_2219", r, r, 3.0, 300000, 3.0, 35.6)
    b.cone("nozzle", "carbon_phenolic", 0.69, 1.9, 3.4, 0.11, 1.6)
    b.cone("nozzle shell", "case_steel", 0.69, 1.3, 1.8, 0.03, 2.4)
    b.add("steering units and electronics", "electronics", 2.4, 2.0)
    p("booster_onyx", "Onyx solid booster", "engine", b, r, own.booster(L, r),
      fam, top=2 * r,
      engine="onyx",
      grain={"base_m": 2.5, "length_m": 32.8, "radius_m": 1.5})

    r = BOREAS
    for key, holds, liquid_name, pid, name, L, rows, g in (
            ("boreas_ox", "oxidizer", "liquid_oxygen", "boreas_tank_oxidizer", "Boreas oxygen tank", 8.5, [(0, .02, O), (.02, 1, own.stripes("foam_pale"))], 3.0),
            ("boreas_fuel", "fuel", "liquid_hydrogen", "boreas_tank_fuel", "Boreas hydrogen tank", 24.7, [(0, .008, O), (.008, 1, own.stripes("foam_pale"))], 3.0)):
        r, h, dome, _ = T[key]
        b = Bill(L)
        b.tank("tank", "aluminum_lithium", r, h, dome, tank_pressure(liquid_name, h, g, 2.3e5), BASE[key], carries_kg=100000 if holds == "oxidizer" else 650000, g=1.6)
        b.shell("foam", "foam", r, L, 0.030)
        b.structure("joint rings", "aluminum_lithium", r, r, L - h, 650000, 1.6)
        b.pipe("feed line", "aluminum_2219", 0.43, L, 3.0e-3).add("wiring", "wiring", 0.03)
        if key in BAFFLES:
            b.baffles("aluminum_lithium", r, *BAFFLES[key])
        p(pid, name, "tank", b, r, own.name_down(bs.section(L, r, r, rows, (0.8,)), r, 20.5, 1.8) if holds == "fuel" else bs.section(L, r, r, rows, (0.8,)), fam,
          tanks=[tank(holds, liquid_name, key)], **clear(key, L), **stack(r))
    b = Bill(6.7)
    b.structure("ribbed skin", "aluminum_7075", r, r, 6.7, 650000, 1.6).shell("foam", "foam", r, 6.7, 0.030)
    b.add("cross beam", "aluminum_2219", 0.30, 3.4).add("wiring", "wiring", 0.03).add("electronics", "electronics", 0.3, 3.4)
    p("boreas_intertank", "Boreas middle", "structure", b, r, bs.section(6.7, r, r, [(0, 1, ribbed)], (0.8,), ends=False),
      fam, **stack(r))
    for pid, name, count, spots in (("engine_glacier_cluster", "Five Glacier engines", 5, bs.ring_of(5, 2.75)),):
        L = 6.6
        b = Bill(L)
        b.structure("engine section skirt", "aluminum_2219", r, r, 3.2, count * 1.66e6 / G0, 1.0, 5.0)
        b.add("engine beams", "aluminum_2219", 1.4 * count * 1.66e6 * 2 * r / (0.5 * 455e6), 4.6)
        b.disc("base heat shield", "stainless_304", r, 2.0e-3, 3.6).disc("base insulation", "cork", r, 0.02, 3.5)
        b.pipe("feed lines", "stainless_304", 0.3, count * 8, 2.4e-3, 4.8).add("steering jacks", "carbon_steel", 0.04, 3.0)
        check = add_engine(b, "glacier", count, 2.4, (volume("boreas_ox"), volume("boreas_fuel")))
        e = bs.bell_nozzle(0.132, 1.14, 4.2, hoops=8)
        bs.pump(e, 0.2, 4.2), bs.pump(e, 0.2, 4.2, -1)
        m = Mesh().merge(bs.section(L - 3.4, r, r, [(0, .05, O), (.05, 1, K)], ends=False), (0, 3.4, 0))
        bs.end_plate(m, r, 3.5, "base_shield")
        bs.cluster(e, spots, 4.2, m)
        p(pid, name, "engine", b, r, m, fam, top=2 * r, engine="glacier", count=count,
          engine_check=check, nozzles_m=spots, clear_m=[0.0, 1.0])
    spec = (2, 12.4, 2.8, 7.2, 8.4, 1.3)
    area = 2 * 7.2 * (12.4 + 2.8) / 2
    b = Bill(spec[1])
    b.add("skins and ribs", "aluminum_2219", 2 * area * 3.0e-3 * 1.5, 5.0).add("spars", "aluminum_2219", area * 0.0045, 5.0)
    b.add("silica tiles", "foam", area * 2 * 0.05, 5.0).add("elevons and jacks", "aluminum_2219", 0.25, 1.0)
    p("wing_boreas", "Boreas delta wing", "wings", b, r, bs.wing(*spec[1:], r), fam,
      fins={**planform(spec), "planar": True}, surface=True)

    # ================= Upper stages and spacecraft =================
    fam = "Tandem and upper stages"
    r = TANDEM
    L = 5.78
    b = capsule(L, 1.2, 0.4, 5.8, 2, "ablator", 0.030)
    b.items[1]["volume_m3"] *= 0.6
    b.structure("adapter section", "magnesium", r, 1.2, 2.3, 3300, 7.5, 1.1)
    b.add("adapter equipment", "electronics", 0.75, 1.0)
    b.add("braking rockets", "solid_propellant", 4 * 4 / 3 * math.pi * 0.15 ** 3, 1.95).add("braking rocket cases", "titanium", 4 * 4 * math.pi * 0.15 ** 2 * 2.0e-3, 1.95)
    b.bottles("thruster tanks", "titanium", 4, 0.268, 2.0e6, 0.75).bottles("helium bottle", "titanium", 1, 0.206, BOTTLE_PA, 0.75)
    canopy(b, 1, 26.5, 4.8)
    p("capsule_tandem", "Tandem capsule", "capsule", b, r, own.capsule_two(), fam, bottom=2 * r, r_top=0.4, crew=2, crew_limit_g=8.0,
      outline=own.outline(own.TWO),
      recovery=[chute("drogue", 1, 2.5, 0.7, 15200.0), chute("main", 1, 26.5, 0.75, 3230.0)])
    for key, holds, liquid_name, pid, name, L, dom in (
            ("tandem_fuel", "fuel", "liquid_hydrogen", "tandem_tank_fuel", "Tandem hydrogen tank", 5.6, 1),
            ("tandem_ox", "oxidizer", "liquid_oxygen", "tandem_tank_oxidizer", "Tandem oxygen tank", 1.7, 2)):
        rr, h, dome, _ = T[key]
        b = Bill(L)
        b.tank("steel balloon tank", "stainless_304", rr, h, dome, tank_pressure(liquid_name, h + dome, 5, 2.0e5), BASE[key], domes=dom)
        b.shell("insulation panels", "fiberglass_panel", rr, L, 1.0e-3)
        b.structure("joint rings", "aluminum_7075", rr, rr, 0.5, 12000, 5)
        b.add("electronics", "electronics", 0.12 if holds == "fuel" else 0.02).baffles("stainless_304", rr, *BAFFLES[key])
        p(pid, name, "tank", b, r, bs.section(L, r, r, [(0, .08, O), (.08, 1, ribbed)] if holds == "oxidizer" else [(0, .9, stripe), (.9, 1, K)], (0.8,)),
      fam, tanks=[tank(holds, liquid_name, key)], **clear(key, L), **stack(r))
    b = Bill(0.7)
    b.cone("thrust cone", "aluminum_7075", r * .95, .3, 0.7, 2.0e-3).structure("skirt", "aluminum_7075", r, r, 0.7, 20000, 5)
    b.bottles("helium and steering fuel bottles", "titanium", 3, 0.21, BOTTLE_PA, 0.42)
    check = add_engine(b, "quartz", 1, -0.3, (volume("tandem_ox"), volume("tandem_fuel")))
    m = bs.section(0.7, r, r, [(0, 1, ribbed)], ends=False)
    bs.lathe(m, bare, [(.3, 0), (r * .97, .6)], 48), bs.end_plate(m, .3, 0)
    e = bs.bell_nozzle(0.075, 1.0, 3.1, hoops=3, skirt="nozzle_carbon")
    bs.pump(e, 0.12, 2.2)
    m.merge(e)
    p("engine_quartz", "Quartz engine", "engine", b, r, m, fam, top=2 * r, engine="quartz",
      overhang_m=3.1, engine_check=check)

    b = Bill(1.6)
    for name, x in (("oxidizer", 0.45), ("fuel", 1.05)):
        b.tank(f"{name} tanks", "titanium", 0.42, 0.507, 0.38, 1.7e6, 0.55, domes=8)
    b.structure("shell", "aluminum_7075", r, r, 1.6, 12000, 5).add("helium bottles", "titanium", 0.012)
    store = 4 * tank_volume(0.42, 0.507, 0.38) / 2
    p("tank_storable", "Storable propellant tanks", "tank", b, r, bs.section(1.6, r, r, [(0, .1, O), (.1, .9, ["gold_foil"] * 5 + W), (.9, 1, K)]),
      fam, **stack(r),
      tanks=[{"holds": "oxidizer", "material": "nitrogen_tetroxide", "volume_m3": round(store * FILL, 4), "base_m": 0.2, "length_m": 1.2, "radius_m": 1.2},
             {"holds": "fuel", "material": "hydrazine_fuel", "volume_m3": round(store * FILL, 4), "base_m": 0.2, "length_m": 1.2, "radius_m": 1.2}])
    for eid, pid, name, throat, exit_r, length in (("topaz", "engine_topaz", "Topaz lander engine", .108, .78, 2.2),
                                                   ("jasper", "engine_jasper", "Jasper landing engine", .050, .176, 0.95),
                                                   ("opal", "engine_opal", "Opal orbital engine", .078, .55, 1.85)):
        b = Bill(0.5)
        b.structure("mount", "aluminum_7075", r, r, 0.5, 12000, 5).cone("thrust cone", "aluminum_7075", r * .9, .25, .5, 1.5e-3)
        check = add_engine(b, eid, 1, -0.2, (1, 1))
        m = bs.section(0.5, r, r, [(0, .2, O), (.2, 1, K)], ends=False)
        bs.lathe(m, bare, [(.25, 0), (r * .97, .45)], 48), bs.end_plate(m, .25, 0)
        m.merge(bs.bell_nozzle(throat, exit_r, length, hoops=2, skirt="nozzle_skirt"))
        p(pid, name, "engine", b, r, m, fam, top=2 * r, engine=eid, overhang_m=length, engine_check=check)

    r, L = GARNET, 6.7
    ox, fuel = 3.2, 2.2  # m3
    b = Bill(L)
    b.tank("oxidizer tank", "aluminum_6061_t6", r, ox / (math.pi * r * r) - .4, .3, 4.0e5, 1.5)
    b.tank("fuel tank", "aluminum_6061_t6", r, fuel / (math.pi * r * r) - .4, .3, 4.0e5, 3.5)
    b.structure("skirts", "magnesium", r, r, 3.2, 4000, 7).add("electronics and batteries", "electronics", 0.32, 5.8)
    b.add("helium bottle", "titanium", 0.006, 1.0)
    check = add_engine(b, "garnet", 1, 0.8, (ox, fuel))
    p("stage_garnet", "Garnet stage", "engine", b, r, own.garnet_stage(L, r), fam, top=2 * r,
      engine="garnet", engine_check=check,
      tanks=[{"holds": "oxidizer", "material": "nitric_acid", "volume_m3": round(ox * FILL, 4), "base_m": 1.5, "length_m": ox / (math.pi * r * r), "radius_m": r},
             {"holds": "fuel", "material": "udmh", "volume_m3": round(fuel * FILL, 4), "base_m": 3.3, "length_m": fuel / (math.pi * r * r), "radius_m": r}])

    b = Bill(0.6)
    b.structure("frame", "aluminum_7075", r, r, 0.6, 2000, 5).add("thruster", "titanium", 8.2 / w.TITANIUM, 0.1)
    b.add("power unit", "electronics", 0.045, .4).dome("xenon tank", "titanium", .3, .299, 2 * 1.5e-3, .3)
    b.shell("solar cells", "glass", r, 0.6, 0.6e-3)
    m = bs.section(0.6, r, r, [(0, .15, ["gold_foil"]), (.15, .85, ["solar_cells"]), (.85, 1, ["gold_foil"])])
    bs.lathe(m, "engine_metal", [(.18, -.12), (.2, 0)], 32), bs.lathe(m, "ion_grid", [(0, -.115), (.18, -.115)][::-1], 32)
    p("engine_halo", "Halo ion engine", "engine", b, r, m, fam, top=2 * r, engine="halo", overhang_m=0.12)

    spec = (2, 3.0, 0.75, 2.3, 1.5, 0.18)
    area = 2 * 2.3 * (3.0 + .75) / 2
    b = Bill(spec[1])
    b.add("skins", "nickel_alloy", 2 * area * 1.3e-3, 1.2).add("titanium spars", "titanium", area * 0.0045, 1.2)
    p("wing_dart", "Dart wing", "wings", b, r, bs.wing(*spec[1:], r, slate, white), fam,
      fins={**planform(spec), "planar": True}, surface=True)

    p_rcs = Bill(1.2)
    p_rcs.structure("ring", "aluminum_7075", A, A, 1.2, 12000, 5).add("thrusters", "niobium", 16 * 3.4 / w.NIOBIUM)
    p_rcs.add("tanks and valves", "titanium", 0.014)
    p("rcs_meridian", "Steering thruster ring", "rcs", p_rcs, A, bs.quads_of_thrusters(A, 1.2).merge(bs.section(1.2, A, A, [(0, .1, O), (.1, 1, W)])),
      "Meridian, moon rocket", **stack(A),
      thrusters={"count": 16, "thrust_N": 490, "kind": "490 N steering thruster", "provenance": OWN})

    # ================= adapters =================
    fam = "Adapters"
    names = {GARNET: "1.6", LANTERN: "2.0", TANDEM: "3.2", ONYX: "3.9", CREW: "4.2", UPPER: "7.0", BOREAS: "8.8", MERIDIAN: "10.8"}
    for top_r, r, L, load in ((GARNET, LANTERN, 2.6, 8000), (LANTERN, TANDEM, 2.2, 15000), (GARNET, TANDEM, 2.6, 9000), (TANDEM, ONYX, 4.4, 40000),
                              (TANDEM, TANDEM, 1.2, 15000), (TANDEM, CREW, 4.4, 30000), (CREW, ONYX, 4.0, 60000), (TANDEM, UPPER, 5.0, 40000), (UPPER, BOREAS, 5.0, 160000),
                              (UPPER, ONYX, 5.0, 160000)):
        b = Bill(L)
        b.structure("skin", "aluminum_7075", r, top_r, L, load, 4.5)
        pid = f"adapter_{round(200 * top_r)}_{round(200 * r)}"
        p(pid, f"Adapter {names[top_r]} to {names[r]} m", "structure", b, r,
          bs.section(L, r, top_r, [(0, .03, O), (.03, 1, ribbed)], ends=False), fam,
          separates=True, r_top=top_r, top=2 * top_r, bottom=2 * r)


def planform(spec):
    return dict(zip(("count", "root_chord_m", "tip_chord_m", "span_m", "sweep_length_m", "thickness_m"), spec))

