"""Shapes for the full-size parts. Few triangles: panel lines, stringers and soot are drawn by the app's
shader, which looks at the material names."""
import math

import numpy as np

from meshlib import Mesh, box, cylinder, lathe, quads, rot_x, rot_y, rot_z, strut, tube
from shapes import fins as fin_set

SEG = 72


def patch(m, mat, r0, r1, y0, y1, a0=0.0, a1=2 * math.pi):
    """Part of a cone wall: radius r0 at y0, r1 at y1, between two compass angles."""
    n = max(2, round(SEG * (a1 - a0) / (2 * math.pi)))
    a = np.linspace(a0, a1, n + 1)
    c, s, slope = np.cos(a), np.sin(a), (r0 - r1) / (y1 - y0)
    nor = np.stack([c, np.full_like(c, slope), s], 1) / math.hypot(1, slope)
    lo = np.stack([r0 * c, np.full_like(c, y0), r0 * s], 1)
    hi = np.stack([r1 * c, np.full_like(c, y1), r1 * s], 1)
    m.add(mat, np.concatenate([np.stack([lo[:-1], hi[:-1], hi[1:]], 1), np.stack([lo[:-1], hi[1:], lo[1:]], 1)]),
          np.concatenate([np.stack([nor[:-1], nor[:-1], nor[1:]], 1), np.stack([nor[:-1], nor[1:], nor[1:]], 1)]))
    return m


def skin(length, r0, r1, rows, m=None):
    """Outer wall. rows: (from, to, colours), as shares of the length; colours share the circle equally."""
    m = m or Mesh()
    for a, b, mats in rows:
        ra, rb = r0 + (r1 - r0) * a, r0 + (r1 - r0) * b
        n = len(mats)
        for i, mat in enumerate(mats):
            patch(m, mat, ra, rb, a * length, b * length, 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n)
    return m


def ring(m, r, y, h, mat="bare_metal", out=1.004):
    return lathe(m, mat, [(r * 0.985, y), (r * out, y), (r * out, y + h), (r * 0.985, y + h)], SEG)


def closed(m, r0, r1, length, mat="end_cap"):
    """Domes just inside both ends, so an open stage never looks like a hollow tube. Hide this material
    when the real inside is on show."""
    up = [(r1 * 0.985 * math.sin(t), length - r1 * 0.3 * (1 - math.cos(t))) for t in np.linspace(0, math.pi / 2, 7)]
    lathe(m, mat, up[::-1], 48)
    lathe(m, mat, [(r1 * 0.985, length), (r1 * 0.985, length - r1 * 0.3)], 48)
    lathe(m, mat, [(r0 * 0.985, r0 * 0.3), (r0 * 0.985, 0)], 48)
    down = [(r0 * 0.985 * math.sin(t), r0 * 0.3 * (1 - math.cos(t))) for t in np.linspace(0, math.pi / 2, 7)]
    return lathe(m, mat, down, 48)


def tunnel(m, r, y0, y1, angle, width, mat="tank_white"):
    """Cable tunnel along the outside."""
    return m.merge(box(Mesh(), mat, (r, (y0 + y1) / 2, 0), (width * 0.7, y1 - y0, width)), rot=rot_y(angle))


def section(length, r0, r1, rows, tunnels=(), rings=True, ends=True):
    m = skin(length, r0, r1, rows)
    if ends:
        closed(m, r0, r1, length)
    else:  # an open shell, painted inside
        lathe(m, "primer_green", [(r1 * 0.985, length), (r0 * 0.985, 0)], SEG)
    if rings:
        h = 0.012 * (r0 + r1)
        ring(m, r0, 0, h)
        ring(m, r1, length - h, h)
    for angle in tunnels:
        tunnel(m, max(r0, r1), 0.02 * length, 0.98 * length, angle, 0.045 * (r0 + r1))
    return m


