"""SUPERIOR's own capsules, stages and launch buildings. All shapes are invented here.

House colours: white hull, two slate stripes from top to bottom, one thin orange ring per part, and the
name down the side of the big tanks.
"""
import math

import numpy as np

import bigshapes as bs
from bigshapes import SEG, bell_nozzle, end_plate, heat_shield, patch, quads, ring, section
from insideshapes import sphere
from meshlib import Mesh, box, cylinder, lathe, rot_y, strut, tube

WHITE, SLATE, ORANGE = "tank_white", "tank_slate", "painted_orange"
LETTERS = {"S": "01111 10000 10000 01110 00001 00001 11110", "U": "10001 10001 10001 10001 10001 10001 01110",
           "P": "11110 10001 10001 11110 10000 10000 10000", "E": "11111 10000 10000 11110 10000 10000 11111",
           "R": "11110 10001 10001 11110 10100 10010 10001", "I": "111 010 010 010 010 010 111",
           "O": "01110 10001 10001 10001 10001 10001 01110"}


def letter_boxes(word, high):
    """Upright letters one below the other: (left, right, low, high) of each stroke, from the middle of the first line."""
    dot, y = high / 7, 0.0
    for c in word:
        rows = LETTERS[c].split()
        for row in rows:
            x = 0
            while x < len(row):
                n = len(row[x:]) - len(row[x:].lstrip("1"))
                if n:
                    yield (x - len(row) / 2) * dot, (x + n - len(row) / 2) * dot, y - dot, y
                x += n or 1
            y -= dot
        y -= 2 * dot


def name_down(m, r, top, high, mat=SLATE, word="SUPERIOR"):
    """The name on both sides of a round hull."""
    for a in (math.pi / 2, 3 * math.pi / 2):
        for x0, x1, y0, y1 in letter_boxes(word, high):
            patch(m, mat, r * 1.004, r * 1.004, top + y0, top + y1, a - x1 / r, a - x0 / r)
    return m


def stripes(white=WHITE, slate=SLATE):
    """Colours round the hull: two stripes on opposite sides."""
    return ([slate] + [white] * 5) * 2


def panel(m, mat, profile, a, y0, y1, half, out=0.012):
    """A window or hatch lying on a round hull. profile: (radius, height) upwards; half: half its width, m."""
    r = lambda y: float(np.interp(y, [p[1] for p in profile], [p[0] for p in profile])) + out
    steps = np.linspace(y0, y1, 5)
    at = lambda y, s: (r(y) * math.cos(a + s * half / r(y)), y, r(y) * math.sin(a + s * half / r(y)))
    return quads(m, mat, [[at(lo, 1), at(lo, -1), at(hi, -1), at(hi, 1)] for lo, hi in zip(steps, steps[1:])])


def hull(m, mat, profile, y0=None, y1=None):
    """Part of a turned hull between two heights."""
    rs, ys = [p[0] for p in profile], [p[1] for p in profile]
    y0, y1 = ys[0] if y0 is None else y0, ys[-1] if y1 is None else y1
    inside = [(r, y) for r, y in profile if y0 < y < y1]
    return lathe(m, mat, [(float(np.interp(y0, ys, rs)), y0), *inside, (float(np.interp(y1, ys, rs)), y1)], SEG)


ONE = [(1.0, 0.0), (1.0, 0.10), (0.96, 0.24), (0.47, 1.46), (0.43, 1.56), (0.43, 2.30), (0.33, 2.5)]
TWO = [(1.6, 0.0), (1.6, 1.35), (1.27, 2.15), (1.24, 2.62), (0.64, 4.2), (0.50, 4.62), (0.47, 5.45), (0.38, 5.78)]
THREE = [(2.1, 0.0), (2.1, 0.16), (2.05, 0.34), (1.87, 0.78), (1.62, 1.22), (1.29, 1.66), (0.94, 2.0), (0.62, 2.24), (0.5, 2.34), (0.5, 2.78), (0.44, 3.0)]


def outline(profile):
    """The same hull, measured down from its front."""
    top = profile[-1][1]
    return [[round(top - y, 3), r] for r, y in profile[::-1]]


