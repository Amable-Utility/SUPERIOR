"""Materials, propulsion presets, drag tables and vehicle physics helpers."""
import math

import realparts
import weights

PSAS31 = "PSAS lv3.1-airframe, LV3.1 Sim for Launch 14 2026.ork"
PSAS4 = "PSAS liquid-engine-analysis, LV4_canonical"
HYAK = "UVic Rocketry Hyak-1, Team 117 technical report, 2018 Spaceport America Cup"
MATT = "EPFL Matterhorn, Team 35 technical report, 2018 Spaceport America Cup"


def _m(color, metallic, roughness, physical=None, **render):
    m = {"render": {"color": color, "metallic": metallic, "roughness": roughness, **render}}
    if physical:
        keys = ("density_kg_m3", "youngs_modulus_pa", "yield_strength_pa",
                "specific_heat_j_kgk", "conductivity_w_mk", "max_service_temp_k", "provenance")
        m["physical"] = dict(zip(keys, physical))
    return m


HB = "estimated: typical handbook values"
# Colours are linear RGB, as glTF requires.
MATERIALS = {
    "aluminum_6061_t6": _m([0.62, 0.64, 0.66], 0.95, 0.38,
                           (2700, 68.9e9, 276e6, 896, 167, 423, HB)),
    "carbon_nomex_panel": _m([0.022, 0.024, 0.028], 0.1, 0.42,
                             (321.78, 45e9, 300e6, 1050, 1.0, 393,
                              f"density published: {PSAS31}; others estimated")),
    "fiberglass_panel": _m([0.78, 0.77, 0.70], 0.0, 0.5,
                           (1850, 22e9, 207e6, 1000, 0.3, 393,
                            f"density published: {PSAS31}; others estimated")),
    "painted_white": _m([0.84, 0.85, 0.86], 0.0, 0.35),
    "painted_orange": _m([0.86, 0.17, 0.02], 0.0, 0.4),
    "stainless_304": _m([0.50, 0.49, 0.47], 1.0, 0.3,
                        (8000, 193e9, 215e6, 500, 16.2, 1143, HB)),
    "nickel_alloy": _m([0.20, 0.16, 0.13], 0.9, 0.45,
                       (8190, 200e9, 1030e6, 435, 11.4, 973, HB)),
    "copper": _m([0.72, 0.29, 0.14], 1.0, 0.35, (8960, 117e9, 70e6, 385, 391, 673, HB)),
    "graphite": _m([0.03, 0.03, 0.032], 0.0, 0.8, (1800, 11e9, 40e6, 710, 100, 3000, HB)),
    "ripstop_nylon": _m([0.86, 0.17, 0.02], 0.0, 0.85,
                        (1140, 2.5e9, 70e6, 1700, 0.25, 420, HB), double_sided=True),
    "tank_white": _m([0.80, 0.81, 0.80], 0.0, 0.42),
    "tank_black": _m([0.018, 0.018, 0.02], 0.0, 0.45),
    "tank_red": _m([0.42, 0.018, 0.012], 0.0, 0.45),
    "stringer_white": _m([0.78, 0.79, 0.78], 0.0, 0.48),
    "stringer_black": _m([0.02, 0.02, 0.022], 0.0, 0.5),
    "foam_orange": _m([0.48, 0.145, 0.032], 0.0, 0.92),
    "primer_green": _m([0.22, 0.27, 0.09], 0.1, 0.6),
    # Insides. Tank walls are single sheets, so they show from both sides.
    "end_cap": _m([0.22, 0.27, 0.09], 0.1, 0.6),
    "tank_inside": _m([0.62, 0.63, 0.61], 0.75, 0.42, double_sided=True),
    "insulation": _m([0.62, 0.47, 0.22], 0.0, 0.8, double_sided=True),
    "titanium_grey": _m([0.34, 0.33, 0.32], 0.9, 0.4),
    "titanium_warm": _m([0.45, 0.34, 0.22], 0.9, 0.4),
    "solid_propellant": _m([0.20, 0.19, 0.18], 0.0, 0.85),
    "cabin_wall": _m([0.42, 0.45, 0.43], 0.2, 0.6, double_sided=True),
    "suit_white": _m([0.62, 0.64, 0.64], 0.0, 0.75),
    "box_grey": _m([0.30, 0.32, 0.34], 0.2, 0.55),
    "box_black": _m([0.03, 0.032, 0.036], 0.1, 0.5),
    "bare_metal": _m([0.60, 0.61, 0.63], 0.95, 0.34),
    "base_shield": _m([0.36, 0.35, 0.33], 0.7, 0.5),
    "engine_metal": _m([0.33, 0.31, 0.29], 0.95, 0.36),
    "nozzle_skirt": _m([0.13, 0.12, 0.115], 0.6, 0.55),
    "nozzle_carbon": _m([0.035, 0.035, 0.038], 0.1, 0.6),
    "nozzle_inside": _m([0.05, 0.045, 0.042], 0.5, 0.65, double_sided=True),
    "gold_foil": _m([0.80, 0.46, 0.10], 1.0, 0.28),
    "heat_shield": _m([0.13, 0.075, 0.045], 0.0, 0.9),
    "tile_black": _m([0.022, 0.023, 0.026], 0.0, 0.7),
    "solar_cells": _m([0.012, 0.02, 0.09], 0.4, 0.22),
    "ion_grid": _m([0.10, 0.28, 0.75], 0.0, 0.5, emissive=[0.05, 0.2, 0.6]),
    "ripstop_white": _m([0.85, 0.85, 0.83], 0.0, 0.85, double_sided=True),
    "kevlar_cord": _m([0.62, 0.50, 0.20], 0.0, 0.9, (1440, 112e9, 3000e6, 1420, 0.04, 443, HB)),
    "camera_glass": _m([0.01, 0.02, 0.04], 0.0, 0.05),
    "solar_blue": _m([0.01, 0.03, 0.14], 0.3, 0.25),
    "ion_glow": _m([0.1, 0.3, 0.8], 0.0, 0.5, emissive=[0.03, 0.16, 0.5]),
    "warning_red": _m([0.6, 0.02, 0.02], 0.0, 0.5, emissive=[0.8, 0.03, 0.02]),
    "concrete": _m([0.42, 0.41, 0.39], 0.0, 0.95, (2400, 30e9, 30e6, 880, 1.4, 573, HB)),
    "steel_painted": _m([0.30, 0.05, 0.03], 0.3, 0.55, (7850, 200e9, 250e6, 490, 50, 700, HB)),
    "sheet_metal": _m([0.46, 0.50, 0.52], 0.6, 0.55),
    "dark_trim": _m([0.05, 0.055, 0.06], 0.2, 0.6),
    "foliage": _m([0.045, 0.15, 0.04], 0.0, 0.95),
    "scrub": _m([0.17, 0.19, 0.08], 0.0, 0.95),
    "bark": _m([0.10, 0.055, 0.03], 0.0, 0.95),
    "rock": _m([0.20, 0.17, 0.145], 0.0, 0.95),
    "vertex_terrain": _m([1, 1, 1], 0.0, 0.95),
    "vertex_earth": _m([1, 1, 1], 0.0, 0.8),
    "cloud": _m([0.95, 0.96, 0.98], 0.0, 1.0, alpha=0.9),
    "atmosphere_shell": _m([0.25, 0.52, 0.95], 0.0, 1.0, alpha=0.14),
}

