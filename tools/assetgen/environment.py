"""Planet, atmosphere, wind, ground and launch-site data."""
import json
import math
from pathlib import Path

import numpy as np

G0 = 9.80665
R_AIR = 8.31432e3 / 28.9644  # US76 gas constant for dry air, J/(kg K)
US76_R = 6356766.0           # US76 geopotential radius, m
# geopotential base (m), base temperature (K), lapse rate (K/m)
LAYERS = [(0, 288.15, -0.0065), (11000, 216.65, 0.0), (20000, 216.65, 0.001),
          (32000, 228.65, 0.0028), (47000, 270.65, 0.0), (51000, 270.65, -0.0028),
          (71000, 214.65, -0.002)]
H_TOP = 84852.0
BOLTZMANN = 1.380649e-23
MOLECULE_DIAMETER = 3.65e-10  # US76 effective collision diameter, m
MSIS = json.loads((Path(__file__).parent / "data/nrlmsise00.json").read_text())
JOIN_KM, BLEND_TOP_KM, VACUUM_KM = 86, 100, 1500
# Boundaries used for display and events, m geometric. The physics does not depend on them.
REGIONS = [("troposphere", -5000), ("stratosphere", 11000), ("mesosphere", 48000),
           ("thermosphere", 85000), ("exosphere", 600000)]


def _base_pressures():
    out, p = [], 101325.0
    for i, (h, t, lapse) in enumerate(LAYERS):
        out.append(p)
        if i + 1 < len(LAYERS):
            p = _pressure(p, t, lapse, LAYERS[i + 1][0] - h)
    return out


def _pressure(p, t, lapse, dh):
    if lapse == 0:
        return p * math.exp(-G0 * dh / (R_AIR * t))
    return p * (t / (t + lapse * dh)) ** (G0 / (R_AIR * lapse))


BASE_P = _base_pressures()


def viscosity(t):
    return 1.458e-6 * t ** 1.5 / (t + 110.4)


def us76(z):
    """Temperature, pressure, density, speed of sound, viscosity for -5 to 86 km."""
    h = US76_R * z / (US76_R + z)
    i = max((k for k, layer in enumerate(LAYERS) if h >= layer[0]), default=0)
    hb, tb, lapse = LAYERS[i]
    t = tb + lapse * (h - hb)
    p = _pressure(BASE_P[i], tb, lapse, h - hb)
    return t, p, p / (R_AIR * t), math.sqrt(1.4 * R_AIR * t), viscosity(t)


def _bracket(grid, x):
    x = min(max(x, grid[0]), grid[-1])
    i = min(max(k for k, g in enumerate(grid) if x >= g), len(grid) - 2)
    return i, (x - grid[i]) / (grid[i + 1] - grid[i])


def upper_profile(f107=150, ap=15):
    """[altitude km, temperature, ln density, ln number density, gamma] rows from 86 km up.

    NRLMSISE-00 for the given solar activity, shifted to meet US76 exactly at 86 km. The shift
    fades out by 100 km.
    """
    (i, u), (j, v) = _bracket(MSIS["f107"], f107), _bracket(MSIS["ap"], ap)
    n = len(MSIS["ap"])
    corners = [(MSIS["profiles"][(i + a) * n + j + b], (u if a else 1 - u) * (v if b else 1 - v))
               for a in (0, 1) for b in (0, 1)]
    rows = []
    for k, z in enumerate(MSIS["altitude_km"]):
        rows.append([z, sum(w * p["temperature_K"][k] for p, w in corners),
                     sum(w * math.log(p["density_kg_m3"][k]) for p, w in corners),
                     sum(w * math.log(p["number_density_m3"][k]) for p, w in corners),
                     sum(w * p["gamma"][k] for p, w in corners)])
    t, p, rho, _, _ = us76(JOIN_KM * 1000)
    target = (t, math.log(rho), math.log(p / (BOLTZMANN * t)), 1.4)
    shift = [a - b for a, b in zip(target, rows[0][1:])]
    for row in rows:
        s = min((row[0] - JOIN_KM) / (BLEND_TOP_KM - JOIN_KM), 1)
        fade = 1 - s * s * (3 - 2 * s)
        for c in range(4):
            row[c + 1] += fade * shift[c]
    return rows


def upper_air(z, profile):
    """Temperature, pressure, density and speed of sound from 86 km up."""
    km = z / 1000
    if km >= VACUUM_KM:
        t, _, _, a = upper_air(profile[-1][0] * 1000, profile)
        return t, 0.0, 0.0, a
    i = min(max(k for k, r in enumerate(profile) if km >= r[0]), len(profile) - 2)
    a, b = profile[i], profile[i + 1]
    u = (km - a[0]) / (b[0] - a[0])      # above the table, u > 1 extends the last slope
    held = min(u, 1)
    t, gamma = (a[c] + held * (b[c] - a[c]) for c in (1, 4))
    rho, n = (math.exp(a[c] + u * (b[c] - a[c])) for c in (2, 3))
    p = n * BOLTZMANN * t
    return t, p, rho, math.sqrt(gamma * p / rho)