def capsule_one():
    """One seat: a cone with a dark neck and a pack of three braking rockets under the shield."""
    m = heat_shield(1.0, 0.17)
    hull(m, SLATE, ONE, 0, .24), hull(m, WHITE, ONE, .24, 1.46), hull(m, SLATE, ONE, 1.46, 2.5)
    for y in (.55, .85, 1.15):
        ring(m, float(np.interp(y, [p[1] for p in ONE], [p[0] for p in ONE])), y, .03, WHITE, 1.012)
    ring(m, .43, 2.2, .05, ORANGE, 1.02), end_plate(m, .335, 2.5, "bare_metal")
    for a in (-.5, .5):
        panel(m, "camera_glass", ONE, math.pi + a, .92, 1.2, .10)
    panel(m, "bare_metal", ONE, 0, .4, 1.1, .3), panel(m, "camera_glass", ONE, 0, .8, .98, .1, .018)
    lathe(m, SLATE, [(.36, -.36), (.42, -.3), (.42, -.12)], 36), end_plate(m, .37, -.36, SLATE)
    for k in range(3):
        a = 2 * math.pi * k / 3
        m.merge(lathe(Mesh(), "nozzle_inside", [(.09, 0), (.04, .09)][::-1], 20).merge(lathe(Mesh(), "engine_metal", [(.095, 0), (.045, .09)], 20)), (.2 * math.cos(a), -.45, .2 * math.sin(a)))
        strut(m, "bare_metal", (.42 * math.cos(a), -.2, .42 * math.sin(a)), (.93 * math.cos(a), -.04, .93 * math.sin(a)), .015, 6)
    return m


def capsule_two():
    """Two seats side by side on a drum of solar cells."""
    m = hull(Mesh(), WHITE, TWO, 0, .22)
    hull(m, "solar_cells", TWO, .22, 1.2), hull(m, WHITE, TWO, 1.2, 2.15), hull(m, SLATE, TWO, 2.15, 2.62)
    hull(m, WHITE, TWO, 2.62, 4.62), hull(m, SLATE, TWO, 4.62, 5.78), end_plate(m, .385, 5.78, "bare_metal")
    for y in (.2, 1.2):
        ring(m, 1.6, y, .04)
    ring(m, .49, 4.62, .05, ORANGE, 1.03), end_plate(m, 1.6, .02, "gold_foil")
    for a in (-.42, .42):
        panel(m, "bare_metal", TWO, math.pi + a, 2.8, 3.95, .27), panel(m, "camera_glass", TWO, math.pi + a, 3.35, 3.7, .13, .02)
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        m.merge(box(Mesh(), SLATE, (1.6, .72, 0), (.16, .5, .3)), rot=rot_y(a))
        for y, up in ((.98, 1), (.46, -1)):
            n = lathe(Mesh(), "engine_metal", [(.03, 0), (.07, .14)][::up], 14)
            m.merge(n, (1.63 * math.cos(-a), y if up > 0 else y - .14, 1.63 * math.sin(-a)))
    return m


def capsule_three():
    """Three seats: a tall bell, not a cone."""
    m = heat_shield(2.1, .42)
    hull(m, SLATE, THREE, 0, .34), hull(m, WHITE, THREE, .34, 2.24), hull(m, SLATE, THREE, 2.24, 3.0)
    ring(m, 2.05, .34, .05, ORANGE, 1.008)
    for a in (-1.05, -.36, .36, 1.05):
        panel(m, "bare_metal", THREE, math.pi + a, 1.0, 1.44, .22, .008), panel(m, "camera_glass", THREE, math.pi + a, 1.05, 1.39, .17, .016)
    panel(m, "bare_metal", THREE, 0, .55, 1.6, .42), panel(m, "camera_glass", THREE, 0, 1.1, 1.36, .13, .02)
    # Ring and three petals that find the other ship's ring.
    lathe(m, "engine_metal", [(.44, 3.0), (.30, 3.0), (.30, 2.7), (0, 2.7)], 40)
    for k in range(3):
        a = 2 * math.pi * k / 3
        strut(m, "bare_metal", (.36 * math.cos(a), 2.72, .36 * math.sin(a)), (.24 * math.cos(a), 2.96, .24 * math.sin(a)), .03, 8)
    return m


def bell_cover():
    """Cover that goes over the three-seat capsule, seen from the foot of its escape tower."""
    top = THREE[-1][1]
    return [(r * 1.015 + .01, y - top) for r, y in THREE if y > .2 and not 2.3 < y < 2.9]