def bell_nozzle(throat, exit_r, length, mat="engine_metal", chamber=True, hoops=6, skirt=None):
    """Engine hanging from y = 0: chamber, throat, bell, hoops and pump. The exit is at -length."""
    m = Mesh()
    neck = 0.22 * length if chamber else 0.02 * length
    u = np.linspace(0, 1, 16)
    rad = throat + (exit_r - throat) * np.sin(u * math.pi / 2) ** 0.8
    y = -neck - (length - neck) * u
    split = 10 if skirt else 15
    lathe(m, mat, [(a, b) for a, b in zip(rad[:split + 1], y)][::-1], 40)
    if skirt:
        lathe(m, skirt, [(a, b) for a, b in zip(rad[split:], y[split:])][::-1], 40)
    lathe(m, "nozzle_inside", [(a * 0.985, b) for a, b in zip(rad, y)], 40)
    lathe(m, mat, [(rad[-1] * 0.985, y[-1]), (rad[-1] * 1.012, y[-1]), (rad[-1] * 1.012, y[-1] + 0.012 * length),
                   (rad[-1], y[-1] + 0.012 * length)], 40)
    for i in range(hoops):
        k = (i + 1) / (hoops + 1)
        r, yy = np.interp(k, u, rad), -neck - (length - neck) * k
        lathe(m, mat, [(r, yy - 0.006 * length), (r * 1.02 + 0.004 * length, yy), (r, yy + 0.006 * length)], 32)
    if chamber:
        c = 1.35 * throat
        lathe(m, mat, [(throat, -neck), (c, -neck * 0.72), (c, -neck * 0.18), (c * 0.6, 0), (0, 0)], 32)
        lathe(m, "copper", [(c * 1.02, -neck * 0.34), (c * 1.18, -neck * 0.27), (c * 1.02, -neck * 0.2)], 32)
    return m


def pump(m, throat, length, side=1, mat="engine_metal"):
    """Turbopump beside the chamber, with its feed and hot-gas pipes."""
    x, r = side * 2.6 * throat, 0.75 * throat
    p = lathe(Mesh(), mat, [(0, -0.36 * length), (r, -0.33 * length), (r * 1.15, -0.22 * length), (r * 0.8, -0.16 * length),
                            (r * 0.8, -0.04 * length), (0, 0)], 24)
    m.merge(p, (x, 0, 0))
    strut(m, mat, (x, -0.1 * length, 0), (0, -0.05 * length, 0), 0.33 * throat, 12)
    strut(m, mat, (x, -0.3 * length, r), (0.2 * x, -0.42 * length, 1.4 * throat), 0.28 * throat, 12)
    return m


def cluster(engine, places, base_y=0.0, m=None):
    m = m or Mesh()
    for i, (x, z) in enumerate(places):
        m.merge(engine, (x, base_y, z), rot_y(math.pi / 4 * i))
    return m


def ring_of(n, r, centre=False, phase=math.pi / 4):
    spots = [(0.0, 0.0)] if centre else []
    return spots + [(r * math.cos(phase + 2 * math.pi * i / n), r * math.sin(phase + 2 * math.pi * i / n)) for i in range(n)]


def end_plate(m, r, y, mat="engine_metal"):
    return lathe(m, mat, [(0, y), (r * 0.985, y)], SEG)