def sig(x, n=7):
    return float(f"{x:.{n}g}")


def atmosphere():
    alts = list(range(0, 32000, 500)) + list(range(32000, 86001, 1000))
    rows = [[z] + [sig(v) for v in us76(z)] for z in alts]
    profile = upper_profile()
    for z in (87000, 93500, 99000, 101000, 123400, 187000, 333000, 415000, 777000, 1000000, 1200000):
        t, p, rho, a = upper_air(z, profile)
        rows.append([z] + [sig(v) for v in (t, p, rho, a, viscosity(t))])
    return {
        "schema": "superior/atmosphere@1", "id": "earth_atmosphere",
        "provenance": {
            "table": "derived: US Standard Atmosphere 1976 equations to 86 km, then the upper "
                     "model at default activity",
            "upper": "derived: NRLMSISE-00 run through pymsis 0.13.0 by make_msis_table.py"},
        "gas": {"R_specific": R_AIR, "gamma": 1.4,
                "sutherland": {"beta": 1.458e-6, "S": 110.4}},
        "us76_equations": {"geopotential_radius_m": US76_R, "g0": G0, "p0_pa": 101325.0,
                           "top_geopotential_m": H_TOP,
                           "layers": [{"h_m": h, "T_K": t, "lapse_K_per_m": lapse}
                                      for h, t, lapse in LAYERS]},
        "columns": ["altitude_m", "temperature_K", "pressure_Pa", "density_kg_m3",
                    "sound_speed_m_s", "viscosity_Pa_s"],
        "table_use": "Reference values for tests. The core evaluates the models directly.",
        "table": rows,
        "regions": [{"id": r, "from_m": z} for r, z in REGIONS],
        "upper": {"model": "NRLMSISE-00 averaged over the globe, time of day and season",
                  "join_m": JOIN_KM * 1000, "blend_top_m": BLEND_TOP_KM * 1000,
                  "vacuum_above_m": VACUUM_KM * 1000, "boltzmann": BOLTZMANN,
                  "molecule_diameter_m": MOLECULE_DIAMETER,
                  "default_activity": {"f107": 150, "ap": 15},
                  "interpolation": "Linear in F10.7 and Ap, then in altitude; density and number "
                                   "density as logarithms. The profile is shifted to meet US76 at "
                                   "join_m, fading out by blend_top_m.",
                  **MSIS}}


def planets():
    mu, a, inv_f = 3.986004418e14, 6378137.0, 298.257223563
    omega = 7.292115e-5
    harmonics = {"J2": 1.08262668e-3, "J3": -2.53265649e-6, "J4": -1.61962159e-6,
                 "J5": -2.27296083e-7, "J6": 5.40681239e-7}
    real = {
        "schema": "superior/planet@1", "id": "earth",
        "display": "Earth (full-scale physics, low-detail model)", "default": True,
        "provenance": "published: WGS-84 defining constants; EGM-96 zonal harmonics",
        "model": {"glb": "models/planet/earth.glb", "scale_m": a,
                  "note": "The mesh has unit radius. Scale it by scale_m."},
        "mu_m3_s2": mu, "equatorial_radius_m": a, "inverse_flattening": inv_f,
        "rotation_rad_s": omega, "zonal_harmonics": harmonics, "g0": G0,
        "atmosphere": "environment/atmosphere.json",
        "axes": {"physics": "ECEF: x at lat 0 lon 0, y at lat 0 lon 90E, z north",
                 "gltf": "+Y north, +X lat 0 lon 0, -Z lat 0 lon 90E",
                 "ecef_to_gltf": "(x, y, z) -> (x, z, -y)"}}
    k = 0.1
    small = dict(real)
    small.update({
        "id": "earth_small", "display": "Small Earth (1/10 radius sandbox)", "default": False,
        "provenance": "derived: earth.json with radius x0.1 and mu x0.01, so surface gravity "
                      "is unchanged. Not a real planet: use it for quick orbital play only.",
        "model": {**real["model"], "scale_m": sig(a * k)},
        "mu_m3_s2": sig(mu * k * k, 10), "equatorial_radius_m": sig(a * k)})
    return real, small