def service(length, r):
    """Drum with radiators all round, four sets of thrusters, a dish and one engine."""
    m = Mesh()
    bs.skin(length, r, r, [(0, .05, [ORANGE]), (.05, .16, [WHITE]), (.16, .60, ["radiator", "radiator", WHITE] * 4), (.60, 1, [WHITE])], m)
    bs.closed(m, r, r, length), ring(m, r, 0, .05), ring(m, r, length - .05, .05)
    end_plate(m, r, .03, "gold_foil")
    m.merge(bs.quads_of_thrusters(r, length * .55), (0, length * .5, 0))
    m.merge(bell_nozzle(.15, 1.15, 2.32, chamber=False, hoops=3, skirt="nozzle_skirt"))
    dish = lathe(Mesh(), WHITE, [(0, .02), (.3, .07), (.52, .2)][::-1], 28)
    lathe(dish, "bare_metal", [(0, 0), (.3, .05), (.53, .19)], 28)
    return m.merge(dish, (r * .8, -.32, 0)).merge(strut(Mesh(), "bare_metal", (r * .8, .05, 0), (r * .8, -.3, 0), .04, 8))


def lander():
    """Moon lander, folded in its adapter: a low foil drum with four round tanks, and a two-window cabin on top."""
    m = Mesh()
    lathe(m, "gold_foil", [(0, 2.05), (1.75, 2.05), (2.0, 2.3), (2.0, 3.3), (1.8, 3.6), (0, 3.6)], 8, smooth=False)
    for k in range(4):
        sphere(.62, (1.55 * math.cos(k * math.pi / 2 + math.pi / 4), 2.85, 1.55 * math.sin(k * math.pi / 2 + math.pi / 4)), "titanium_warm", m)
    m.merge(bell_nozzle(.108, .78, 1.15, hoops=2, skirt="nozzle_skirt"), (0, 2.1, 0))
    lathe(m, WHITE, [(1.1, 3.6), (1.45, 3.95), (1.45, 5.1), (1.05, 5.65), (.45, 5.8), (.45, 6.05), (0, 6.05)], 40)
    lathe(m, SLATE, [(1.46, 4.0), (1.46, 4.2)], 40)
    for a in (-.38, .38):
        panel(m, "camera_glass", [(1.45, 3.9), (1.45, 5.1)], math.pi + a, 4.5, 4.95, .24)
    for s in (-1, 1):
        sphere(.45, (0, 4.45, s * 1.6), "gold_foil", m)
    return m


def garnet_stage(length, r):
    """Small stage that can start again: both tanks in one hull, engine in a ring of struts."""
    m = Mesh().merge(section(length - 1.2, r, r, [(0, .05, [ORANGE]), (.05, .8, stripes()), (.8, 1, ["stringer_slate"])], (.9,)), (0, 1.2, 0))
    m.merge(bell_nozzle(.064, .43, 1.2, hoops=2, skirt="nozzle_skirt"), (0, 1.2, 0))
    end_plate(m, r, 1.2, "gold_foil")
    for k in range(6):
        a = k * math.pi / 3
        strut(m, "bare_metal", (.72 * math.cos(a), 1.2, .72 * math.sin(a)), (.2 * math.cos(a), .75, .2 * math.sin(a)), .02, 6)
    for k in range(2):
        sphere(.17, (.5 * math.cos(k * math.pi + .5), 1.02, .5 * math.sin(k * math.pi + .5)), "titanium_grey", m)
    return m


def booster(length, r):
    """Solid booster in three long segments, with a wide foot."""
    m = Mesh().merge(section(length - 2.6, r, r, [(0, .02, [ORANGE]), (.02, .93, stripes()), (.93, 1, [SLATE])], (1.2,)), (0, 2.6, 0))
    lathe(m, WHITE, [(2.55, .55), (2.55, .8), (r, 2.9)], SEG), end_plate(m, 2.55, .75, "base_shield")
    lathe(m, "nozzle_skirt", [(1.38, 0), (1.05, .55), (.8, 1.1)], 40), lathe(m, "nozzle_inside", [(1.36, 0), (1.03, .55), (.78, 1.1), (.5, 2.0), (0, 2.1)], 40)
    for share in (1 / 3, 2 / 3):
        y = 2.5 + share * (length - 4.7)
        for dy in (-.18, .1):
            ring(m, r, y + dy, .12, SLATE, 1.012)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        m.merge(box(Mesh(), "bare_metal", (2.45, .95, 0), (.5, .9, .35)), rot=rot_y(a))
    return name_down(m, r, length * .82, 1.7)