for _name, _entry in MATERIALS.items():
    if "physical" in _entry:  # one density per material, set in weights.py
        _entry["physical"]["density_kg_m3"] = weights.DENSITY.get(_name, _entry["physical"]["density_kg_m3"])

N2501_RAW = [(0, 0), (0.01, 220), (0.04, 1540), (0.07, 2883), (0.1, 3122), (0.13, 3361),
             (0.16, 3438), (0.187, 3337), (0.224, 3220), (0.34, 3156), (0.64, 3118),
             (1.24, 3074), (1.99, 3019), (2.59, 2964), (3.04, 2896), (3.49, 2779),
             (4.09, 2574), (4.54, 2415), (4.69, 2187), (4.84, 1943), (5.14, 1721),
             (5.44, 1321), (5.74, 828), (6.04, 290), (6.188, 0)]
# Read by eye from the report's figure 21 (pounds-force), good to about 2%.
N3800_RAW = [(t, round(f * 4.44822)) for t, f in [
    (0, 0), (0.03, 600), (0.07, 1045), (0.12, 990), (0.2, 975), (0.5, 992), (0.94, 1018),
    (1.41, 1050), (1.88, 1063), (2.35, 1052), (2.6, 1030), (2.82, 980), (3.1, 935), (3.29, 915),
    (3.45, 905), (3.52, 850), (3.65, 660), (3.76, 595), (3.9, 500), (4.0, 360), (4.2, 218),
    (4.36, 208), (4.5, 130), (4.65, 60), (4.7, 0)]]