def escape_tower(length, foot_r, rocket_r, rocket_l, cover=None, red=False):
    """Solid escape rocket on a truss. cover: (radius at the base, height) of a cone that hangs down over the capsule."""
    m = Mesh()
    body = "tank_red" if red else "tank_white"
    top = length
    lathe(m, body, [(rocket_r, top - rocket_l), (rocket_r, top - 4 * rocket_r), (rocket_r * 0.55, top - 1.6 * rocket_r),
                    (rocket_r * 0.12, top), (0, top)], 40)
    end_plate(m, rocket_r, top - rocket_l, "engine_metal")
    lathe(m, "engine_metal", [(rocket_r * 1.25, top - rocket_l - 0.1), (rocket_r * 1.25, top - rocket_l + 0.25),
                              (rocket_r, top - rocket_l + 0.5)], 40)
    foot = 0.0
    if cover:
        r, h = cover
        lathe(m, "tank_white", [(r * 1.01, -h), (r * 1.01, -h + 0.04), (foot_r * 1.05, 0)], SEG)
    n = 3 if red else 4
    legs = [(math.cos(2 * math.pi * i / n + 0.4), math.sin(2 * math.pi * i / n + 0.4)) for i in range(n)]
    hi, steps = top - rocket_l, 4
    at = [(foot + (hi - foot) * k / steps, foot_r + (rocket_r * 0.95 - foot_r) * k / steps) for k in range(steps + 1)]
    pipe = 0.045 * (foot_r + rocket_r)
    truss = "tank_red" if red else "tank_white"
    for i, (c, s) in enumerate(legs):
        c2, s2 = legs[(i + 1) % n]
        for (y0, r0), (y1, r1) in zip(at, at[1:]):
            strut(m, truss, (r0 * c, y0, r0 * s), (r1 * c, y1, r1 * s), pipe, 8)
            strut(m, truss, (r0 * c, y0, r0 * s), (r1 * c2, y1, r1 * s2), pipe * 0.6, 6)
            strut(m, truss, (r1 * c, y1, r1 * s), (r1 * c2, y1, r1 * s2), pipe * 0.6, 6)
        nozzle = lathe(Mesh(), "engine_metal", [(rocket_r * 0.45, -rocket_r * 1.4), (rocket_r * 0.18, 0)], 16)
        lathe(nozzle, "nozzle_inside", [(rocket_r * 0.17, 0), (rocket_r * 0.44, -rocket_r * 1.4)], 16)
        m.merge(nozzle, (rocket_r * 1.1 * c, hi, rocket_r * 1.1 * s),
                rot_y(-math.atan2(s, c)) @ rot_z(math.radians(30)))
    return m


def heat_shield(r, depth):
    """Blunt end of a capsule, hanging below y = 0."""
    pts = [(r * math.sin(t), -depth * math.cos(t)) for t in np.linspace(0, math.pi / 2, 9)]
    return lathe(Mesh(), "heat_shield", pts, SEG)


def command_module():
    """Apollo command module: 3.91 m wide, 33 degree cone, rounded edge and heat shield. Heads point to -x."""
    side = lambda y: 1.925 - (y - 0.265) * 0.637
    m = docking_probe(3.0, heat_shield(1.955, 0.4))
    lathe(m, "bare_metal", [(1.955, 0), (1.955, 0.16), (1.925, 0.265), (side(2.2), 2.2), (0.55, 2.36), (0.42, 2.42), (0.42, 2.6)], SEG)
    for a, y0, y1, half in ((-1.15, 0.95, 1.3, 0.17), (1.15, 0.95, 1.3, 0.17), (-0.36, 1.45, 1.75, 0.12), (0.36, 1.45, 1.75, 0.12), (0, 1.0, 1.24, 0.12)):
        a += math.pi  # two side windows, two docking windows, one in the hatch
        corner = lambda y, s: ((side(y) + 0.012) * math.cos(a + s * half / side(y)), y, (side(y) + 0.012) * math.sin(a + s * half / side(y)))
        quads(m, "camera_glass", [[corner(y0, 1), corner(y0, -1), corner(y1, -1), corner(y1, 1)]])
    return m


def docking_probe(top, m):
    """Ring at the end of the Apollo tunnel and the probe that caught the lunar module."""
    lathe(m, "bare_metal", [(0.36, top - 0.72), (0.42, top - 0.72), (0.42, top - 0.5), (0.36, top - 0.5)], 40)
    lathe(m, "engine_metal", [(0.05, top - 0.62), (0.05, top - 0.12), (0.075, top - 0.08), (0.05, top), (0, top)], 20)
    for i in range(3):
        a = 2 * math.pi * i / 3
        strut(m, "engine_metal", (0.38 * math.cos(a), top - 0.52, 0.38 * math.sin(a)), (0.05, top - 0.3, 0), 0.02, 8)
    return m


