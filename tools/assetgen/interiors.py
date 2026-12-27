"""What is inside each part, at real size. One model per part, one named piece per thing, so the app can
cut a rocket open and say what each piece is. Pieces share the part's own axes: aft face at y = 0.

Tank sizes come from realparts.T and BASE, the same numbers the weights and the flights use. Where the
other sizes come from, and which are estimates, is in docs/ROCKET_INTERIOR.txt.
The solid propellant is drawn as a plain hollow cylinder on purpose: no real propellant shapes here.
"""
import math

import numpy as np

import realparts as rp
from cabins import CABINS
from insideshapes import ball_volume, bottle, cut, pipe, sphere, spot
from meshlib import Mesh, box, cylinder, lathe, rot_y, strut, tube

IN, FT3 = 0.0254, 0.0283168
SKIN = 0.985  # tank walls are drawn just inside the outer skin


def dome_y(r, dome, at):
    """How far a dome bulges at this distance from the axis."""
    return dome * math.sqrt(max(0.0, 1 - (at / r) ** 2))


def shell(r, base, h, dome, low=True, high=True, mat="tank_inside", seg=64):
    a = np.linspace(0, math.pi / 2, 12)
    pts = [(r * math.sin(t), base - dome * math.cos(t)) for t in a] if low else [(r, base)]
    top = [(r * math.sin(t), base + h + dome * math.cos(t)) for t in a[::-1]] if high else [(r, base + h)]
    pts += top
    return cut(lathe(Mesh(), mat, [p for i, p in enumerate(pts) if i == 0 or p != pts[i - 1]], seg))


def baffles(r, heights, width, mat="tank_inside", dome=None):
    """Flat rings around the wall that stop the liquid sloshing. dome: (middle height, dome height)."""
    m = Mesh()
    for y in heights:
        out = r if dome is None else r * math.sqrt(max(0.0, 1 - ((y - dome[0]) / dome[1]) ** 2))
        tube(m, mat, out * 0.995, out - width, y - 0.012, y + 0.012, 40)
        tube(m, mat, out - width, out - width - 0.015, y - 0.05, y + 0.05, 40)
    return cut(m)


def cross(size, y0, y1, at=(0, 0, 0), mat="tank_inside"):
    """Two crossed plates over an outlet: they stop the liquid spinning as it drains."""
    m = Mesh()
    for turn in (0, math.pi / 2):
        box(m, mat, (at[0], (y0 + y1) / 2, at[2]), (2 * size, y1 - y0, 0.015), rot_y(turn))
    return m


def frames(r0, r1, length, count, depth, mat="primer_green"):
    """Ring frames that keep a skirt round."""
    m = Mesh()
    for i in range(count):
        y = length * (i + 1) / (count + 1)
        r = (r0 + (r1 - r0) * y / length) * SKIN
        tube(m, mat, r, r - depth, y - 0.02, y + 0.02, 40)
        tube(m, mat, r - depth, r - depth - 0.02, y - 0.06, y + 0.06, 40)
    return cut(m)


def boxes(places, mat="box_grey"):
    """Equipment on the wall. places: (radius, angle, height, (depth, height, width))."""
    m = Mesh()
    for radius, angle, y, size in places:
        box(m, mat, spot(radius - size[0] / 2, angle, y), size, rot_y(-angle))
    return cut(m)


def liquid_tank(key, baffle_heights=(), width=0.3, mat="tank_inside"):
    r, h, dome, domes = rp.T[key]
    base = rp.BASE[key]
    if key in rp.BAFFLES:
        baffle_heights, width, _ = rp.BAFFLES[key]
    parts = [("tank wall", shell(r * SKIN, base, h, dome, low=bool(domes), mat=mat))]
    if len(baffle_heights):
        parts.append(("slosh baffles", baffles(r * SKIN, baffle_heights, width)))
    return parts


def shared_ox_tank(key, gap, baffle_heights=(), width=0.3):
    """Flat round oxygen tank. Its top is the double wall shared with the hydrogen above."""
    r, h, dome, _ = rp.T[key]
    r, base = r * SKIN, rp.BASE[key]
    if key in rp.BAFFLES:
        baffle_heights, width, _ = rp.BAFFLES[key]
    top = shell(r, base, h, dome, low=False, mat="tank_inside")
    top.merge(shell(r - 0.02, base, h, dome - gap, low=False, mat="insulation"))
    lower = lathe(Mesh(), "tank_inside", [(r * math.sin(t), base - dome * math.cos(t)) for t in np.linspace(0, math.pi / 2, 12)], 64)
    cut(lower)
    return [("shared bulkhead: two metal domes with insulation between", top), ("oxygen tank", lower),
            ("slosh baffles", baffles(r, baffle_heights, width, dome=(base, dome))),
            ("anti-swirl plates", cross(0.16 * r, base - dome + 0.03, base - dome + 0.12 * r))]


