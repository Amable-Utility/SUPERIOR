"""Full-size parts from real, historic rockets, plus their engine presets.

Sizes and engine performance are published figures. Weights are worked out in weights.py from those
sizes. `published` on each part or group is the real weight, kept only as a check.
"""
import math

import bigshapes as bs
import weights as w
from meshlib import Mesh, cylinder
from weights import G0, Bill, tank_pressure, tank_volume

NASA_KEY = "NASA key figures and Apollo by the Numbers (SP-4029), read through search summaries"
WIKI = "engine data sheet or encyclopedia figures, read through search summaries"
RECALL = "commonly quoted figure, not checked against a source this time"
FILL = 0.97  # tanks are loaded with about 3% of gas space

# Body radii, m. Parts with the same radius fit together; adapters join the others.
AGENA, REDSTONE, CENTAUR, BOOSTER, APOLLO, SIVB, SHUTTLE, SATURN = 0.762, 0.89, 1.525, 1.855, 1.955, 3.30, 4.205, 5.03


def liquid(eid, name, prop, vac_n, isp_vac, sea_n, exit_r, gimbal, throttle=(1.0, 1.0), restarts=0, source=WIKI):
    """Performance only. The gap between vacuum and sea-level thrust is air pressing on the nozzle exit."""
    flow = vac_n / (isp_vac * G0)
    area = (vac_n - sea_n) / 101325.0 if sea_n else math.pi * exit_r ** 2
    return {"id": eid, "type": "liquid", "display": name, "propellant": prop,
            "provenance": f"published thrust and specific impulse: {source}",
            "thrust_vacuum_N": vac_n, "isp_vacuum_s": isp_vac, "mass_flow_kg_s": round(flow, 5),
            "exhaust_velocity_m_s": round(isp_vac * G0, 4), "exit_pressure_pa": 0.0,
            "exit_area_m2": round(area, 5), "efficiency": 1.0,
            "thrust_model": "F = efficiency * (mdot * ve + pe * Ae) - pa * Ae",
            "residual_fraction": 0.005, "gimbal_deg": gimbal, "throttle": list(throttle), "restarts": restarts}


# Shape of the Shuttle booster's thrust: dips while the air is thickest, then tails off. The start, the
# peak and the burn time are published; the points between are estimated.
SRB_CURVE = [(0.0, 0.0), (0.3, 12.2e6), (5, 13.2e6), (12, 14.2e6), (20, 14.7e6), (30, 13.4e6), (40, 11.8e6), (50, 10.6e6),
             (60, 10.9e6), (75, 11.9e6), (85, 11.3e6), (100, 9.6e6), (110, 8.4e6), (114, 5.5e6), (118, 2.0e6), (122.4, 0.0)]


def engines():
    srb = {"id": "srb", "type": "solid", "display": "Shuttle solid rocket booster", "propellant": "composite_solid",
           "provenance": f"published lift-off and peak thrust, burn time and propellant mass: {NASA_KEY}; "
                         "curve between them estimated",
           "thrust_curve_s_N": [list(p) for p in SRB_CURVE], "burn_time_s": 122.4,
           "propellant_mass_kg": 499000.0, "mass_model": "propellant remaining falls in proportion to impulse delivered",
           "ambient_correction": "none: the published thrust is at sea level",
           "gimbal_deg": 5.0, "throttle": [1.0, 1.0], "restarts": 0}
    return [
        liquid("f1", "Rocketdyne F-1", "lox_kerosene", 7.83e6, 304, 7.83e6 * 263 / 304, 1.82, 5.15),
        liquid("j2", "Rocketdyne J-2", "lox_hydrogen", 1033.1e3, 421, None, 1.03, 7.0, restarts=1),
        liquid("rs25", "RS-25", "lox_hydrogen", 2279e3, 452.3, 1860e3, 1.2, 10.5, (0.67, 1.0)),
        liquid("rl10", "RL10B-2", "lox_hydrogen", 110.1e3, 465.5, None, 1.073, 4.0, restarts=2),
        liquid("a7", "Rocketdyne A-7", "lox_alcohol", 350e3 * 265 / 235, 215 * 265 / 235, 350e3, 0.56, 5.0,
               source=f"{WIKI}. Steers with vanes in the exhaust, modelled as an engine that swivels (angle estimated)"),
        liquid("bell_8247", "Bell 8247 (Agena)", "storable", 71.7e3, 293, None, 0.40, 2.5, restarts=2),
        liquid("sps", "AJ10-137 service engine", "storable", 91.19e3, 314.5, None, 1.2, 8.5, restarts=50),
        liquid("oms", "AJ10-190 orbital engine", "storable", 26.7e3, 316, None, 0.56, 6.0, restarts=100),
        liquid("lmde", "Lunar module descent engine", "storable", 47e3, 311, None, 0.75, 6.0, (0.1, 1.0), 10),
        srb,
        {"id": "nstar", "type": "electric", "display": "NSTAR ion engine", "propellant": "xenon",
         "provenance": f"published: {WIKI}", "thrust_vacuum_N": 0.092, "isp_s": 3100, "input_power_w": 2300,
         "mass_flow_kg_s": round(0.092 / 3100 / G0, 10), "propellant_mass_kg": 80.0,
         "thrust_model": "constant thrust; needs power and ambient pressure below 0.01 Pa",
         "gimbal_deg": 5.0, "throttle": [0.2, 1.0], "restarts": 5000}]


# What the shape rules need to know about each engine: chamber pressure, throat radius, exit radius,
# nozzle length, metals, published weight.
SHAPES = {
    "f1": (6.8e6, 0.445, 1.82, 4.3, {}, 8391, WIKI),
    "j2": (5.4e6, 0.187, 1.03, 2.4, {"hot": "stainless_304", "bell": "stainless_304"}, 1438, WIKI),
    "rs25": (20.6e6, 0.13, 1.2, 3.07, {}, 3177, WIKI),
    "rl10": (4.4e6, 0.07, 1.073, 3.2, {"hot": "stainless_304", "bell": "stainless_304"}, 301, WIKI),
    "a7": (2.2e6, 0.20, 0.56, 1.1, {"hot": "carbon_steel", "bell": "carbon_steel"}, 658, WIKI),
    "bell_8247": (3.5e6, 0.06, 0.40, 1.2, {"hot": "aluminum_6061_t6", "bell": "titanium"}, 127, "USAF museum, Bell 8048"),
    "sps": (0.7e6, 0.155, 1.2, 2.8, {"hot": "titanium", "bell": "niobium", "pump": False}, 295, NASA_KEY),
    "oms": (0.86e6, 0.075, 0.56, 1.3, {"hot": "stainless_304", "bell": "niobium", "pump": False}, 118, WIKI),
    "lmde": (0.71e6, 0.105, 0.75, 1.9, {"hot": "titanium", "bell": "niobium", "pump": False}, 179, WIKI),
}
LIQUIDS = {"lox_kerosene": ("liquid_oxygen", "kerosene"), "lox_hydrogen": ("liquid_oxygen", "liquid_hydrogen"),
           "lox_alcohol": ("liquid_oxygen", "alcohol"), "storable": ("nitrogen_tetroxide", "hydrazine_fuel")}