# ---- launch buildings ----

DECK, HOLE = 14.6, -10.3  # height of the deck; the rocket stands this far from its middle


def beam(m, mat, a, b, t):
    return strut(m, mat, a, b, t * .7, 4)


def launch_tower(crew_y, top=122.0):
    """Deck on six legs with a square tower. Returns the fixed part, and the crew's walkway around its hinge."""
    m, steel = Mesh(), "launcher_steel"
    # Deck with a square hole for the flames.
    for x0, x1, z0, z1 in ((-23, HOLE - 7, -17, 17), (HOLE + 7, 21, -17, 17), (HOLE - 7, HOLE + 7, -17, -7), (HOLE - 7, HOLE + 7, 7, 17)):
        box(m, steel, ((x0 + x1) / 2, DECK - 3.2, (z0 + z1) / 2), (x1 - x0, 6.0, z1 - z0))
        box(m, "launcher_grey", ((x0 + x1) / 2, DECK - .1, (z0 + z1) / 2), (x1 - x0, .2, z1 - z0))
    for x in np.arange(-21, 20, 4.0):  # ribs along both long sides
        for z in (-17.1, 17.1):
            box(m, steel, (x, DECK - 3.2, z), (.4, 6, .5))
    for x in (-20, 0, 18):
        for z in (-14.5, 14.5):
            box(m, steel, (x, 4.3, z), (3.2, 8.6, 3.2)), box(m, "launcher_grey", (x, .35, z), (5, .7, 5))
            beam(m, steel, (x + 3.8 if x < 0 else x - 3.8, 8.2, z), (x, 1.5, z), .7)
    for z in (-17, 17):
        for y in (DECK + .6, DECK + 1.15):
            beam(m, ORANGE, (-23, y, z), (21, y, z), .08)
        for x in np.arange(-23, 21.1, 4.0):
            beam(m, ORANGE, (x, DECK, z), (x, DECK + 1.15, z), .08)
    for k in range(4):  # clamps under the rocket
        a = math.pi / 4 + k * math.pi / 2
        x, z = HOLE + 6.6 * math.cos(a), 6.6 * math.sin(a)
        box(m, "launcher_grey", (x, DECK + 1.1, z), (1.6, 2.2, 1.6), rot_y(-a))
    # Tower: wide foot, straight shaft, one closed lift shaft and a floor every 6 m.
    cx, floors = 11.0, np.arange(DECK, DECK + top + .1, 6.1)
    half = lambda y: 5.0 + 2.2 * max(0.0, 1 - (y - DECK) / 24.4)
    corner = lambda k, y: (cx + half(y) * (1, 1, -1, -1)[k % 4], y, half(y) * (1, -1, -1, 1)[k % 4])
    for i, (lo, hi) in enumerate(zip(floors, floors[1:])):
        for k in range(4):
            beam(m, steel, corner(k, lo), corner(k, hi), .75), beam(m, steel, corner(k, hi), corner(k + 1, hi), .5)
            mid = tuple((np.array(corner(k, hi)) + corner(k + 1, hi)) / 2)
            beam(m, steel, corner(k, lo), mid, .32), beam(m, steel, corner(k + 1, lo), mid, .32)
            beam(m, ORANGE, tuple(np.array(corner(k, hi)) + (0, 1.1, 0)), tuple(np.array(corner(k + 1, hi)) + (0, 1.1, 0)), .07)
        box(m, "launcher_grey", (cx, hi, 0), (2 * half(hi), .16, 2 * half(hi)))
    end = floors[-1]
    box(m, "tank_white", (cx + 1.6, (DECK + end) / 2 + 2, 0), (3.0, end - DECK + 4, 3.4))
    for y in np.arange(DECK + 24, end, 24.4):
        box(m, ORANGE, (cx + 1.6, y, 0), (3.06, .8, 3.46))
    # Arms with the pipes: they end short of the hull.
    for y, reach in ((DECK + 34, 6.4), (DECK + 58, 6.4), (DECK + 78, 4.6)):
        tip = HOLE + reach
        for z in (-1.1, 1.1):
            beam(m, steel, (cx - 5, y, z), (tip, y, z), .4), beam(m, steel, (cx - 5, y + 2.6, z), (tip, y + 1.2, z), .32)
            for x in np.linspace(cx - 5, tip, 6):
                beam(m, steel, (x, y, z), (x - (tip - cx + 5) / -10, y + 2.4, z), .2)
        strut(m, "stainless_304", (cx - 5, y + .6, 0), (tip - .3, y + .6, 0), .28, 8)
        box(m, "launcher_grey", ((cx - 5 + tip) / 2, y, 0), (cx - 5 - tip, .12, 2.2)), box(m, SLATE, (tip, y + .7, 0), (.5, 1.9, 2.4))
    # Crane and lightning rod.
    beam(m, ORANGE, (cx, end, 0), (cx, end + 7, 0), 1.0), beam(m, ORANGE, (cx + 8, end + 6, 0), (cx - 15, end + 6, 0), .8)
    beam(m, ORANGE, (cx, end + 9.5, 0), (cx - 14, end + 6.4, 0), .25), beam(m, ORANGE, (cx, end + 9.5, 0), (cx + 8, end + 6.4, 0), .25)
    box(m, SLATE, (cx + 7.5, end + 5.6, 0), (2.6, 2, 2)), strut(m, "bare_metal", (cx, end + 6, 0), (cx, end + 22, 0), .16, 6)
    # Walkway to the capsule, drawn around its hinge at the tower's corner.
    arm, hinge = Mesh(), (cx - 5, 0.0, 4.6)
    reach = hinge[0] - HOLE - 3.4
    y = DECK + crew_y
    at = lambda s, h, w: (-s * reach, y + h, -s * 4.0 + w)
    for w in (-.9, .9):
        for h, t in ((0, .3), (2.5, .22)):
            beam(arm, steel, at(0, h, w), at(1, h, w), t)
        for i in range(7):
            beam(arm, steel, at(i / 7, 0 if i % 2 else 2.5, w), at((i + 1) / 7, 2.5 if i % 2 else 0, w), .15)
    turn = rot_y(math.atan2(-4.0, reach) + math.pi)
    long = math.hypot(reach, 4.0)
    arm.merge(box(Mesh(), "launcher_grey", (long / 2, 0, 0), (long, .12, 1.9)), (0, y, 0), rot_y(math.pi - math.atan2(4.0, reach)))
    arm.merge(box(Mesh(), "tank_white", (0, 1.3, 0), (2.8, 2.7, 2.8)), at(1, 0, 0), turn)
    arm.merge(box(Mesh(), ORANGE, (0, 2.72, 0), (2.9, .16, 2.9)), at(1, 0, 0), turn)
    return m, arm, hinge