def gauge(y0, y1, at=(0, 0, 0)):
    """Tall probe that measures how much liquid is left."""
    return Mesh().merge(lathe(Mesh(), "engine_metal", [(0.05, y0), (0.05, y1), (0, y1)], 16), at)


# ---- Saturn V ----

LINES = [None] + [math.pi / 4 + 0.21 + k * math.pi / 2 for k in range(4)]  # first one runs down the middle
LINE_R, LOX_BORE = 2.4, 17 * IN / 2


def line_at(k, y):
    return np.array([0.0, y, 0.0]) if LINES[k] is None else spot(LINE_R, LINES[k], y)


def sic_dome(radius):
    r, _, dome, _ = rp.T["sic_ox"]
    return dome_y(r * SKIN, dome, radius)


def sic_oxygen():
    r, h, dome, _ = rp.T["sic_ox"]
    tall = 31 * FT3 / (math.pi * 0.28 ** 2) + 2 * 0.28 / 3  # 31 cubic feet each
    helium = Mesh()
    for k in range(4):
        bottle(0.28, 3.2, 3.2 + tall, spot(3.95, (k + 0.5) * math.pi / 2), m=helium)
    kit = boxes([(r * SKIN - .05, a, 14.2, (.35, .7, .6)) for a in (0.9, 1.5, 2.6, 4.2, 5.4)])
    return [*liquid_tank("sic_ox", np.arange(0.4, h, 0.95), 0.5), ("helium bottles", cut(helium)),
            ("anti-swirl plates", cross(1.5, -dome + 0.05, -dome + 1.5)),
            ("forward skirt frames", cut(Mesh().merge(frames(r, r, 2.87, 3, 0.18), (0, h, 0)))),
            ("electronics", kit)]


def sic_between():
    L, m = 6.65, Mesh()
    for k in range(5):
        d = sic_dome(0 if k == 0 else LINE_R)
        pipe([line_at(k, L - d), line_at(k, d)], LOX_BORE, m=m, seg=20)
    return [("ring frames", frames(rp.SATURN, rp.SATURN, L, 6, 0.22)), ("oxygen lines to the engines", m)]


def sic_kerosene():
    h = rp.T["sic_fuel"][1]
    tunnels, lines = Mesh(), Mesh()
    for k in range(5):
        d = sic_dome(0 if k == 0 else LINE_R)
        pipe([line_at(k, h + d), line_at(k, -d)], 25 * IN / 2, "tank_inside", tunnels, 20)
        pipe([line_at(k, h + d), line_at(k, -d)], LOX_BORE, m=lines, seg=20)
    return [*liquid_tank("sic_fuel", np.arange(0.35, h, 0.9), 0.5), ("tunnels that keep the cold oxygen lines off the kerosene", cut(tunnels)),
            ("oxygen lines", lines)]


def sic_engines():
    top, engines = 13.74, rp.bs.ring_of(4, 4.62, True)
    lox, fuel, beams = Mesh(), Mesh(), Mesh()
    for k, (x, z) in enumerate(engines):
        turn = 0.0 if k == 0 else math.atan2(z, x)
        near = spot(0.55, 0.96) if k == 0 else spot(3.9, turn + 0.14)
        d = sic_dome(0 if k == 0 else LINE_R)
        pipe([line_at(k, top - d), line_at(k, 9.6), near + [0, 8.4, 0], near + [0, 5.9, 0]], LOX_BORE, m=lox, seg=16, bend=0.8)
        for s in (-1, 1):
            start = spot(1.5, 0.3 + s * 1.2) if k == 0 else spot(3.7, turn + s * 0.24)
            end = spot(0.7, 0.3 + s * 1.5 - 2.4) if k == 0 else spot(4.35, turn + s * 0.17)
            pipe([start + [0, top - sic_dome(np.hypot(start[0], start[2])), 0], start + [0, 9.2, 0], end + [0, 8.2, 0], end + [0, 5.9, 0]],
                 12 * IN / 2, m=fuel, bend=0.6)
    for k in (0, 1):
        box(beams, "primer_green", (0, 7.15, 0), (2 * 4.85, 1.7, 0.06), rot_y(-math.pi / 4 + k * math.pi / 2))
        for y in (6.3, 8.0):
            box(beams, "primer_green", (0, y, 0), (2 * 4.85, 0.08, 0.5), rot_y(-math.pi / 4 + k * math.pi / 2))
    return [("cross beams that carry the engines", beams), ("oxygen lines", lox), ("kerosene lines", fuel),
            ("ring frames", cut(Mesh().merge(frames(rp.SATURN, rp.SATURN, 7.7, 6, 0.25), (0, 6.0, 0))))]