# ---- tank shapes: (radius, cylinder height, dome height, end domes) ----
# End domes 0: the lower dome is shared with the tank below and bulges up into this one, so what it takes
# away the upper dome gives back. Sizes agree with the published tank volumes (docs/ROCKET_INTERIOR.txt).
T = {
    "sic_ox": (SATURN, 12.6, 3.2, 2), "sic_fuel": (SATURN, 6.2, 3.2, 2),
    "sii_fuel": (SATURN, 13.2, 3.3, 0), "sii_ox": (SATURN, 0.0, 3.2, 2),
    "sivb_fuel": (SIVB, 8.3, 1.75, 0), "sivb_ox": (SIVB, 0.0, 1.75, 2),
    "et_fuel": (SHUTTLE, 23.3, 2.97, 2), "et_ox": (SHUTTLE, 6.1, 2.97, 2),
    "centaur_fuel": (CENTAUR, 5.4, 1.08, 0), "centaur_ox": (CENTAUR, 0.6, 1.08, 2),
    "redstone_fuel": (REDSTONE, 4.75, 0.45, 2), "redstone_ox": (REDSTONE, 4.55, 0.45, 2),
}
# Height of the bottom of each tank's straight wall above the lower face of its part.
BASE = {"sic_ox": 0.0, "sic_fuel": 0.0, "sii_fuel": 0.2, "sii_ox": 1.8, "sivb_fuel": 0.2, "sivb_ox": 1.8,
        "et_fuel": 3.1, "et_ox": 0.0, "centaur_fuel": 0.2, "centaur_ox": 1.3, "redstone_fuel": 0.48, "redstone_ox": 0.08}


def clear(key, length):
    """Free height inside the part below and above its tank, on the centre line. Negative: it sticks out."""
    _, h, dome, domes = T[key]
    base = BASE[key]
    return {"clear_m": [round(base - dome if domes else base + dome, 3), round(length - base - h - dome, 3)]}


# Slosh baffles: heights in the part, ring width, sheet thickness. Drawn by interiors.py, weighed here.
BAFFLES = {"sii_fuel": ((2.2, 4.1, 6.0, 7.9, 9.8, 11.7), 0.22, 1.6e-3), "sivb_fuel": ((5.2,), 0.35, 1.6e-3),
           "sivb_ox": ((0.8, 1.3, 1.75), 0.35, 1.6e-3), "et_ox": ((0.8, 1.7, 2.6, 3.5), 0.55, 1.6e-3),
           "centaur_fuel": ((3.4,), 0.12, 0.8e-3), "centaur_ox": ((0.9, 1.3), 0.15, 0.8e-3)}
BOTTLE_PA = 21e6  # helium and air bottles, about 3,000 psi
# Service module: one sump and one storage tank for each liquid, with round ends (radius, overall height).
SPS_TANKS = ((0.648, 3.907), (0.5715, 3.924))


def volume(key):
    return tank_volume(*T[key])