M1850_RAW = [(0, 0), (0.05, 2110), (0.5, 2335), (1.0, 2394), (1.5, 2354), (2.0, 2237), (2.5, 2040),
             (3.0, 1746), (3.5, 1226), (3.8, 490), (4.1, 0)]
VIRTUAL = ("Virtual engine preset for simulation. Holds performance only: no propellant "
           "formulation, grain design or manufacturing detail.")


def impulse(curve):
    return sum((b[0] - a[0]) * (a[1] + b[1]) / 2 for a, b in zip(curve, curve[1:]))


def solid_motor(eid, display, provenance, curve, loaded, propellant, length, diameter):
    itot = impulse(curve)
    return {
        "id": eid, "type": "solid", "display": display, "propellant": "composite_solid",
        "provenance": provenance, "thrust_curve_s_N": [list(p) for p in curve],
        "total_impulse_ns": round(itot, 1), "burn_time_s": curve[-1][0],
        "loaded_mass_kg": loaded, "propellant_mass_kg": propellant,
        "length_m": length, "diameter_m": diameter,
        "isp_effective_s": round(itot / propellant / 9.80665, 1),
        "mass_model": "propellant remaining falls in proportion to impulse delivered",
        "ambient_correction": "none: the curve is near-sea-level static data",
        "throttle": [1.0, 1.0], "restarts": 0}


def engines():
    solids = [
        solid_motor("solid_n2501", "Solid N-class, 15 kN s",
                    f"published: Cesaroni 15227N2501-P thrust history resampled from {PSAS31}",
                    N2501_RAW, 13.303, 8.699, 1.010, 0.098),
        solid_motor("solid_n3800", "Solid N-class, 18 kN s",
                    f"published: Cesaroni 17631N3800-P; curve read from {HYAK}, figure 21; "
                    "masses and length from a search summary of thrustcurve.org",
                    N3800_RAW, 14.261, 8.449, 1.239, 0.098),
        solid_motor("solid_m1850", "Solid M-class, 7.7 kN s",
                    f"masses published: {MATT}; impulse and length (AeroTech M1850W) from a search "
                    "summary of thrustcurve.org; curve shape estimated from the report's peak "
                    "acceleration", M1850_RAW, 6.719, 3.962, 0.923, 0.075)]
    liquid = {
        "id": "liquid_lfe_14kn", "type": "liquid", "display": "Liquid 14 kN pump-fed",
        "propellant": "lox_alcohol", "provenance": f"published: {PSAS4}, psas_rocket_traj.txt",
        # Burnt mass over burn time. PSAS's 6.8475 kg/s leaves out film coolant, which gives no
        # thrust, so the exhaust speed (1978.9 m/s in their file) is averaged over both flows.
        "mass_flow_kg_s": 6.9988, "exhaust_velocity_m_s": 1936.13,
        "exit_pressure_pa": 106525.5, "exit_area_m2": 0.02987701,
        "throat_area_m2": 0.01515472, "chamber_pressure_pa": 783649.2,
        # PSAS prints 16.56 kN as "vacuum", but their code reads it at burnout, still in thin air.
        "thrust_vacuum_N": 16733.3,
        "thrust_model": "F = efficiency * (mdot * ve + pe * Ae) - pa * Ae",
        "propellant_mass_kg": 242.096, "residual_fraction": 0.01925, "gimbal_deg": 0.0,
        "throttle": [1.0, 1.0], "restarts": 0,
        "startup_time_s": 0.4, "startup_provenance": "estimated"}
    ideal = (liquid["mass_flow_kg_s"] * liquid["exhaust_velocity_m_s"]
             + liquid["exit_pressure_pa"] * liquid["exit_area_m2"])
    liquid["efficiency"] = round(liquid["thrust_vacuum_N"] / ideal, 5)
    pe, ae, ve, md = 80000.0, 0.0095, 2150.0, 2.2
    hybrid = {
        "id": "hybrid_5kn", "type": "hybrid", "display": "Hybrid 5 kN",
        "propellant": "nitrous_hybrid", "provenance": "estimated: representative class values",
        "mass_flow_kg_s": md, "exhaust_velocity_m_s": ve, "exit_pressure_pa": pe,
        "exit_area_m2": ae, "efficiency": 0.95,
        "thrust_vacuum_N": round(0.95 * (md * ve + pe * ae), 1),
        "thrust_model": liquid["thrust_model"], "propellant_mass_kg": 33.0, "residual_fraction": 0.05, "gimbal_deg": 0.0,
        "throttle": [0.5, 1.0], "restarts": 1, "startup_time_s": 0.6}
    electric = {
        "id": "electric_hall_1350w", "type": "electric", "display": "Hall thruster 1.35 kW",
        "propellant": "xenon", "provenance": "published: SPT-100 nominal operating point",
        "thrust_vacuum_N": 0.083, "isp_s": 1600, "input_power_w": 1350,
        "mass_flow_kg_s": round(0.083 / 1600 / 9.80665, 9),
        "thrust_model": "constant thrust; needs power and ambient pressure below 0.01 Pa",
        "propellant_mass_kg": 5.0, "gimbal_deg": 0.0, "throttle": [0.6, 1.0], "restarts": 5000}
    return {"schema": "superior/engines@1", "notice": VIRTUAL,
            "engines": [liquid, *solids, hybrid, electric, *realparts.engines()]}