def sii_hydrogen():
    r, h, dome, _ = rp.T["sii_fuel"]
    return [*liquid_tank("sii_fuel"), ("level gauge", gauge(3.6, h + 0.2 + dome * 0.96)),
            ("electronics", boxes([(r * SKIN - .05, a, 15.0, (.35, .7, .7)) for a in (0.4, 1.0, 2.1, 3.0, 4.4, 5.3)]))]


def sii_engines():
    """Oxygen leaves by one sump in the middle, hydrogen by one line per engine around the side."""
    lox, lh2 = Mesh(), Mesh()
    lathe(lox, "stainless_304", [(0, -0.75), (0.3, -0.7), (0.4, -0.35), (0.4, -0.1)], 28)
    for k, (x, z) in enumerate(rp.bs.ring_of(4, 2.67, True)):
        a = math.atan2(z, x)
        if k:
            pipe([(0.35 * math.cos(a), -0.45, 0.35 * math.sin(a)), spot(1.9, a, -0.3), spot(2.35, a + .1, -0.62)], 8 * IN / 2, m=lox)
        out = a if k else 0.0
        pipe([spot(4.72, out + 0.35, 1.25), spot(4.72, out + 0.35, 0.75), spot(3.3 if k else 1.0, out + 0.25, -0.1),
              spot(3.0 if k else 0.5, out + 0.15, -0.62)], 8 * IN / 2, "insulation", lh2)
    return [("oxygen sump and lines", lox), ("insulated hydrogen lines", lh2)]