def tank_with_dome(length, r, dome, mat, both=True):
    pts = [(r * math.sin(t), dome * (1 - math.cos(t))) for t in np.linspace(0, math.pi / 2, 8)]
    top = [(a, length - b) for a, b in pts[::-1]]
    return lathe(Mesh(), mat, (pts if both else [(r, 0)]) + top, 32)


def wing(root, tip, span, sweep, thick, r, under="tile_black", over="tank_white"):
    """A pair of flat wings: diamond section, dark underneath."""
    m = Mesh()
    for side in (0, math.pi):
        w = Mesh()

        def pts(chord, lead, x, sign):
            c = np.array([0, 0.3, 0.9, 1.0]) * chord
            z = np.array([0, 1, 0.35, 0]) * chord / root * thick / 2 * sign
            return np.stack([np.full(4, x), root - lead - c, z], 1)
        for sign, mat in ((1, over), (-1, under)):
            up = sign if side == 0 else -sign
            a, b = pts(root, 0, r * 0.97, up), pts(tip, sweep, r + span, up)
            q = np.stack([a[:-1], a[1:], b[1:], b[:-1]], 1)
            n = np.cross(q[:, 1] - q[:, 0], q[:, 3] - q[:, 0])
            q = np.where((n[:, 2] * up < 0)[:, None, None], q[:, ::-1], q)
            quads(w, mat, q)
        lo, hi = pts(tip, sweep, r + span, -1), pts(tip, sweep, r + span, 1)
        quads(w, over, np.stack([lo[:-1], hi[:-1], hi[1:], lo[1:]], 1))
        m.merge(w, rot=rot_y(side))
    return m


def quads_of_thrusters(r, length, count=4):
    m = Mesh()
    for i in range(count):
        q = box(Mesh(), "bare_metal", (r + 0.08, length / 2, 0), (0.16, length * 0.5, 0.28))
        for dy, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = lathe(Mesh(), "engine_metal", [(0.075, 0.26), (0.02, 0)][::-1], 16)
            lathe(n, "nozzle_inside", [(0.072, 0.26), (0.018, 0)], 16)
            turn = {(1, 0): rot_x(0), (-1, 0): rot_x(math.pi), (0, 1): rot_x(math.pi / 2), (0, -1): rot_x(-math.pi / 2)}[(dy, dz)]
            q.merge(n, (r + 0.17, length / 2 + 0.24 * length * dy, 0.12 * dz), turn)
        m.merge(q, rot=rot_y(2 * math.pi * i / count + math.pi / 8))
    return m


def big_fins(count, root, tip, span, sweep, thick, r, mat):
    m = Mesh()
    for name, chunks in fin_set(count, root, tip, span, sweep, thick, r, mat).groups.items():
        m.groups[mat if name.startswith("aluminum") else name] = m.groups.get(mat if name.startswith("aluminum") else name, []) + chunks
    return m


def fairings(count, length, r, out, mat):
    """Half-cones over the outer engines."""
    m = Mesh()
    for i in range(count):
        a = np.linspace(-math.pi / 2, math.pi / 2, 13)
        lo = np.stack([r * 0.86 + out * np.cos(a), np.zeros(13), out * np.sin(a)], 1)
        hi = np.stack([r * 0.93 + 0.25 * out * np.cos(a), np.full(13, length), 0.3 * out * np.sin(a)], 1)
        f = Mesh()
        quads(f, mat, np.stack([lo[:-1], hi[:-1], hi[1:], lo[1:]], 1))
        m.merge(f, rot=rot_y(2 * math.pi * i / count + math.pi / 4))
    return m


__all__ = [n for n in dir() if not n.startswith("_")] + ["cylinder", "tube"]