def add_engine(b, eid, count, at, tanks):
    """tanks: volumes of the oxidizer and fuel tanks this engine is meant for. They set the pump sizes."""
    e = next(e for e in engines() if e["id"] == eid)
    pc, throat, exit_r, nozzle, how, published, source = SHAPES[eid]
    names = LIQUIDS[e["propellant"]]
    load = [w.DENSITY[n] * v for n, v in zip(names, tanks)]
    flows = [(n, e["mass_flow_kg_s"] * m / sum(load)) for n, m in zip(names, load)]
    one = Bill(b.length)
    w.liquid_engine(one, at, e["thrust_vacuum_N"], pc, throat, exit_r, nozzle, flows, **how)
    found = one.fittings(published, at=at)
    for i in one.items:
        b.add("engine " + i["what"], i["material"], i["volume_m3"] * count, i["at_m"])
    return {"mass_kg": published, "shapes_alone_kg": round(found, 1), "source": source}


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
    white, black, bare = "tank_white", "tank_black", "bare_metal"
    sw, sb = "stringer_white", "stringer_black"
    W, K = [white], [black]
    quad = [black, white]

    def p(pid, name, cat, bill, r, mesh, prov, family, top=None, bottom=None, r_top=None, **kw):
        if "overhang_m" in kw:  # a nozzle or retro pack needs room in the part below
            kw["clear_m"] = [-kw["overhang_m"], kw.pop("clear_top", 0.0)]
        part(pid, name, cat, bill, r, mesh, prov, top=top, bottom=bottom, family=family, r_top=r_top, **kw)

    def stack(r_top, r_bottom=None):
        r_bottom = r_top if r_bottom is None else r_bottom
        return {"top": 2 * r_top, "bottom": 2 * r_bottom}

    chute = lambda i, n, d, cd, h: {"id": i, "count": n, "diameter_m": d, "cd": cd,
                                    "deploy": {"event": "descent_below_agl", "altitude_m": h}}

    # ================= Mercury-Redstone =================
    fam, R = "Mercury-Redstone", REDSTONE
    b = Bill(5.18)
    b.shell("rocket case", "case_steel", 0.19, 1.8, 3.2e-3, 4.1)
    b.add("escape propellant", "solid_propellant", math.pi * 0.185 ** 2 * 1.7 * 0.62, 4.1)
    b.pipe("truss", "carbon_steel", 0.06, 3 * 3.1 + 3 * 4 * 1.0, 3.0e-3, 1.6)
    b.cone("nozzles", "carbon_steel", 0.04, 0.09, 0.35, 3 * 0.012, 3.1)
    b.add("nose weight", "carbon_steel", 0.0035, 4.95)
    p("escape_mercury", "Mercury escape tower", "escape", b, 0.19,
      bs.escape_tower(5.18, 0.33, 0.19, 1.95, red=True), f"length from the 25.41 m vehicle: {WIKI}; tower diameter estimated",
      fam, bottom=0.66, r_top=0.02, outline=[[0.0, 0.02], [0.6, 0.19], [5.18, 0.19]])

    b = capsule(2.49, 0.945, 0.35, 3.3, 1, "beryllium", 0.0254)
    canopy(b, 2, 19.2, 2.0)
    b.add("retro rockets", "solid_propellant", 3 * 0.0115, -0.25).add("retro cases", "carbon_steel", 3 * 0.0032, -0.25)
    p("capsule_mercury", "Mercury capsule", "capsule", b, 0.945, None,
      f"diameter 1.89 m and parachute 63 ft published: {WIKI}; shape measured from NASA's 3D model",
      fam, top=0.66, bottom=2 * R, model="nasa/capsule_mercury.glb", model_base_m=-0.45, overhang_m=0.45,
      outline=[[0.0, 0.25], [0.5, 0.41], [1.0, 0.41], [2.49, 0.945]], crew=1, crew_limit_g=11.0,
      published={"mass_kg": 1935, "note": "with its escape tower", "source": WIKI},
      recovery=[{**chute("drogue", 1, 1.83, 0.7, 6400.0)}, {**chute("main", 1, 19.2, 0.75, 3048.0)}])

    b = Bill(3.24)
    b.structure("skin", "aluminum_5052", R, R, 3.24, 2400, 8.0)
    b.add("guidance boxes and batteries", "electronics", 0.42, 1.9).add("wiring", "wiring", 0.022, 1.6)
    b.add("ballast", "carbon_steel", 0.040, 2.7).disc("shelves", "aluminum_6061_t6", R * 0.98, 3 * 2.0e-3, 1.7)
    p("redstone_instruments", "Redstone instrument section", "avionics", b, R,
      bs.section(3.24, R, R, [(0, .16, W), (.16, .56, quad * 2), (.56, 1, W)], (0.6, 0.6 + math.pi)),
      f"diameter published: {WIKI}; length estimated from the 25.41 m vehicle", fam, separates=True, **stack(R))

    for key, holds, mat, pid, name, length, rows in (
            ("redstone_fuel", "fuel", "alcohol", "redstone_tank_fuel", "Redstone alcohol tank", 5.3,
             [(0, .5, W), (.5, .56, K), (.56, 1, W)]),
            ("redstone_ox", "oxidizer", "liquid_oxygen", "redstone_tank_oxidizer", "Redstone oxygen tank", 5.1,
             [(0, .04, K), (.04, 1, W)])):
        r, h, dome, n = T[key]
        b = Bill(length)
        b.tank("tank", "aluminum_5052", r, h, dome, tank_pressure(mat, h, 2.0), BASE[key], carries_kg=16000, g=3.0)
        b.structure("skirts", "aluminum_5052", R, R, length - h, 16000, 3.0)
        b.shell("slosh baffles", "aluminum_5052", R, h, 0.4e-3)
        b.pipe("feed line", "aluminum_6061_t6", 0.25, length, 2.0e-3)
        p(pid, name, "tank", b, R, bs.section(length, R, R, rows, (0.6, 0.6 + math.pi)),
          f"diameter published: {WIKI}; length shared out from the 25.41 m vehicle, estimated", fam,
          tanks=[tank(holds, mat, key)], **clear(key, length), **stack(R))

    L = 3.65
    b = Bill(L)
    b.structure("tail skirt", "aluminum_5052", R, R, 2.9, 30000, 2.0, 2.2)
    b.add("thrust frame", "carbon_steel", 1.4 * 395e3 * 3 * R / (0.5 * 1.2e9), 2.6)
    b.add("peroxide tanks", "aluminum_5052", (4 * math.pi * 0.41 ** 2 + 4 * math.pi * 0.227 ** 2) * 4.0e-3, 2.36)
    b.add("pressure bottles", "titanium", 0.012, 2.8).add("exhaust vanes", "graphite", 4 * 0.004, 0.1)
    check = add_engine(b, "a7", 1, 1.6, (volume("redstone_ox"), volume("redstone_fuel")))
    m = bs.section(L - .55, R, R, [(0, .5, quad * 2), (.5, 1, W)], ends=False)
    m = Mesh().merge(m, (0, .55, 0))
    nozzle = bs.bell_nozzle(0.2, 0.56, 1.9, hoops=3)
    m.merge(nozzle, (0, 1.9, 0))
    bs.end_plate(m, R, 0.9)
    m.merge(cylinder(Mesh(), "primer_green", R * 0.98, L - 0.05, L - 0.03, 48))
    p("engine_a7", "Rocketdyne A-7 and tail", "engine", b, R, m, f"engine published: {WIKI}; tail length estimated",
      fam, top=2 * R, engine="a7", engine_check=check, clear_m=[0.0, 0.9])

    spec = (4, 1.9, 0.75, 1.02, 1.15, 0.12)
    b = Bill(spec[1])
    b.add("skins", "aluminum_5052", 4 * 2 * 1.02 * (1.9 + .75) / 2 * 1.6e-3 * 1.4, 0.7)
    b.add("rudders and motors", "aluminum_6061_t6", 4 * 0.004, 0.2)
    p("fins_redstone", "Redstone fins (4)", "fins", b, R, bs.big_fins(*spec, R, white), "estimated from photographs",
      fam, fins=planform(spec), surface=True)

    # ================= Saturn V and Apollo =================
    fam = "Saturn V and Apollo"
    A, S4, S5 = APOLLO, SIVB, SATURN
    b = Bill(8.8)
    b.shell("rocket case", "case_steel", 0.33, 5.1, 4.8e-3, 6.0)
    b.add("escape propellant", "solid_propellant", math.pi * 0.325 ** 2 * 4.0 * 0.66, 6.0)
    b.pipe("truss", "titanium", 0.09, 4 * 2.2 + 4 * 4 * 0.8, 5.0e-3, 3.0)
    b.cone("nozzles", "carbon_steel", 0.08, 0.22, 0.7, 4 * 0.014, 3.4)
    b.cone("cover over the capsule", "fiberglass_panel", A, 0.35, 2.6, 4.0e-3, -1.9)
    b.cone("cork on the cover", "cork", A, 0.35, 2.6, 12.0e-3, -1.9)
    b.add("nose weight", "carbon_steel", 0.035, 8.4)
    p("escape_apollo", "Apollo escape tower", "escape", b, 0.33,
      bs.escape_tower(8.8, 0.42, 0.33, 5.1, cover=(A, 2.78)), f"overall height 110.6 m published: {NASA_KEY}; rest {RECALL}",
      fam, bottom=0.8, r_top=0.02, outline=[[0.0, 0.02], [0.9, 0.33], [5.1, 0.33], [8.8, 0.42]],
      published={"mass_kg": 4042, "source": RECALL})

    b = capsule(3.0, A, 0.4, 14.0, 3, "ablator", 0.040, "aluminum_2014")
    b.cone("ablator on the sides", "ablator", A, 0.4, 3.0, 0.018, 1.2)
    canopy(b, 3, 25.45, 2.3)
    b.add("landing water ballast and wiring", "wiring", 0.05, 0.6)
    p("capsule_apollo", "Apollo command module", "capsule", b, A, bs.command_module(),
      f"diameter 3.91 m published: {WIKI}; three 83.5 ft parachutes {RECALL}", fam, top=0.8, bottom=2 * A,
      crew=3, crew_limit_g=6.0,
      outline=[[0.0, 0.42], [0.55, 0.42], [0.8, 0.69], [2.735, 1.925], [3.0, A]], published={"mass_kg": 5560, "source": RECALL},
      recovery=[chute("drogues", 2, 5.03, 0.7, 7300.0), chute("mains", 3, 25.45, 0.75, 3048.0)])

    L = 4.6
    v_ox = v_fuel = sum(math.pi * r * r * (tall - 2 * r / 3) for r, tall in SPS_TANKS)
    b = Bill(L)
    b.structure("outer panels", "aluminum_7075", A, A, L, 9700, 6.0)
    b.add("honeycomb filling and inner walls", "aluminum_5052", 6 * A * L * 1.6e-3, 2.3)
    for name in ("oxidizer", "fuel"):
        for (r, tall), which in zip(SPS_TANKS, ("sump", "storage")):
            b.tank(f"{name} {which} tank", "titanium", r, tall - 2 * r, r * 0.999, 1.3e6, 0.1 + r)
    b.add("helium bottles", "titanium", 0.18, 2.0)
    b.add("end bulkheads", "aluminum_7075", 2 * math.pi * (A ** 2 - 0.56 ** 2) * 2.0e-3, 2.1)
    b.add("fuel cells, tanks and radios", "electronics", 2.1, 2.6)
    b.add("wiring", "wiring", 0.08, 2.3)
    check = add_engine(b, "sps", 1, 0.2, (v_ox, v_fuel))
    p("service_module", "Apollo service module", "engine", b, A, None,
      f"diameter, engine published: {NASA_KEY}; tank sizes published: Apollo Operations Handbook, read through search summaries", fam, top=2 * A, engine="sps", overhang_m=2.32,
      engine_check=check, model="nasa/apollo_service_module.glb", model_base_m=-2.32, published={"mass_kg": 6110, "source": RECALL},
      tanks=[{"holds": "oxidizer", "material": "nitrogen_tetroxide", "volume_m3": round(v_ox * FILL, 4), "base_m": 0.2, "length_m": 3.7, "radius_m": 1.4},
             {"holds": "fuel", "material": "hydrazine_fuel", "volume_m3": round(v_fuel * FILL, 4), "base_m": 0.2, "length_m": 3.7, "radius_m": 1.4}],
      thrusters={"count": 16, "thrust_N": 490, "kind": "R-4D", "provenance": RECALL})

    def lander(b):
        """Lunar module: thin shells, four descent and four ascent tanks, both engines, legs."""
        b.add("lander skins and beams", "aluminum_7075", 95 * 2.4e-3 + 0.12, 3.2)
        b.add("lander foil blankets", "kevlar_cord", 95 * 1.2e-3, 3.2)
        b.add("lander tanks", "titanium", 4 * w.dome_area(0.65, 0.649) * 2 * 1.8e-3 + 4 * w.dome_area(0.62, 0.619) * 2e-3, 2.6)
        b.pipe("lander legs", "aluminum_7075", 0.14, 4 * 9.0, 4.0e-3, 2.0)
        b.add("lander equipment and cargo", "electronics", 1.6, 4.0)
        b.add("lander wiring", "wiring", 0.05, 4.0)
        add_engine(b, "lmde", 1, 2.2, (1, 1))
        b.add("lander oxidizer aboard", "nitrogen_tetroxide", (2 * 1.906 + 1.02) * FILL, 2.7)
        b.add("lander fuel aboard", "hydrazine_fuel", (2 * 1.906 + 1.02) * FILL, 2.7)
        return b

    for pid, name, lm in (("adapter_apollo_lander", "Adapter with lunar module", True), ("adapter_apollo", "Apollo adapter, empty", False)):
        L = 8.53
        b = Bill(L)
        b.structure("panels", "aluminum_7075", S4, A, L, 30000, 4.5)
        b.cone("cork", "cork", S4, A, L, 0.8e-3)
        if lm:
            b.pipe("arms that hold the lander", "aluminum_7075", 0.10, 8 * 1.1, 4.0e-3, 2.3)
        if lm:
            lander(b)
        p(pid, name, "structure", b, S4, bs.section(L, S4, A, [(0, .03, K), (.03, 1, W)], ends=False),
          f"length and diameters: {RECALL}", fam, separates=True, r_top=A, bottom=2 * S4, top=2 * A,
          **({"extra_models": ["nasa/lunar_module_folded.glb"], "published": {"mass_kg": 1840 + 15100, "source": RECALL}} if lm else {}))

    b = Bill(0.91)
    b.structure("ring", "aluminum_7075", S4, S4, 0.91, 48000, 4.5)
    b.add("computer, gyros and cooling plates", "electronics", 1.6, .45).add("wiring", "wiring", 0.06, .45)
    p("saturn_instrument_unit", "Saturn instrument unit", "avionics", b, S4,
      bs.section(0.91, S4, S4, [(0, 1, [sw])], ends=False), f"{RECALL}", fam, published={"mass_kg": 1950, "source": RECALL}, **stack(S4))

    # --- S-IVB ---
    r, h, dome, _ = T["sivb_fuel"]
    b = Bill(9.5)
    b.tank("hydrogen tank", "aluminum_2014", r, h, dome, tank_pressure("liquid_hydrogen", h, 4, 2.2e5), 0.2, domes=1, carries_kg=48000, g=4.5)
    b.shell("hydrogen insulation", "foam", r * .99, h, 0.025)
    b.structure("forward skirt", "aluminum_7075", r, r, 2.0, 48000, 4.5, 8.5)
    b.add("helium bottles", "titanium", 0.10, 2.0).add("wiring", "wiring", 0.05)
    b.baffles("aluminum_2014", r, *BAFFLES["sivb_fuel"])
    p("sivb_tank_fuel", "S-IVB hydrogen tank", "tank", b, S4,
      bs.section(9.5, S4, S4, [(0, .80, W), (.80, .96, [sb]), (.96, 1, [sw])], (0.3, 2.4)), f"diameter 6.6 m, stage 17.8 m: {RECALL}",
      fam, tanks=[tank("fuel", "liquid_hydrogen", "sivb_fuel")], **clear("sivb_fuel", 9.5), **stack(S4))
    r, h, dome, _ = T["sivb_ox"]
    b = Bill(1.6)
    b.tank("oxygen tank", "aluminum_2014", r, 0, dome, tank_pressure("liquid_oxygen", 2 * dome, 4, 2.7e5), 1.8)
    b.shell("shared bulkhead core", "fiberglass_panel", r * .8, 1.5, 0.004, 2.7)
    b.structure("aft skirt", "aluminum_7075", r, r, 1.6, 135000, 4.5)
    b.add("steering units and ullage rockets", "electronics", 0.6, .8)
    b.baffles("aluminum_2014", r, *BAFFLES["sivb_ox"])
    p("sivb_tank_oxidizer", "S-IVB oxygen tank", "tank", b, S4, bs.section(1.6, S4, S4, [(0, 1, [sw])]), f"{RECALL}", fam,
      tanks=[tank("oxidizer", "liquid_oxygen", "sivb_ox")], **clear("sivb_ox", 1.6), **stack(S4))

    def j2_cluster(pid, name, count, r, length, spots, overhang, **kw):
        b = Bill(length)
        b.cone("thrust cone", "aluminum_7075", r * .95, r * .35, 2.0,
               STIFF(count * 1033e3, r * .35), 0.5)
        b.structure("aft skirt", "aluminum_7075", r, r, length, kw.pop("carries"), 4.5)
        check = add_engine(b, "j2", count, -0.4, (volume("sii_ox"), volume("sii_fuel")))
        b.pipe("feed lines", "stainless_304", 0.2, count * 8, 1.6e-3, 0.6)
        if pid == "engine_j2":
            b.bottles("helium bottles", "titanium", 8, 0.312, BOTTLE_PA, -0.1)
        e = bs.bell_nozzle(0.187, 1.03, 3.0, hoops=9)
        bs.pump(e, 0.187, 3.0), bs.pump(e, 0.187, 3.0, -1)
        m = bs.section(length, r, r, [(0, 1, [sw])], ends=False)
        bs.lathe(m, "primer_green", [(r * .4, -0.1), (r * .97, length * .8)], 48)
        bs.end_plate(m, r * .4, -0.1, "primer_green")
        bs.cluster(e, spots, -0.35, m)
        p(pid, name, "engine", b, r, m, f"engine published: {WIKI}; {RECALL}", fam, top=2 * r, engine="j2", count=count,
          overhang_m=overhang, engine_check=check, nozzles_m=spots, **kw)

    def STIFF(thrust, r):
        return w.compression_wall("aluminum_7075", r, thrust) * w.STIFFENING

    j2_cluster("engine_j2", "J-2 engine", 1, S4, 0.96, [(0, 0)], 3.35, carries=135000, clear_top=0.8)

    b = Bill(5.8)
    b.structure("skin", "aluminum_7075", S5, S4, 5.8, 170000, 4.5)
    b.add("retro rockets", "solid_propellant", 0.3, 2.0).add("retro cases", "case_steel", 0.035, 2.0)
    p("interstage_sivb", "S-IVB interstage", "structure", b, S5, bs.section(5.8, S5, S4, [(0, .97, [sw]), (.97, 1, K)], ends=False),
      f"weight and place published: {NASA_KEY}; length {RECALL}", fam, separates=True, r_top=S4, top=2 * S4, bottom=2 * S5,
      published={"mass_kg": 3665, "source": NASA_KEY})

    # --- S-II ---
    r, h, dome, _ = T["sii_fuel"]
    b = Bill(16.5)
    b.tank("hydrogen tank", "aluminum_2014", r, h, dome, tank_pressure("liquid_hydrogen", h, 3, 2.0e5), 0.2, domes=1, carries_kg=172000, g=4.0)
    b.shell("hydrogen insulation", "foam", r, h, 0.032)
    b.structure("forward skirt", "aluminum_7075", r, r, 3.3, 172000, 4.0, 14.8)
    b.add("wiring", "wiring", 0.12).add("electronics", "electronics", 0.6, 14.5)
    b.baffles("aluminum_2014", r, *BAFFLES["sii_fuel"])
    p("sii_tank_fuel", "S-II hydrogen tank", "tank", b, S5, bs.section(16.5, S5, S5, [(0, .8, W), (.8, 1, [sw])], (0.3, 2.4, 4.4)),
      f"diameter 10.06 m, stage 24.87 m: {RECALL}", fam, tanks=[tank("fuel", "liquid_hydrogen", "sii_fuel")], **clear("sii_fuel", 16.5), **stack(S5))
    r, h, dome, _ = T["sii_ox"]
    b = Bill(1.6)
    b.tank("oxygen tank", "aluminum_2014", r, 0, dome, tank_pressure("liquid_oxygen", 2 * dome, 3, 2.7e5), 1.8)
    b.shell("shared bulkhead core", "fiberglass_panel", r * .8, 2.4, 0.006, 3.4)
    b.shell("slosh baffles", "aluminum_7075", r * .9, 3.0, 1.2e-3, 1.8)
    b.structure("aft skirt", "aluminum_7075", r, r, 1.6, 640000, 4.0)
    p("sii_tank_oxidizer", "S-II oxygen tank", "tank", b, S5, bs.section(1.6, S5, S5, [(0, 1, [sw])]), f"{RECALL}", fam,
      tanks=[tank("oxidizer", "liquid_oxygen", "sii_ox")], **clear("sii_ox", 1.6), **stack(S5))
    j2_cluster("engine_j2_cluster", "Five J-2 engines", 5, S5, 1.3, bs.ring_of(4, 2.67, True), 3.35, carries=640000, clear_top=1.4)

    b = Bill(5.47)
    b.structure("skin", "aluminum_7075", S5, S5, 5.47, 665000, 4.0)
    b.add("ullage rockets", "solid_propellant", 0.35, 2.0).add("ullage cases", "case_steel", 0.05, 2.0)
    p("interstage_sii", "S-II interstage", "structure", b, S5, bs.section(5.47, S5, S5, [(0, .5, [sb, sw] * 2), (.5, 1, [sw])], ends=False),
      f"{RECALL}", fam, separates=True, **stack(S5), published={"mass_kg": 5200, "source": RECALL})

    # --- S-IC ---
    r, h, dome, _ = T["sic_ox"]
    b = Bill(15.47)
    b.tank("oxygen tank", "aluminum_2219", r, h, dome, tank_pressure("liquid_oxygen", h + dome, 1.25), 0.0, carries_kg=665000, g=4.0)
    b.shell("slosh baffles", "aluminum_2219", r * .95, h, 2.0e-3)
    b.structure("forward skirt", "aluminum_7075", r, r, 2.87, 665000, 4.0, 14.0)
    b.add("helium bottles", "aluminum_2014", 0.45, 6.0).add("wiring", "wiring", 0.1)
    p("sic_tank_oxidizer", "S-IC oxygen tank", "tank", b, S5, bs.section(15.47, S5, S5, [(0, .80, W), (.80, 1, [sb, sw] * 2)], (0.3, 3.4)),
      f"diameter 10.06 m, stage 42.06 m: {RECALL}", fam, tanks=[tank("oxidizer", "liquid_oxygen", "sic_ox")], **clear("sic_ox", 15.47), **stack(S5))
    b = Bill(6.65)
    b.structure("ribbed skin", "aluminum_7075", S5, S5, 6.65, 665000, 4.0)
    b.pipe("oxygen lines to the engines", "aluminum_2219", 0.432, 5 * 5.0, 4.0e-3)
    b.add("wiring", "wiring", 0.06)
    p("sic_intertank", "S-IC intertank", "structure", b, S5, bs.section(6.65, S5, S5, [(0, .45, [sb, sw] * 2), (.45, 1, [sw])], (0.3, 3.4)),
      f"{RECALL}", fam, **stack(S5))
    r, h, dome, _ = T["sic_fuel"]
    b = Bill(6.2)
    b.tank("kerosene tank", "aluminum_2219", r, h, dome, tank_pressure("kerosene", h + dome, 1.25), 0.0, carries_kg=2.2e6, g=1.25)
    b.shell("slosh baffles", "aluminum_2219", r * .95, h, 2.0e-3)
    b.pipe("tunnels for the oxygen lines", "aluminum_2219", 0.63, 5 * 13, 4.0e-3)
    b.pipe("oxygen lines", "aluminum_2219", 0.432, 5 * 12, 4.0e-3)
    p("sic_tank_fuel", "S-IC kerosene tank", "tank", b, S5, bs.section(6.2, S5, S5, [(0, .25, quad * 2), (.25, 1, W)], (0.3, 3.4)),
      f"diameter 10.06 m: {RECALL}", fam, tanks=[tank("fuel", "kerosene", "sic_fuel")], **clear("sic_fuel", 6.2), **stack(S5))

    L = 13.74
    b = Bill(L)
    thrust = 5 * 6.77e6
    b.structure("thrust ring and skirt", "aluminum_7075", r, r, 6.0, thrust / G0, 1.0, 9.5)
    b.add("engine beams", "aluminum_7075", 1.4 * thrust * 2 * r / (0.5 * 572e6), 8.2)
    b.disc("base heat shield", "stainless_304", r, 3.0e-3, 6.2)
    b.cone("engine fairings", "aluminum_7075", 1.3, 0.4, 6.0, 4 * 0.5 * 5.0e-3, 5.0)
    b.add("hold-down fittings", "aluminum_7075", 4 * 0.12, 6.4)
    b.pipe("feed lines", "stainless_304", 0.45, 5 * 14, 3.2e-3, 9.0)
    b.add("steering jacks", "carbon_steel", 0.16, 5.0)
    b.add("retro rockets", "solid_propellant", 0.55, 5.0)
    check = add_engine(b, "f1", 5, 3.6, (volume("sic_ox"), volume("sic_fuel")))
    e = bs.bell_nozzle(0.445, 1.85, 5.6, hoops=10, skirt="nozzle_skirt")
    bs.pump(e, 0.445, 5.6)
    m = Mesh().merge(bs.section(L - 5.9, S5, S5, [(0, .6, quad * 2), (.6, 1, [sb, sw] * 2)], ends=False), (0, 5.9, 0))
    bs.end_plate(m, S5, 6.0, "base_shield")
    bs.cluster(e, bs.ring_of(4, 4.62, True), 5.6, m)
    m.merge(bs.fairings(4, 6.8, S5, 1.7, white), (0, 3.3, 0))
    p("engine_f1_cluster", "Five F-1 engines", "engine", b, S5, m, f"engine published: {WIKI}; thrust frame length estimated", fam,
      top=2 * S5, engine="f1", count=5, engine_check=check, clear_m=[0.0, 4.4],
      nozzles_m=bs.ring_of(4, 4.62, True))
    spec = (4, 3.6, 1.5, 2.3, 2.1, 0.35)
    b = Bill(spec[1])
    b.add("titanium skins", "titanium", 4 * 2 * 2.3 * (3.6 + 1.5) / 2 * 1.8e-3 * 1.5, 1.3)
    p("fins_saturn", "S-IC fins (4)", "fins", b, S5 + 1.0, bs.big_fins(*spec, S5 + 1.0, bare), f"{RECALL}", fam,
      fins={**planform(spec), "body_radius_m": S5 + 1.0}, surface=True, fits=2 * S5)

    # ================= Shuttle booster, tank and wing =================
    fam = "Space Shuttle"
    L, r = 40.23, BOOSTER
    b = Bill(L)
    steel = w.pressure_wall("case_steel", r, 6.9e6)
    b.shell("steel case", "case_steel", r, 35.5, steel, 20.0)
    b.dome("case ends", "case_steel", r, 0.7 * r, 2 * steel, 20.0)
    b.add("joints between segments", "case_steel", 7 * 2 * math.pi * r * 0.33 * 0.022, 20.0)
    b.shell("rubber liner", "rubber", r, 35.5, 0.022, 20.0)
    b.structure("aft skirt", "aluminum_2219", 2.65, r, 2.3, 650000, 2.2, 1.6)
    b.structure("forward skirt", "aluminum_2219", r, r, 3.0, 300000, 3.0, 38.0)
    b.cone("nozzle", "carbon_phenolic", 0.69, 1.9, 3.4, 0.11, 1.6)
    b.cone("nozzle shell", "case_steel", 0.69, 1.3, 1.8, 0.03, 2.4)
    b.add("steering units and electronics", "electronics", 2.4, 2.0)
    save = "nasa/solid_booster.glb"
    p("booster_srb", "Shuttle solid booster", "engine", b, r, None,
      f"length, diameter and thrust published: {NASA_KEY}. The nose cone is left off so stages can sit on top", fam, top=2 * r,
      engine="srb", model=save, published={"mass_kg": 79406, "note": "with nose cone and parachutes", "source": NASA_KEY},
      grain={"base_m": 2.5, "length_m": 35.5, "radius_m": 1.45})

    r = SHUTTLE
    for key, holds, liquid_name, pid, name, L, rows, g, published in (
            ("et_ox", "oxidizer", "liquid_oxygen", "et_tank_oxidizer", "Shuttle oxygen tank (straight-sided)", 9.1, [(0, 1, ["foam_orange"])], 3.0, None),
            ("et_fuel", "fuel", "liquid_hydrogen", "et_tank_fuel", "Shuttle hydrogen tank", 26.4, [(0, 1, ["foam_orange"])], 3.0, None)):
        r, h, dome, _ = T[key]
        b = Bill(L)
        b.tank("tank", "aluminum_lithium", r, h, dome, tank_pressure(liquid_name, h, g, 2.3e5), BASE[key], carries_kg=100000 if holds == "oxidizer" else 650000, g=1.6)
        b.shell("foam", "foam", r, L, 0.030)
        b.structure("joint rings", "aluminum_lithium", r, r, L - h, 650000, 1.6)
        b.pipe("feed line", "aluminum_2219", 0.43, L, 3.0e-3).add("wiring", "wiring", 0.03)
        if key in BAFFLES:
            b.baffles("aluminum_lithium", r, *BAFFLES[key])
        p(pid, name, "tank", b, r, bs.section(L, r, r, rows, (0.4,)), f"diameter 8.4 m published: {WIKI}; "
          "tank volumes " + RECALL + ". The real oxygen tank has a pointed nose; this one is straight so parts can sit on it", fam,
          tanks=[tank(holds, liquid_name, key)], **clear(key, L), **stack(r))
    b = Bill(6.86)
    b.structure("ribbed skin", "aluminum_7075", r, r, 6.86, 650000, 1.6).shell("foam", "foam", r, 6.86, 0.030)
    b.add("cross beam", "aluminum_2219", 0.30, 3.4).add("wiring", "wiring", 0.03).add("electronics", "electronics", 0.3, 3.4)
    p("et_intertank", "Shuttle intertank", "structure", b, r, bs.section(6.86, r, r, [(0, 1, ["foam_orange"])], (0.4,), ends=False),
      "length 22.5 ft, diameter and weight published: NASA HAER TX-116, read through search summaries", fam, **stack(r),
      published={"mass_kg": 5489, "note": "built for the pull of two side boosters, which this one does not carry", "source": "NASA HAER TX-116"})
    for pid, name, count, spots in (("engine_rs25_cluster", "Four RS-25 engines", 4, bs.ring_of(4, 2.3)),):
        L = 6.6
        b = Bill(L)
        b.structure("engine section skirt", "aluminum_2219", r, r, 3.2, count * 1.86e6 / G0, 1.0, 5.0)
        b.add("engine beams", "aluminum_2219", 1.4 * count * 1.86e6 * 2 * r / (0.5 * 455e6), 4.6)
        b.disc("base heat shield", "stainless_304", r, 2.0e-3, 3.6).disc("base insulation", "cork", r, 0.02, 3.5)
        b.pipe("feed lines", "stainless_304", 0.3, count * 8, 2.4e-3, 4.8).add("steering jacks", "carbon_steel", 0.04, 3.0)
        check = add_engine(b, "rs25", count, 2.4, (volume("et_ox"), volume("et_fuel")))
        e = bs.bell_nozzle(0.13, 1.2, 4.2, hoops=12)
        bs.pump(e, 0.2, 4.2), bs.pump(e, 0.2, 4.2, -1)
        m = Mesh().merge(bs.section(L - 3.4, r, r, [(0, 1, ["foam_orange"])], ends=False), (0, 3.4, 0))
        bs.end_plate(m, r, 3.5, "base_shield")
        bs.cluster(e, spots, 4.2, m)
        p(pid, name, "engine", b, r, m, f"engine published: {WIKI}; engine bay estimated", fam, top=2 * r, engine="rs25", count=count,
          engine_check=check, nozzles_m=spots, clear_m=[0.0, 1.0])
    # Wing: each side has root 13.3 m, tip 3.6 m, reach 9.2 m from a body 5.4 m wide. Here on an 8.4 m body.
    spec = (2, 13.3, 3.6, 7.7, 9.2, 1.5)
    area = 2 * 7.7 * (13.3 + 3.6) / 2
    b = Bill(spec[1])
    b.add("skins and ribs", "aluminum_2219", 2 * area * 3.0e-3 * 1.5, 5.0).add("spars", "aluminum_2219", area * 0.0045, 5.0)
    b.add("silica tiles", "foam", area * 2 * 0.05, 5.0).add("elevons and jacks", "aluminum_2219", 0.25, 1.0)
    p("wing_shuttle", "Shuttle-type delta wing", "wings", b, r, bs.wing(*spec[1:], r), f"span 23.8 m {RECALL}; planform estimated", fam,
      fins={**planform(spec), "planar": True}, surface=True)

    # ================= Upper stages and spacecraft =================
    fam = "Gemini, Agena and Centaur"
    r = CENTAUR
    L = 5.78  # as tall as NASA's model when that is 3.05 m wide
    b = capsule(L, 1.145, 0.4, 5.4, 2, "ablator", 0.030)
    b.items[1]["volume_m3"] *= 0.6
    b.structure("adapter section", "magnesium", r, 1.2, 2.3, 3300, 7.5, 1.1)
    b.add("adapter equipment", "electronics", 0.75, 1.0)
    b.add("braking rockets", "solid_propellant", 4 * 4 / 3 * math.pi * 0.15 ** 3, 1.95).add("braking rocket cases", "titanium", 4 * 4 * math.pi * 0.15 ** 2 * 2.0e-3, 1.95)
    b.bottles("thruster tanks", "titanium", 4, 0.268, 2.0e6, 0.75).bottles("helium bottle", "titanium", 1, 0.206, BOTTLE_PA, 0.75)
    canopy(b, 1, 25.7, 4.8)
    p("capsule_gemini", "Gemini spacecraft", "capsule", b, r, None, f"base diameter and parachute published: {WIKI}; "
      "shape from NASA's 3D model", fam, bottom=2 * r, r_top=0.4, model="nasa/capsule_gemini.glb", crew=2, crew_limit_g=8.0,
      outline=[[0.0, 0.38], [1.45, 0.45], [3.35, 1.2], [L, r]], published={"mass_kg": 3500, "note": "3,220 to 3,790 kg", "source": WIKI},
      recovery=[chute("drogue", 1, 2.5, 0.7, 15200.0), chute("main", 1, 25.7, 0.75, 3230.0)])
    for key, holds, liquid_name, pid, name, L, dom in (
            ("centaur_fuel", "fuel", "liquid_hydrogen", "centaur_tank_fuel", "Centaur hydrogen tank", 6.0, 1),
            ("centaur_ox", "oxidizer", "liquid_oxygen", "centaur_tank_oxidizer", "Centaur oxygen tank", 1.7, 2)):
        rr, h, dome, _ = T[key]
        b = Bill(L)
        b.tank("steel balloon tank", "stainless_304", rr, h, dome, tank_pressure(liquid_name, h + dome, 5, 2.0e5), BASE[key], domes=dom)
        b.shell("insulation panels", "fiberglass_panel", rr, L, 1.0e-3)
        b.structure("joint rings", "aluminum_7075", rr, rr, 0.5, 12000, 5)
        b.add("electronics", "electronics", 0.12 if holds == "fuel" else 0.02).baffles("stainless_304", rr, *BAFFLES[key])
        p(pid, name, "tank", b, r, bs.section(L, r, r, [(0, 1, [bare])] if holds == "oxidizer" else [(0, .08, [bare]), (.08, .92, W), (.92, 1, [bare])], (0.4,)),
          f"diameter 3.05 m: {RECALL}; tank volumes estimated", fam, tanks=[tank(holds, liquid_name, key)], **clear(key, L), **stack(r))
    b = Bill(0.7)
    b.cone("thrust cone", "aluminum_7075", r * .95, .3, 0.7, 2.0e-3).structure("skirt", "aluminum_7075", r, r, 0.7, 20000, 5)
    b.bottles("helium and steering fuel bottles", "titanium", 3, 0.21, BOTTLE_PA, 0.42)
    check = add_engine(b, "rl10", 1, -0.3, (volume("centaur_ox"), volume("centaur_fuel")))
    m = bs.section(0.7, r, r, [(0, 1, W)], ends=False)
    bs.lathe(m, bare, [(.3, 0), (r * .97, .6)], 48), bs.end_plate(m, .3, 0)
    e = bs.bell_nozzle(0.07, 1.073, 3.4, hoops=4, skirt="nozzle_carbon")
    bs.pump(e, 0.12, 2.2)
    m.merge(e)
    p("engine_rl10", "RL10B-2 engine", "engine", b, r, m, f"engine published: {WIKI} (L3Harris data sheet)", fam, top=2 * r, engine="rl10",
      overhang_m=3.4, engine_check=check)

    b = Bill(1.6)
    for name, x in (("oxidizer", 0.45), ("fuel", 1.05)):
        b.tank(f"{name} tanks", "titanium", 0.42, 0.507, 0.38, 1.7e6, 0.55, domes=8)
    b.structure("shell", "aluminum_7075", r, r, 1.6, 12000, 5).add("helium bottles", "titanium", 0.012)
    store = 4 * tank_volume(0.42, 0.507, 0.38) / 2
    p("tank_storable", "Storable propellant tanks", "tank", b, r, bs.section(1.6, r, r, [(0, .1, ["gold_foil"]), (.1, .9, ["gold_foil"]), (.9, 1, ["gold_foil"])]),
      "estimated: generic pressure-fed module", fam, **stack(r),
      tanks=[{"holds": "oxidizer", "material": "nitrogen_tetroxide", "volume_m3": round(store * FILL, 4), "base_m": 0.2, "length_m": 1.2, "radius_m": 1.2},
             {"holds": "fuel", "material": "hydrazine_fuel", "volume_m3": round(store * FILL, 4), "base_m": 0.2, "length_m": 1.2, "radius_m": 1.2}])
    for eid, pid, name, throat, exit_r, length in (("lmde", "engine_lmde", "Lunar descent engine", .105, .75, 2.3),
                                                   ("oms", "engine_oms", "Shuttle orbital engine", .075, .56, 1.96)):
        b = Bill(0.5)
        b.structure("mount", "aluminum_7075", r, r, 0.5, 12000, 5).cone("thrust cone", "aluminum_7075", r * .9, .25, .5, 1.5e-3)
        check = add_engine(b, eid, 1, -0.2, (1, 1))
        m = bs.section(0.5, r, r, [(0, 1, W)], ends=False)
        bs.lathe(m, bare, [(.25, 0), (r * .97, .45)], 48), bs.end_plate(m, .25, 0)
        m.merge(bs.bell_nozzle(throat, exit_r, length, hoops=2, skirt="nozzle_skirt"))
        p(pid, name, "engine", b, r, m, f"engine published: {WIKI}", fam, top=2 * r, engine=eid, overhang_m=length, engine_check=check)

    r, L = AGENA, 6.7
    ox, fuel = 2.95, 2.0  # m3; close to 6.1 t of propellant
    b = Bill(L)
    b.tank("oxidizer tank", "aluminum_6061_t6", r, ox / (math.pi * r * r) - .4, .3, 4.0e5, 1.5)
    b.tank("fuel tank", "aluminum_6061_t6", r, fuel / (math.pi * r * r) - .4, .3, 4.0e5, 3.5)
    b.structure("skirts", "magnesium", r, r, 3.2, 4000, 7).add("electronics and batteries", "electronics", 0.32, 5.8)
    b.add("helium bottle", "titanium", 0.006, 1.0)
    check = add_engine(b, "bell_8247", 1, 0.8, (ox, fuel))
    p("stage_agena", "Agena stage", "engine", b, r, None, f"diameter, thrust and propellant mass published: {WIKI}", fam, top=2 * r,
      engine="bell_8247", model="nasa/agena.glb", engine_check=check, model_scale=round(L / 7.93, 5),
      tanks=[{"holds": "oxidizer", "material": "nitric_acid", "volume_m3": round(ox * FILL, 4), "base_m": 1.5, "length_m": ox / 1.824, "radius_m": r},
             {"holds": "fuel", "material": "udmh", "volume_m3": round(fuel * FILL, 4), "base_m": 3.3, "length_m": fuel / 1.824, "radius_m": r}])

    b = Bill(0.6)
    b.structure("frame", "aluminum_7075", r, r, 0.6, 2000, 5).add("thruster", "titanium", 8.2 / w.TITANIUM, 0.1)
    b.add("power unit", "electronics", 0.045, .4).dome("xenon tank", "titanium", .3, .299, 2 * 1.5e-3, .3)
    b.shell("solar cells", "glass", r, 0.6, 0.6e-3)
    m = bs.section(0.6, r, r, [(0, .15, ["gold_foil"]), (.15, .85, ["solar_cells"]), (.85, 1, ["gold_foil"])])
    bs.lathe(m, "engine_metal", [(.18, -.12), (.2, 0)], 32), bs.lathe(m, "ion_grid", [(0, -.115), (.18, -.115)][::-1], 32)
    p("engine_nstar", "NSTAR ion engine", "engine", b, r, m, f"engine published: {WIKI}; mass 8.2 kg {RECALL}", fam, top=2 * r, engine="nstar", overhang_m=0.12)

    spec = (2, 3.1, 0.62, 2.56, 1.2, 0.18)
    area = 2 * 2.56 * (3.1 + .62) / 2
    b = Bill(spec[1])
    b.add("skins", "nickel_alloy", 2 * area * 1.3e-3, 1.2).add("titanium spars", "titanium", area * 0.0045, 1.2)
    p("wing_x15", "X-15 wing", "wings", b, r, bs.wing(*spec[1:], r, black, black), f"span 6.8 m {RECALL}; planform estimated", fam,
      fins={**planform(spec), "planar": True}, surface=True)

    p_rcs = Bill(1.2)
    p_rcs.structure("ring", "aluminum_7075", A, A, 1.2, 12000, 5).add("thrusters", "niobium", 16 * 3.4 / w.NIOBIUM)
    p_rcs.add("tanks and valves", "titanium", 0.014)
    p("rcs_apollo", "R-4D thruster ring", "rcs", p_rcs, A, bs.quads_of_thrusters(A, 1.2).merge(bs.section(1.2, A, A, [(0, 1, W)])),
      f"16 thrusters of 490 N, 3.4 kg each: {RECALL}", "Saturn V and Apollo", **stack(A),
      thrusters={"count": 16, "thrust_N": 490, "kind": "R-4D", "provenance": RECALL})

    # ================= adapters =================
    fam = "Adapters"
    names = {AGENA: "1.52", REDSTONE: "1.78", CENTAUR: "3.05", BOOSTER: "3.71", APOLLO: "3.91", SIVB: "6.6", SHUTTLE: "8.4", SATURN: "10.1"}
    for top_r, r, L, load in ((AGENA, REDSTONE, 2.6, 8000), (REDSTONE, CENTAUR, 2.2, 15000), (AGENA, CENTAUR, 2.6, 9000), (CENTAUR, BOOSTER, 4.4, 40000),
                              (CENTAUR, CENTAUR, 1.2, 15000), (CENTAUR, APOLLO, 4.4, 30000), (APOLLO, BOOSTER, 4.0, 60000), (CENTAUR, SIVB, 5.0, 40000), (SIVB, SHUTTLE, 5.0, 160000),
                              (SIVB, BOOSTER, 5.0, 160000)):
        b = Bill(L)
        b.structure("skin", "aluminum_7075", r, top_r, L, load, 4.5)
        pid = f"adapter_{round(200 * top_r)}_{round(200 * r)}"
        p(pid, f"Adapter {names[top_r]} to {names[r]} m", "structure", b, r,
          bs.section(L, r, top_r, [(0, .06, K), (.06, .94, [sw]), (.94, 1, K)], ends=False), "estimated: sized for its load", fam,
          separates=True, r_top=top_r, top=2 * top_r, bottom=2 * r)


def planform(spec):
    return dict(zip(("count", "root_chord_m", "tip_chord_m", "span_m", "sweep_length_m", "thickness_m"), spec))