def sivb_hydrogen():
    r, h, dome, _ = rp.T["sivb_fuel"]
    size, cold = ball_volume(3.5 * FT3), Mesh()
    for k in range(9):  # beside the cable tunnel
        sphere(size, spot(r * SKIN - 0.05 - size, 0.3 + (k % 3 - 1) * 0.24, 2.6 + 0.75 * (k // 3)), m=cold)
    return [*liquid_tank("sivb_fuel", mat="insulation"), ("cold helium bottles", cold),
            ("level gauge", gauge(2.0, 0.2 + h + dome * 0.95)),
            ("electronics", boxes([(r * SKIN - .03, a, 8.9, (.3, .5, .6)) for a in np.arange(0.2, 6.2, 0.75)]))]


def sivb_engine():
    size, warm = ball_volume(4.5 * FT3), Mesh()
    cone = lambda y: 3.3 * (0.4 + 0.57 * (y + 0.1) / 0.868)  # the thrust cone in the outside model
    for k in range(8):
        a = 2 * math.pi * k / 8 + 0.2
        sphere(size, spot(cone(0.15) + size * 0.75, a, 0.15 - size * 0.75), m=warm)
    lines = pipe([(0, 0.6, 0), (0, -0.05, 0), (0.45, -0.35, 0), (0.5, -0.8, 0)], 0.115)
    pipe([spot(3.0, 2.4, 0.85), spot(3.0, 2.4, 0.6), spot(1.2, 2.6, -0.25), spot(0.5, 2.9, -0.8)], 0.115, "insulation", lines)
    return [("helium bottles", warm), ("oxygen and hydrogen lines", lines)]


def instrument_unit():
    """24 places, 15 degrees each. The numbers are the real place numbers."""
    r = rp.SIVB * SKIN - 0.06
    plates, kit, names = Mesh(), Mesh(), {}
    for k in range(24):
        a = 2 * math.pi * k / 24
        if k + 1 in (21, 13):  # the platform stands free; the umbilical and door
            continue
        box(plates, "bare_metal", spot(r - 0.03, a, 0.455), (0.05, 30 * IN, 30 * IN), rot_y(-a))
        if k + 1 not in (19, 16):
            deep = 0.16 + 0.11 * ((k * 7) % 4) / 3
            tall = 0.28 + 0.3 * ((k * 5) % 3) / 2
            box(kit, "box_grey" if k % 3 else "box_black", spot(r - 0.06 - deep / 2, a, 0.455), (deep, tall, 0.52), rot_y(-a))
    at = lambda n: 2 * math.pi * (n - 1) / 24
    names["digital computer"] = box(Mesh(), "box_grey", spot(r - 0.06 - 5.25 * IN, at(19), 0.455), (10.5 * IN, 12.5 * IN, 29.5 * IN), rot_y(-at(19)))
    names["flight control computer"] = box(Mesh(), "box_black", spot(r - 0.2, at(16), 0.455), (0.28, 0.45, 0.6), rot_y(-at(16)))
    gyro = sphere(0.27, spot(r - 0.36, at(21), 0.5), "bare_metal")
    box(gyro, "primer_green", spot(r - 0.2, at(21), 0.14), (0.4, 0.05, 0.6), rot_y(-at(21)))
    return [("cooling plates", cut(plates)), ("electronics", cut(kit)), *names.items(), ("gyro platform that knows which way is up", gyro)]


def service_module():
    """Six sectors around a central tunnel: empty 50, oxidizer 70 and 60, power 50, fuel 70 and 60 degrees."""
    r, hub, L = rp.APOLLO * SKIN, 22 * IN, 4.6
    edges = np.radians(np.cumsum([0, 50, 70, 60, 50, 70, 60]))
    middle = [(a + b) / 2 for a, b in zip(edges, edges[1:])]
    beams = lathe(Mesh(), "primer_green", [(hub, 0.08), (hub, 4.15)], 40)
    for a in edges[:-1]:
        box(beams, "primer_green", spot((r + hub) / 2, a, 2.1), (r - hub, 4.05, 0.05), rot_y(-a))
    out = [("radial beams", beams)]
    for name, sectors, mat in (("oxidizer", (1, 2), "titanium_grey"), ("fuel", (4, 5), "titanium_warm")):
        for s, (rad, tall), which, at in zip(sectors, rp.SPS_TANKS, ("sump", "storage"), (1.235, 1.255)):
            out.append((f"{name} {which} tank", bottle(rad, 0.12, 0.12 + tall, spot(at, middle[s]), mat)))
    helium = Mesh()
    for y in (1.35, 2.55):
        sphere(20 * IN, (0, y, 0), m=helium)
    a = middle[3]
    side = np.array([-math.sin(a), 0, math.cos(a)])
    cells, oxygen, hydrogen = Mesh(), Mesh(), Mesh()
    for at, off in ((1.56, 0.30), (1.56, -0.30), (1.03, 0.0)):
        p = spot(at, a) + side * off
        bottle(11 * IN, 2.95, 2.95 + 44 * IN, p, "bare_metal", 0.12, cells)
        cylinder_at(cells, "copper", 0.12, 2.95 + 44 * IN - 0.02, 2.95 + 44 * IN + 0.06, p)
    for off in (0.345, -0.345):
        sphere(26.55 * IN / 2, spot(1.5, a, 2.5) + side * off, "nickel_alloy", oxygen)
    for y in (0.72, 1.6):
        sphere(31.8 * IN / 2, spot(1.42, a, y), m=hydrogen)
    out += [("helium bottles", helium), ("fuel cells: they make the electricity and water", cells),
            ("oxygen for breathing and power", oxygen), ("hydrogen for power", hydrogen)]
    decks = Mesh()
    for y in (0.05, 4.18):
        tube(decks, "bare_metal", r, hub, y, y + 0.04, 48)
    return out + [("bulkheads", decks)]


def cylinder_at(m, mat, r, y0, y1, at, seg=20):
    return m.merge(cylinder(Mesh(), mat, r, y0, y1, seg), at)


def lander_adapter():
    """Four arms hold the folded lunar module by the corners where its legs begin."""
    arms = Mesh()
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        wall = (3.3 + (1.955 - 3.3) * 2.35 / 8.53) * SKIN
        for s in (-1, 1):
            strut(arms, "bare_metal", spot(wall, a + s * 0.16, 2.35), spot(2.15, a, 2.3), 0.05, 10)
    legs = Mesh()
    for k in range(4):
        a = k * math.pi / 2
        strut(legs, "gold_foil", spot(2.42, a, 2.5), spot(2.62, a, 0.3), 0.07, 12)
        for s in (-1, 1):
            strut(legs, "bare_metal", spot(2.0, a + s * 0.3, 2.3), spot(2.56, a, 1.0), 0.04, 8)
        cylinder_at(legs, "gold_foil", 0.47, 0.2, 0.3, spot(2.68, a), 28)
    return [("ring frames", frames(rp.SIVB, rp.APOLLO, 8.53, 7, 0.09)), ("arms that hold the lunar module", arms), ("folded landing legs", legs)]


# ---- Redstone ----

def redstone_instruments():
    r, L = rp.REDSTONE * SKIN, 3.24
    shelf = Mesh()
    for y in (0.95, 1.75, 2.45):
        cylinder(shelf, "primer_green", r, y, y + 0.02, 48)
    kit = Mesh()
    for a, y, size in ((0.3, 1.2, (.45, .42, .6)), (2.2, 1.17, (.4, .38, .5)), (4.3, 1.25, (.42, .55, .55)),
                       (1.1, 1.98, (.4, .4, .6)), (3.2, 1.95, (.45, .34, .5)), (5.2, 2.0, (.4, .44, .5))):
        box(kit, "box_grey" if y < 1.5 else "box_black", spot(0.52, a, y), size, rot_y(-a))
    gyros = Mesh()
    for k in range(3):
        cylinder_at(gyros, "bare_metal", 0.09, 0.97, 1.2, spot(0.16, k * 2.094))
    lead = tube(Mesh(), "engine_metal", r * 0.96, r * 0.96 - 0.09, 2.62, 2.72, 48)
    return [("shelves", shelf), ("electronics and batteries", kit), ("autopilot gyros", gyros), ("ballast ring", lead),
            ("ring frames", frames(rp.REDSTONE, rp.REDSTONE, L, 7, 0.05))]


def redstone_fuel():
    h = rp.T["redstone_fuel"][1]
    return [*liquid_tank("redstone_fuel", 0.48 + np.arange(0.5, h, 0.75), 0.1), ("anti-swirl plates", cross(0.25, 0.06, 0.4))]


def redstone_oxygen():
    r, h, dome, _ = rp.T["redstone_ox"]
    line = pipe([(0, 5.1 + 0.03, 0), (0, 0.08 - dome, 0)], 0.125)
    return [*liquid_tank("redstone_ox", 0.08 + np.arange(0.5, h, 0.75), 0.1), ("alcohol line through the middle", line)]


def redstone_tail():
    r, spheres = rp.REDSTONE * SKIN, Mesh()
    for k in range(7):
        sphere(0.17, spot(0.66, 2 * math.pi * k / 7, 3.0), m=spheres)
    peroxide = sphere(ball_volume(76 * 3.78541e-3), (-0.42, 2.36, 0.05), "bare_metal")
    sphere(ball_volume(13 * 3.78541e-3), (0.1, 2.34, -0.56), "bare_metal", peroxide)
    turbine = Mesh()
    for y0, y1, rad in ((2.12, 2.26, 0.2), (2.26, 2.44, 0.1), (2.44, 2.56, 0.18), (2.56, 2.72, 0.13)):
        cylinder_at(turbine, "engine_metal", rad, y0, y1, (0.38, 0, 0.2), 28)
    lines = pipe([(0, 3.65 - 0.37, 0), (0, 3.05, 0), (0.3, 2.85, 0.15), (0.38, 2.65, 0.2)], 0.09)
    pipe([(0.38, 2.15, 0.2), (0.38, 1.98, 0.2), (0.1, 1.93, 0.05), (0, 1.8, 0)], 0.08, m=lines, bend=0.1)
    pipe([(-0.42, 1.98, 0.05), (-0.2, 1.95, 0.35), (0.25, 2.2, 0.35)], 0.025, m=lines, bend=0.1)
    vanes = Mesh()
    for k in range(4):
        box(vanes, "graphite", spot(0.42, k * math.pi / 2, 0.12), (0.24, 0.2, 0.03), rot_y(-k * math.pi / 2))
    return [("air bottles", spheres), ("peroxide tanks: steam from these drives the pump", peroxide), ("turbine and pumps", turbine),
            ("feed lines", lines), ("steering vanes in the exhaust", vanes)]


# ---- Shuttle ----

def et_hydrogen():
    r, h, dome, _ = rp.T["et_fuel"]
    base = rp.BASE["et_fuel"]
    siphon = lathe(Mesh(), "stainless_304", [(0.216, base - dome), (0.216, base - dome + 0.5), (0.5, base - dome + 0.75), (0.5, base - dome + 0.8)], 28)
    return [*liquid_tank("et_fuel"), ("ring frames", baffles(r * SKIN, np.arange(base + 1.4, base + h, 2.9), 0.14)),
            ("anti-swirl plates", cross(1.1, base - dome + 0.85, base - dome + 1.5)), ("drain", siphon)]


def et_oxygen():
    r, h, dome, _ = rp.T["et_ox"]
    return [*liquid_tank("et_ox"), ("anti-swirl plates", cross(0.9, -dome + 0.05, -dome + 0.7))]


def et_between():
    r, L = rp.SHUTTLE, 6.86
    beam = box(Mesh(), "bare_metal", (0, L / 2, 0), (2 * r * SKIN, 0.8, 0.55), rot_y(math.pi / 2 - 0.4))
    lox = pipe([(0, L - 2.97, 0), (0, 3.55, 0), spot(1.4, 0.4, 3.1), spot(r * SKIN, 0.4, 3.0)], 17 * IN / 2, seg=20, bend=0.3)
    return [("ring frames", frames(r, r, L, 5, 0.3)), ("cross beam", beam), ("oxygen line", lox)]


def rs25_bay():
    r, lines, fuel = rp.SHUTTLE * SKIN, Mesh(), Mesh()
    pipe([spot(r - .3, 0.4, 6.6), spot(r - .3, 0.4, 5.6), (0, 5.2, 0)], 17 * IN / 2, m=lines, seg=18)
    pipe([(0, 6.6 + 0.13, 0), (0, 5.95, 0)], 17 * IN / 2, "insulation", fuel, 18)
    for x, z in rp.bs.ring_of(4, 2.3):
        a = math.atan2(z, x)
        pipe([(0, 5.2, 0), spot(1.5, a + .12, 5.0), spot(2.2, a + .12, 4.3)], 0.15, m=lines)
        pipe([(0, 5.95, 0), spot(1.4, a - .12, 5.75), spot(2.25, a - .12, 4.3)], 0.15, "insulation", fuel)
    beams = Mesh()
    for k in (0, 1):
        box(beams, "primer_green", (0, 4.55, 0), (2 * r * 0.98, 0.7, 0.08), rot_y(math.pi / 4 + k * math.pi / 2))
    return [("engine beams", beams), ("oxygen lines", lines), ("insulated hydrogen lines", fuel)]


def half_tube(m, mat, r_out, r_in, y0, y1, seg=32):
    """The far half of a thick tube, closed where it was cut, so the thickness shows."""
    a = np.linspace(math.pi, 2 * math.pi, seg + 1)
    c, s = np.cos(a), np.sin(a)
    at = lambda r, y: np.stack([r * c, np.full_like(c, y), r * s], 1)
    for r, sign in ((r_out, 1), (r_in, -1)):
        lo, hi, n = at(r, y0), at(r, y1), at(sign, 0)
        m.add(mat, np.concatenate([np.stack([lo[:-1], hi[:-1], hi[1:]], 1), np.stack([lo[:-1], hi[1:], lo[1:]], 1)]),
              np.concatenate([np.stack([n[:-1], n[:-1], n[1:]], 1), np.stack([n[:-1], n[1:], n[1:]], 1)]))
    for y, up in ((y0, -1.0), (y1, 1.0)):
        p, q = at(r_out, y), at(r_in, y)
        t = np.concatenate([np.stack([p[:-1], q[:-1], q[1:]], 1), np.stack([p[:-1], q[1:], p[1:]], 1)])
        m.add(mat, t, np.broadcast_to([0, up, 0], t.shape))
    for x in (-1, 1):
        box(m, mat, (x * (r_out + r_in) / 2, (y0 + y1) / 2, -0.005), (r_out - r_in, y1 - y0, 0.01))
    return m


def solid_booster():
    """Four segments. The hole down the middle has just the width that leaves the published 499 t."""
    r, y0, long = rp.BOOSTER - 0.05, 2.5, 35.5
    share, gap = np.array([33, 27, 27, 31.5]) / 118.5, 0.06
    area = 499000 / rp.w.DENSITY["solid_propellant"] / (long - 4 * gap)
    hole = math.sqrt(r * r - area / math.pi)
    fill, joints, y = Mesh(), Mesh(), y0
    for s in share:
        half_tube(fill, "solid_propellant", r, hole, y, y + s * long - gap)
        y += s * long
        if y < y0 + long - 1:
            tube(joints, "bare_metal", rp.BOOSTER * 0.995, rp.BOOSTER - 0.045, y - 0.16, y + 0.1, 48)
    lighter = lathe(Mesh(), "engine_metal", [(0, y0 + long - 1.0), (0.2, y0 + long - 0.95), (0.25, y0 + long), (0.5, y0 + long + 0.05), (0, y0 + long + 0.12)], 24)
    return [("solid propellant, drawn as a plain tube", fill), ("joints between segments", cut(joints)), ("igniter", lighter)]


# ---- upper stages ----

def centaur_hydrogen():
    r, h, dome, _ = rp.T["centaur_fuel"]
    return [*liquid_tank("centaur_fuel"), ("level gauge", gauge(1.35, 0.2 + h + dome * 0.9)),
            ("electronics", boxes([(r * SKIN - .02, a, 5.75, (.14, .3, .4)) for a in (0.5, 1.6, 2.7, 3.9, 5.1)]))]


def rl10_bay():
    lines = pipe([(0.12, 0.85, 0), (0.12, 0.35, 0), (0.25, 0.05, 0)], 0.055, bend=0.1)
    pipe([spot(1.35, 2.5, 0.68), spot(1.35, 2.5, 0.52), spot(0.4, 2.8, 0.2), spot(0.25, 3.1, 0.02)], 0.06, "insulation", lines, bend=0.15)
    bottles = Mesh()
    for a in (0.7, 1.5, 4.2):
        sphere(0.21, spot(1.22, a, 0.42), m=bottles)
    return [("feed lines", lines), ("helium and steering fuel bottles", bottles)]


def storable_tanks():
    ox, fuel, helium = Mesh(), Mesh(), Mesh()
    for k in range(8):
        bottle(0.42, 0.17, 0.17 + 0.507 + 0.76, spot(1.0975, k * math.pi / 4), "titanium_warm" if k % 2 else "titanium_grey", 0.38, fuel if k % 2 else ox)
    for y in (0.45, 1.13):
        sphere(0.32, (0, y, 0), "bare_metal", helium)
    return [("oxidizer tanks", ox), ("fuel tanks", fuel), ("helium bottles", helium)]


def small_mount():
    return [("feed lines", pipe([(0.35, 0.5, 0), (0.35, 0.2, 0), (0.08, 0.05, 0)], 0.03, m=pipe([(-0.35, 0.5, 0), (-0.35, 0.2, 0), (-0.08, 0.05, 0)], 0.03, bend=0.1), bend=0.1))]


def ion_bay():
    xenon = sphere(ball_volume(80 / rp.w.DENSITY["xenon"]), (0.45, 0.33, 0))
    power = box(Mesh(), "box_grey", (-0.45, 0.25, 0), (0.5, 0.22, 0.7))
    return [("xenon tank", xenon), ("power unit", power)]


def agena():
    r = rp.AGENA * 0.93
    area, dome = math.pi * rp.AGENA ** 2, 0.3
    ox, fuel = 2.95 / area - 0.4, 2.0 / area - 0.4
    low, mid = 1.5, 1.5 + ox + 0.02
    kit = Mesh()
    for k in range(6):
        box(kit, "box_grey" if k % 2 else "box_black", spot(0.48, k * math.pi / 3, 5.65), (0.3, 0.55, 0.36), rot_y(-k * math.pi / 3))
    line = pipe([(0.2, low - 0.28, 0), (0.2, 0.95, 0), (0.05, 0.7, 0)], 0.05, bend=0.1)
    return [("oxidizer tank", shell(r, low, ox, dome, seg=40)), ("fuel tank, sharing the wall below it", shell(r, mid, fuel, dome, low=False, seg=40)),
            ("electronics and batteries", kit), ("helium bottle", sphere(0.2, (0.42, 0.95, 0.2))), ("feed lines", line)]


# ---- small rockets ----

def small(pid, L):
    """Insides of the 0.3 m wide kit."""
    r = 0.13
    kit = lambda *b: [box(Mesh(), mat, at, size) for mat, at, size in b]
    board = box(Mesh(), "fiberglass_panel", (0, L / 2, 0), (0.2, L * 0.86, 0.006))
    if pid == "avionics_bay":
        computer, battery = kit(("box_black", (0.03, L * .62, 0.03), (0.1, 0.07, 0.045)), ("box_grey", (0, L * .24, 0.035), (0.13, 0.07, 0.06)))
        box(computer, "box_grey", (-0.05, L * .6, -0.03), (0.07, 0.1, 0.045))
        return [("mounting board", board), ("flight computer and radios", computer), ("battery", battery)]
    if pid == "nose_von_karman":
        camera = cylinder(Mesh(), "box_black", 0.035, 0.26, 0.34, 20)
        antenna = strut(Mesh(), "copper", (0, 0.4, 0), (0, 0.95, 0), 0.006)
        return [("camera", camera), ("antenna", antenna), ("bulkhead", cylinder(Mesh(), "bare_metal", r, 0.2, 0.206, 40))]
    if pid == "payload_bay":
        return [("shelf", cylinder(Mesh(), "bare_metal", 0.135, 0.12, 0.123, 40)), ("experiment", kit(("box_grey", (0, 0.24, 0), (0.16, 0.23, 0.12)))[0])]
    if pid == "recovery_bay":
        plates = Mesh()
        for y in (0.03, L - 0.04):
            cylinder(plates, "bare_metal", 0.135, y, y + 0.006, 40)
        lines = Mesh()
        for k in range(5):
            tube(lines, "kevlar_cord", 0.09, 0.075, 0.42 + 0.018 * k, 0.432 + 0.018 * k, 24)
        return [("main parachute, packed", bottle(0.115, 0.05, 0.4, mat="ripstop_nylon", dome=0.04)), ("lines", lines),
                ("small first parachute, packed", bottle(0.09, 0.54, 0.7, mat="ripstop_white", dome=0.03)), ("bulkheads", plates)]
    if pid == "rcs_module":
        return [("gas bottle", bottle(0.055, 0.01, 0.142, mat="titanium_grey"))]
    if pid in ("tank_fuel", "tank_oxidizer"):
        return [("anti-swirl plates", cross(0.05, 0.03, 0.12)), ("slosh baffles", baffles(0.14, np.arange(0.3, L - 0.2, 0.3), 0.025))]
    if pid == "engine_liquid":
        drive = Mesh()
        for s in (-1, 1):
            cylinder_at(drive, "box_black", 0.03, 0.665, 0.76, (0.085 * s, 0, 0))
        return [("electric pump motors", drive), ("batteries", kit(("box_grey", (0, 0.9, 0), (0.17, 0.16, 0.14)))[0])]
    if pid == "engine_electric":
        return [("power unit", kit(("box_grey", (0, 0.095, 0.06), (0.12, 0.03, 0.05)))[0])]
    return []


def hollow(count, depth):
    def make(part):
        lo, hi = part["attach_nodes"][1]["size_m"] / 2, part["attach_nodes"][0]["size_m"] / 2
        return [("ring frames", frames(lo, hi, part["length_m"], count, depth))]
    return make


INSIDE = {
    "sic_tank_oxidizer": sic_oxygen, "sic_intertank": sic_between, "sic_tank_fuel": sic_kerosene, "engine_f1_cluster": sic_engines,
    "sii_tank_fuel": sii_hydrogen, "sii_tank_oxidizer": lambda: shared_ox_tank("sii_ox", 0.1, (0.2, 0.9, 1.6), 0.5),
    "engine_j2_cluster": sii_engines, "sivb_tank_fuel": sivb_hydrogen,
    "sivb_tank_oxidizer": lambda: shared_ox_tank("sivb_ox", 0.045), "engine_j2": sivb_engine,
    "saturn_instrument_unit": instrument_unit, "service_module": service_module, "adapter_apollo_lander": lander_adapter,
    "redstone_instruments": redstone_instruments, "redstone_tank_fuel": redstone_fuel, "redstone_tank_oxidizer": redstone_oxygen,
    "engine_a7": redstone_tail, "et_tank_fuel": et_hydrogen, "et_tank_oxidizer": et_oxygen, "et_intertank": et_between,
    "engine_rs25_cluster": rs25_bay, "booster_srb": solid_booster, "centaur_tank_fuel": centaur_hydrogen,
    "centaur_tank_oxidizer": lambda: shared_ox_tank("centaur_ox", 0.03), "engine_rl10": rl10_bay,
    "tank_storable": storable_tanks, "engine_lmde": small_mount, "engine_oms": small_mount, "engine_nstar": ion_bay, "stage_agena": agena,
}
HOLLOW = {"interstage_sii": hollow(6, 0.2), "interstage_sivb": hollow(6, 0.16), "adapter_apollo": hollow(7, 0.09)}


def inside(part):
    """Named pieces inside this part, or an empty list if it is solid or bare."""
    pid = part["id"]
    if pid in INSIDE:
        found = INSIDE[pid]()
    elif pid in CABINS:
        found = CABINS[pid]()
    elif pid in HOLLOW or pid.startswith("adapter_"):
        found = HOLLOW.get(pid, hollow(max(2, round(part["length_m"])), 0.07))(part)
    else:
        found = small(pid, part["length_m"])
    return [(name, m) for name, m in found if m.groups]