def propellants():
    def p(i, name, kind, blurb):
        return {"id": i, "display": name, "engine_type": kind, "card": blurb}
    return {"schema": "superior/propellants@1", "notice":
            "Preset cards. Players pick one; compositions are never shown or editable.",
            "propellants": [
                p("lox_alcohol", "LOX / alcohol", "liquid", "Clean and forgiving. Medium Isp."),
                p("composite_solid", "Composite solid", "solid", "High thrust, no throttle."),
                p("lox_kerosene", "LOX / kerosene", "liquid", "Dense and powerful. For first stages."),
                p("lox_hydrogen", "LOX / hydrogen", "liquid", "Highest Isp, huge light tanks."),
                p("storable", "Storable pair", "liquid", "Lights on contact and keeps for months."),
                p("nitrous_hybrid", "Nitrous hybrid", "hybrid", "Throttles. Lower Isp."),
                p("xenon", "Xenon", "electric", "Tiny thrust, very high Isp. Space only.")]}


LV31_CD = [(0.0, 0.472), (0.1, 0.472), (0.2, 0.476), (0.3, 0.482), (0.4, 0.488), (0.5, 0.497),
           (0.6, 0.510), (0.7, 0.525), (0.8, 0.541), (0.87, 0.557), (0.93, 0.568),
           (1.0, 0.574), (1.05, 0.566), (1.1, 0.552), (1.13, 0.546)]
# Hyak-1 figure 25 at zero angle of attack, read by eye, good to about 0.01.
HYAK_CD = [(0.0, 0.48), (0.05, 0.475), (0.1, 0.455), (0.2, 0.43), (0.3, 0.41), (0.4, 0.40),
           (0.55, 0.393), (0.7, 0.398), (0.91, 0.405), (1.05, 0.583), (1.15, 0.56), (1.3, 0.525),
           (1.5, 0.48), (1.75, 0.44), (2.0, 0.41), (2.22, 0.394), (2.5, 0.355), (3.0, 0.30)]