def wind():
    return {
        "schema": "superior/wind@1", "id": "wind_profiles",
        "provenance": {
            "profiles": "estimated: representative mid-latitude shapes authored for SUPERIOR",
            "turbulence": "published: Dryden spectra, MIL-F-8785C low-altitude model"},
        "convention": "direction_deg is where the wind blows FROM, clockwise from north; "
                      "altitude_m is above the ground",
        "boundary_layer": {"model": "u(z) = u(top_m) * (z / top_m)^alpha below top_m",
                           "alpha": 0.143, "top_m": 300},
        "profiles": [
            {"id": "calm", "turbulence": "none",
             "altitude_m": [0, 20000], "speed_m_s": [0, 0], "direction_deg": [0, 0]},
            {"id": "light", "turbulence": "light",
             "altitude_m": [10, 300, 1500, 5000, 11000, 16000, 25000, 50000, 80000],
             "speed_m_s": [2, 3.3, 5, 9, 15, 9, 5, 20, 10],
             "direction_deg": [225, 230, 240, 255, 265, 270, 270, 270, 270]},
            {"id": "jet_stream", "turbulence": "moderate",
             "altitude_m": [10, 300, 1500, 5000, 9000, 11000, 14000, 20000, 50000, 80000],
             "speed_m_s": [6, 9.8, 14, 28, 48, 55, 38, 14, 45, 20],
             "direction_deg": [250, 255, 260, 265, 270, 270, 270, 275, 270, 270]}],
        "turbulence": {
            "model": "dryden_mil_f_8785c_low_altitude",
            "valid_altitude_m": [3, 305],
            "wind_20ft_m_s": {"none": 0, "light": 7.72, "moderate": 15.43, "severe": 23.15},
            "sigma_w": "0.1 * W20",
            "sigma_u_v": "sigma_w / (0.177 + 0.000823 h_ft)^0.4",
            "length_scale_w_ft": "h_ft",
            "length_scale_u_v_ft": "h_ft / (0.177 + 0.000823 h_ft)^1.2",
            "seeded": True}}


def surfaces():
    def s(i, mu_s, mu_d, e, stiff, note):
        return {"id": i, "friction_static": mu_s, "friction_dynamic": mu_d,
                "restitution": e, "bearing_strength_pa": stiff, "note": note}
    return {
        "schema": "superior/surfaces@1",
        "provenance": "estimated: typical engineering-handbook ranges, not measurements",
        "surfaces": [
            s("concrete", 0.6, 0.5, 0.20, 2.5e7, "Launch pad, runway"),
            s("steel_deck", 0.5, 0.4, 0.30, 2.5e8, "Barge or pad plate"),
            s("dry_lakebed", 0.55, 0.45, 0.10, 4.0e5, "Alkali playa, compacted clay"),
            s("desert_soil", 0.5, 0.4, 0.05, 2.0e5, "Loose sand and scrub"),
            s("grass", 0.45, 0.35, 0.05, 1.5e5, "Firm turf"),
            s("rock", 0.65, 0.55, 0.25, 5.0e7, "Exposed basalt or granite")],
        "water": {"id": "ocean", "density_kg_m3": 1025, "dynamic_viscosity_pa_s": 1.08e-3,
                  "drag_coefficient_flat_entry": 1.2, "note": "Treat as buoyancy plus drag"}}


def sites():
    def s(i, name, lat, lon, alt, rail, ground, prov, scenery=None):
        return {"id": i, "name": name, "latitude_deg": lat, "longitude_deg": lon,
                "altitude_m": alt, "rail_length_m": rail, "surface": ground, "provenance": prov,
                **({"scenery": scenery} if scenery else {})}
    return {"schema": "superior/sites@1", "sites": [
        s("lc_39a", "Launch Complex 39A, Florida", 28.6082, -80.6041, 3, 1.0, "coast",
          "commonly quoted coordinates, not checked against a source this time"),
        s("lc_5", "Launch Complex 5, Florida", 28.4394, -80.5733, 3, 1.0, "coast",
          "commonly quoted coordinates, not checked against a source this time"),
        s("alkali_lake", "Alkali Lake, Oregon", 42.977692, -120.028189, 1299, 9.8, "dry_lakebed",
          "published: PSAS liquid-engine-analysis, System_Definition"),
        s("spaceport_america", "Spaceport America area, New Mexico", 32.940664, -106.921705,
          1401, 9.8, "desert_soil",
          "published: PSAS LV4 trajectory start point; altitude from the PSAS LV3.1 simulation"),
        s("cliff_coast", "Cliff coast (invented)", 39.6, 142.0, 35, 9.8, "coast",
          "estimated: not a real launch site; a mid-latitude east-facing coast with invented scenery", "cliffs"),
        s("sea_level_test", "Sea-level reference pad", 0.0, 0.0, 0, 9.8, "concrete",
          "estimated: synthetic site for regression tests")]}


def terrain(n=65, size=2000.0, seed=31):
    """Gently rolling desert basin with a flat pad area and a low rim."""
    rng = np.random.Generator(np.random.PCG64(seed))
    ax = np.linspace(-size / 2, size / 2, n)
    x, z = np.meshgrid(ax, ax, indexing="ij")
    h = np.zeros_like(x)
    for octave in range(5):
        for _ in range(4):
            a, ph = rng.uniform(0, 2 * np.pi, 2)
            k = 2 * np.pi * 2 ** octave / 1600
            h += 5.0 / 1.9 ** octave * np.sin(k * (np.cos(a) * x + np.sin(a) * z) + ph)
    r = np.hypot(x, z)
    s = np.clip((r - 90) / 260, 0, 1)
    s = s * s * (3 - 2 * s)
    rim = np.clip((r - 550) / 650, 0, 1) ** 2 * 110
    return ax, np.round((s * (h + rim)).astype("<f4"), 3)