def assembly_hall():
    """Hall where the rockets are put together: two tall bays with a stepped roof, seen from kilometres away."""
    m = Mesh()
    for x, w, h, d in ((-34, 62, 138, 130), (34, 62, 118, 130), (0, 180, 46, 150)):
        box(m, WHITE, (x, h / 2, 0), (w, h, d)), box(m, SLATE, (x, h + 1.5, 0), (w + 2, 3, d + 2))
    box(m, ORANGE, (-34, 131, 0), (62.4, 2.4, 130.4))
    for s in (-1, 1):
        for x, h in ((-34, 116), (34, 98)):  # doors
            box(m, SLATE, (x, h / 2, s * 75.2), (24, h if h < 47 else 46, 1)), box(m, SLATE, (x, (46 + h) / 2, s * 65.2), (24, h - 46, 1))
            for k in range(1, 9):
                y = h * k / 9
                box(m, "launcher_grey", (x, y, s * (75.8 if y < 46 else 65.8)), (24, .7, .6))
        for x0, x1, y0, y1 in letter_boxes("SUPERIOR", 8.6):
            box(m, SLATE, (s * (x0 + x1) / 2 - 55, 112 + (y0 + y1) / 2, s * 65.3), (x1 - x0, y1 - y0, .8))
        for z in np.arange(-60, 61, 15):
            box(m, "launcher_grey", (s * 65.3, 59, z), (1, 118, 1.6))
    return m


__all__ = [n for n in dir() if not n.startswith("_")] + ["cylinder", "tube"]