# Above its data, LV3.1 follows Hyak-1's decline, scaled to join at Mach 1.13.
LV31_EXTRA = [(m, round(c * 0.546 / 0.5646, 3)) for m, c in HYAK_CD if m > 1.13]
# Printed by make_lv4_drag.py. PSAS's aero_database_demo.csv is 30-45% lower and is not what they flew.
LV4_CD = [(0.0, 0.599), (0.05, 0.599), (0.1, 0.557), (0.2, 0.524), (0.35, 0.510), (0.6, 0.524),
          (0.75, 0.550), (0.85, 0.578), (0.9, 0.599), (0.95, 0.607), (1.0, 0.616), (1.05, 0.608),
          (1.1, 0.600), (1.2, 0.582), (1.3, 0.566), (1.45, 0.545), (1.7, 0.514), (1.95, 0.488),
          (2.2, 0.466), (2.45, 0.446), (2.7, 0.429), (2.95, 0.414), (3.2, 0.402), (3.45, 0.391),
          (3.7, 0.382), (3.95, 0.373), (4.2, 0.365), (4.45, 0.358), (4.7, 0.351)]


def aero():
    def t(i, table, prov, valid):
        return {"id": i, "columns": ["mach", "cd"], "cd_vs_mach": [list(r) for r in table],
                "provenance": prov, "source_data_mach": valid, "interpolation": "linear",
                "outside_range": "hold the end value"}
    return {"schema": "superior/aero@1",
            "reference": "cd is axial at zero angle of attack on the maximum body cross-section",
            "tables": [
                t("lv31", LV31_CD + LV31_EXTRA,
                  f"published to Mach 1.13: {PSAS31}; above that, estimated by scaling the hyak1 table",
                  [0.02, 1.13]),
                t("hyak1", HYAK_CD, f"published: {HYAK}, figure 25 (RASAero II), read by eye",
                  [0.02, 3.0]),
                t("lv4", LV4_CD, "published: computed with PSAS liquid-engine-analysis, "
                  "Aerodynamics_Model.ipynb, at the altitudes where LV4 passes each Mach number", [0.05, 4.7])],
            "parachute_drag": "F = 0.5 rho v^2 cd area, area = pi d^2 / 4 on nominal diameter"}


def barrowman(nose_len, radius, fins, boat=None):
    """Subsonic normal-force slope (per rad) and centre of pressure from the nose tip."""
    cn_n, x_n = 2.0, 0.5 * nose_len  # von Karman nose encloses half its cylinder
    n, cr, ct, s, sw = (fins[k] for k in ("count", "root_chord_m", "tip_chord_m",
                                          "span_m", "sweep_length_m"))
    mid = math.hypot(s, sw + ct / 2 - cr / 2)
    cn_f = (4 * n * (s / (2 * radius)) ** 2 / (1 + math.sqrt(1 + (2 * mid / (cr + ct)) ** 2))
            * (1 + radius / (s + radius)))
    x_f = (fins["leading_edge_from_nose_m"] + sw * (cr + 2 * ct) / (3 * (cr + ct))
           + (cr + ct - cr * ct / (cr + ct)) / 6)
    cn, moment = cn_n + cn_f, cn_n * x_n + cn_f * x_f
    if boat:  # (station of its front, length, end radius)
        x0, length, r_end = boat
        k = r_end / radius
        cn_b = 2 * (k * k - 1)
        cn += cn_b
        moment += cn_b * (x0 + length / 3 * (1 + (1 - 1 / k) / (1 - 1 / k ** 2)))
    return cn, moment / cn


def cone_lift(x0, r0, x1, r1, radius):
    """Lift slope of a widening or narrowing body between two stations, and where it acts (Barrowman)."""
    return 2 * (r1 * r1 - r0 * r0) / radius ** 2, x0 + (x1 - x0) / 3 * (1 + r1 / (r0 + r1))


def mass_properties(items):
    """items: (mass, cg from nose, length, radius, shell). Returns m, cg, I_long, I_axial."""
    m = sum(i[0] for i in items)
    cg = sum(i[0] * i[1] for i in items) / m
    long = axial = 0.0
    for mass, x, length, r, shell in items:
        ax = mass * r * r * (1.0 if shell else 0.5)
        axial += ax
        long += ax / 2 + mass * length ** 2 / 12 + mass * (x - cg) ** 2
    return m, cg, long, axial
