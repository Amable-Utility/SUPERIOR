"""Part and scenery geometry. A part's origin is the centre of its aft face, nose along +Y."""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import environment as env
from meshlib import (Mesh, box, cylinder, icosphere, lathe, loft, quads, rot_x, rot_y, rot_z,
                     strut, tube)

DATA = Path(__file__).parent / "data"


def band(m, r, y, h=0.0188, mat="aluminum_6061_t6"):
    return lathe(m, mat, [(r, y), (r * 1.012, y + h * 0.15), (r * 1.012, y + h * 0.85),
                          (r, y + h)], 64)


def von_karman(length, r, n=36):
    th = np.linspace(0, np.pi, n)
    x = length * (1 - np.cos(th)) / 2  # distance from tip
    rad = r / np.sqrt(np.pi) * np.sqrt(np.maximum(th - np.sin(2 * th) / 2, 0))
    return x, rad


def nose(length, r, mat, tip=0.098):
    m = Mesh()
    x, rad = von_karman(length, r)
    pts = np.stack([rad, length - x], 1)[::-1]
    rt = np.interp(tip, x, rad)
    lathe(m, mat, [(0, 0)] + [tuple(p) for p in pts if p[1] < length - tip] + [(rt, length - tip)], 64)
    lathe(m, "aluminum_6061_t6", [(rt, length - tip)] +
          [tuple(p) for p in pts if p[1] > length - tip], 64)
    return band(m, r, 0)


def bay(length, r, mat, wall=0.008255, bands=True, stripe=None, windows=0):
    m = Mesh()
    ri = r - wall
    lathe(m, mat, [(r, length), (ri, length), (ri, 0), (r, 0)], 64)  # inner wall and rims
    # Stripes are cut into the wall, not laid over it, so nothing z-fights.
    cuts = [(0, length, mat)]
    if stripe:
        y0, y1, smat = stripe
        cuts = [(0, y0, mat), (y0, y1, smat), (y1, length, mat)]
    for y0, y1, cut_mat in cuts:
        lathe(m, cut_mat, [(r, y0), (r, y1)], 64)
    if bands:
        band(m, r, 0)
        if length > 0.1:
            band(m, r, length - 0.0188)
    for i in range(windows):
        a = 2 * math.pi * i / windows
        w = Mesh()
        cylinder(w, "aluminum_6061_t6", 0.022, 0, 0.006, 20)
        cylinder(w, "camera_glass", 0.015, 0.006, 0.0075, 20)
        q = Mesh().merge(w, (r - 0.002, length / 2, 0), rot_z(-math.pi / 2))
        m.merge(q, rot=rot_y(a))
    return m


def tank(length, r, mat, stripe):
    m = bay(length, r, mat, stripe=(length * 0.42, length * 0.58, stripe))
    dome = [(r * 0.93 * math.sin(t), 0.0188 + r * 0.35 * (1 - math.cos(t)))
            for t in np.linspace(0, math.pi / 2, 8)]
    lathe(m, "aluminum_6061_t6", dome, 48)
    lathe(m, "aluminum_6061_t6", [(a, length - b) for a, b in dome[::-1]], 48)
    a = r * 1.0
    for ang in (0, math.pi):  # external cable raceways
        q = box(Mesh(), "dark_trim", (a + 0.004, length / 2, 0), (0.016, length * 0.94, 0.03))
        m.merge(q, rot=rot_y(ang + math.pi / 4))
    return m


def fins(count, cr, ct, span, sweep, t, r, mat, y_root_aft=0.0, tip_mat=None):
    m = Mesh()
    root_r = r * math.cos(math.asin(min(1, t / 2 / r))) - 0.001

    def section(chord, lead, x):
        c = np.array([0, 0.12, 0.85, 1.0, 0.85, 0.12]) * chord
        z = np.array([0, 1, 1, 0, -1, -1]) * t / 2
        return np.stack([np.full(6, x), y_root_aft + cr - lead - c, z], 1)

    for i in range(count):
        f = Mesh()
        k = 0.82
        mid = (cr + (ct - cr) * k, sweep * k, r + span * k)
        loft(f, mat, [section(cr, 0, root_r), section(*mid)])
        loft(f, tip_mat or mat, [section(*mid), section(ct, sweep, r + span)])
        for side in (-1, 1):  # root fillets
            box(f, "aluminum_6061_t6", (r + 0.004, y_root_aft + cr * 0.48, side * (t / 2 + 0.005)),
                (0.012, cr * 0.72, 0.01))
        m.merge(f, rot=rot_y(2 * math.pi * i / count + math.pi / 4))
    return m


def bell(m, r_throat, r_exit, y_throat, length, mat, inner="graphite"):
    u = np.linspace(0, 1, 14)
    rad = r_throat + (r_exit - r_throat) * np.sin(u * math.pi / 2) ** 0.85
    outer = [(a + 0.004, y_throat - length * b) for a, b in zip(rad, u)][::-1]
    lathe(m, mat, outer, 48)
    lathe(m, inner, [(a, y_throat - length * b) for a, b in zip(rad, u)], 48)
    lathe(m, mat, [(rad[-1], y_throat - length), (rad[-1] + 0.004, y_throat - length)], 48)
    return m


def liquid_engine(length, r, throat_r, exit_r):
    """Engine bay with thrust structure, chamber, feed lines and an exposed nozzle."""
    m = bay(length, r, "carbon_nomex_panel")
    tube(m, "aluminum_6061_t6", r - 0.009, exit_r + 0.02, 0.0, 0.008, 48)
    lathe(m, "copper", [(throat_r + 0.004, 0.02), (throat_r * 1.7, 0.10), (throat_r * 1.7, 0.30),
                        (throat_r * 1.2, 0.33), (0, 0.33)], 40)
    bell(m, throat_r, exit_r, 0.02, 0.17, "nickel_alloy")
    cylinder(m, "stainless_304", 0.05, 0.33, 0.36, 32)
    for a in range(3):
        c, s = math.cos(a * 2.094), math.sin(a * 2.094)
        strut(m, "stainless_304", (0.045 * c, 0.36, 0.045 * s),
              ((r - 0.02) * c, 0.62, (r - 0.02) * s), 0.007)
    for sx in (-1, 1):
        cylinder_at = Mesh()
        cylinder(cylinder_at, "stainless_304", 0.032, 0, 0.14, 24)
        m.merge(cylinder_at, (sx * 0.085, 0.52, 0))
        strut(m, "stainless_304", (sx * 0.085, 0.53, 0), (sx * 0.03, 0.35, 0), 0.011, 12)
    return m


def solid_motor(length, r, exit_r=0.036):
    m = tube(Mesh(), "aluminum_6061_t6", r, r - 0.004, 0.0, length, 48)
    cylinder(m, "aluminum_6061_t6", r - 0.004, length - 0.02, length - 0.002, 40)
    lathe(m, "graphite", [(r - 0.004, 0.0), (exit_r, 0.0), (0.016, 0.05), (0.016, 0.07),
                          (r - 0.004, 0.07)][::-1], 40)
    lathe(m, "dark_trim", [(r, 0), (r * 1.06, 0), (r * 1.06, 0.012), (r, 0.012)], 48)
    return m


def hybrid_engine(length, r):
    m = bay(length, r, "fiberglass_panel", stripe=(length * 0.7, length * 0.78, "painted_orange"))
    lathe(m, "stainless_304", [(0.05, 0.02), (0.1, 0.08), (0.1, length * 0.8), (0, length * 0.86)], 40)
    return bell(m, 0.026, 0.055, 0.02, 0.12, "graphite")


def hall_thruster(r):
    m = cylinder(Mesh(), "aluminum_6061_t6", r, 0.10, 0.12, 48)
    for a in range(4):
        t = math.pi / 4 + a * math.pi / 2
        strut(m, "stainless_304", (0.05 * math.cos(t), 0.07, 0.05 * math.sin(t)),
              (0.7 * r * math.cos(t), 0.105, 0.7 * r * math.sin(t)), 0.006)
    cylinder(m, "dark_trim", 0.074, 0.0205, 0.08, 40)
    tube(m, "stainless_304", 0.075, 0.052, 0.0, 0.03, 40)
    tube(m, "ion_glow", 0.052, 0.034, 0.006, 0.021, 40)
    cylinder(m, "stainless_304", 0.034, 0.0, 0.021, 32)
    strut(m, "graphite", (0.09, 0.06, 0), (0.075, -0.012, 0), 0.008, 12)
    return m


def rcs_module(length, r):
    m = bay(length, r, "aluminum_6061_t6")
    for a in range(4):
        q = Mesh()
        box(q, "dark_trim", (r + 0.008, length / 2, 0), (0.026, 0.05, 0.07))
        for s in (-1, 1):
            n = lathe(Mesh(), "stainless_304", [(0.004, 0), (0.012, 0.022)], 16)
            lathe(n, "graphite", [(0.0119, 0.022), (0.0039, 0)], 16)
            q.merge(n, (r + 0.012, length / 2, s * 0.034), rot_x(s * math.pi / 2))
        m.merge(q, rot=rot_y(a * math.pi / 2))
    return m


def parachute(diameter, lines, line_len):
    """Inflated canopy; the origin is where the lines meet."""
    m = Mesh()
    r = diameter * 0.34
    base = math.sqrt(max(line_len ** 2 - r ** 2, 0.01))
    prof = [(r * math.sin(t), base + r * 0.85 * math.cos(t)) for t in np.linspace(0.07, 1.75, 11)]
    seg = lines * 4
    for i in range(seg):
        a0, a1 = (2 * math.pi * k / seg for k in (i, i + 1))
        f0, f1 = (1 - 0.06 * (0.5 + 0.5 * math.cos(k * math.pi / 2)) for k in (i, i + 1))
        q = [[[p[0] * f0 * math.cos(a0), p[1], p[0] * f0 * math.sin(a0)],
              [s[0] * f0 * math.cos(a0), s[1], s[0] * f0 * math.sin(a0)],
              [s[0] * f1 * math.cos(a1), s[1], s[0] * f1 * math.sin(a1)],
              [p[0] * f1 * math.cos(a1), p[1], p[0] * f1 * math.sin(a1)]]
             for p, s in zip(prof[1:], prof[:-1])]
        quads(m, "ripstop_nylon" if (i // 4) % 2 else "ripstop_white", q)
    for i in range(lines):
        a = 2 * math.pi * i / lines
        rr = prof[-1][0] * 0.94
        strut(m, "kevlar_cord", (0, 0, 0), (rr * math.cos(a), prof[-1][1], rr * math.sin(a)),
              0.004, 5)
    return m


# ---------------------------------------------------------------- scenery

def launch_pad(rail=9.8):
    m = box(Mesh(), "concrete", (0, -0.15, 0), (14, 0.6, 14))
    for x in (-1, 1):
        for z in (-1, 1):
            box(m, "painted_orange", (x * 6.6, 0.155, z * 6.6), (0.5, 0.01, 0.5))
    # wedge that turns the exhaust away from the rail
    w = [[-0.8, 0.15, 0.9], [0.8, 0.15, 0.9], [0.8, 0.15, -0.5], [-0.8, 0.15, -0.5],
         [-0.8, 0.75, -0.5], [0.8, 0.75, -0.5]]
    w = np.array(w)
    quads(m, "steel_painted", w[[[0, 1, 5, 4], [2, 3, 4, 5]]])
    m.add("steel_painted", w[[[1, 2, 5], [3, 0, 4]]])
    y0, y1, zc, h = 0.15, rail + 1.2, -0.75, 0.22
    box(m, "aluminum_6061_t6", (0, (1.0 + y1) / 2, -0.215), (0.04, y1 - 1.0, 0.04))
    corners = [(-h, zc - h), (h, zc - h), (h, zc + h), (-h, zc + h)]
    for x, z in corners:
        strut(m, "steel_painted", (x, y0, z), (x, y1, z), 0.025)
    n = 14
    ys = np.linspace(y0, y1, n + 1)
    for i in range(n):
        for k in range(4):
            a, b = corners[k], corners[(k + 1) % 4]
            strut(m, "steel_painted", (a[0], ys[i], a[1]), (b[0], ys[i + 1], b[1]), 0.012, 6)
            strut(m, "steel_painted", (a[0], ys[i + 1], a[1]), (b[0], ys[i + 1], b[1]), 0.012, 6)
        if ys[i] > 1.0:
            strut(m, "steel_painted", (0, ys[i], zc + h), (0, ys[i], -0.235), 0.014, 6)
    for s in (-1, 1):
        strut(m, "steel_painted", (s * h, y1 * 0.6, zc), (s * 2.6, 0.15, zc - 1.6), 0.03)
    cylinder(m2 := Mesh(), "warning_red", 0.06, 0, 0.14, 16)
    return m.merge(m2, (0, y1, zc))


def hangar(w=12, d=18, h=4.2, rise=2.6):
    m = box(Mesh(), "concrete", (0, 0.05, 0), (w + 1.5, 0.1, d + 1.5))
    x = w / 2
    prof = [(-x, 0.1), (-x, h)] + [(-x * math.cos(t), h + rise * math.sin(t))
                                   for t in np.linspace(0, math.pi, 13)[1:-1]] + [(x, h), (x, 0.1)]
    p = np.array(prof)
    f = np.column_stack([p, np.full(len(p), d / 2)])
    b = np.column_stack([p, np.full(len(p), -d / 2)])
    quads(m, "sheet_metal", [[f[i], f[i + 1], b[i + 1], b[i]] for i in range(len(p) - 1)])
    for ring, flip in ((f, True), (b, False)):
        t = np.array([[ring[0], ring[i], ring[i + 1]] for i in range(1, len(p) - 1)])
        m.add("sheet_metal", t[:, ::-1] if flip else t)
    box(m, "dark_trim", (0, 0.1 + 1.9, d / 2 + 0.03), (8, 3.8, 0.1))
    for i in range(1, 6):
        box(m, "sheet_metal", (-4 + i * 8 / 6, 2.0, d / 2 + 0.1), (0.06, 3.8, 0.06))
    box(m, "painted_orange", (0, 4.05, d / 2 + 0.06), (8.6, 0.22, 0.14))
    return m


def ground_station():
    m = box(Mesh(), "concrete", (0, 0.1, 0), (3, 0.2, 3))
    cylinder(m, "painted_white", 0.32, 0.2, 2.0, 24, 0.22)
    box(m, "dark_trim", (0, 2.15, 0), (0.5, 0.45, 0.5))
    dish = Mesh()
    rr = np.linspace(0, 1.5, 10)
    lathe(dish, "painted_white", [(r, r * r / 4.2) for r in rr], 40)
    lathe(dish, "sheet_metal", [(r, r * r / 4.2 + 0.03) for r in rr[::-1]], 40)
    lathe(dish, "sheet_metal", [(1.5, 2.25 / 4.2), (1.5, 2.25 / 4.2 + 0.03)], 40)
    for a in range(3):
        c, s = math.cos(a * 2.094), math.sin(a * 2.094)
        strut(dish, "sheet_metal", (1.2 * c, 0.36, 1.2 * s), (0, 1.1, 0), 0.015, 6)
    cylinder(dish, "dark_trim", 0.08, 1.0, 1.2, 16)
    m.merge(dish, (0, 2.45, 0.1), rot_x(math.radians(40)))
    box(m, "painted_white", (2.6, 1.1, 0), (1.8, 2.2, 2.6))
    box(m, "solar_blue", (2.6, 2.3, 0), (1.6, 0.05, 2.4), rot_z(math.radians(-8)))
    return m


def windsock():
    m = cylinder(Mesh(), "painted_white", 0.05, 0, 6, 12, 0.035)
    for i in range(5):
        a, b = 0.32 - i * 0.035, 0.32 - (i + 1) * 0.035
        s = lathe(Mesh(), "ripstop_nylon" if i % 2 == 0 else "ripstop_white",
                  [(a, i * 0.45), (b, (i + 1) * 0.45)], 20)
        m.merge(s, (0.12, 5.75, 0), rot_z(math.radians(-100)))
    return m


def blob(mat, radii, seed, rough=0.18, subdiv=1, offset=(0, 0, 0)):
    v, f = icosphere(subdiv)
    rng = np.random.Generator(np.random.PCG64(seed))
    v = v * (1 + rng.uniform(-rough, rough, len(v)))[:, None] * np.asarray(radii)
    return Mesh().add(mat, (v + np.asarray(offset))[f])


def tree():
    m = cylinder(Mesh(), "bark", 0.16, 0, 1.6, 8, 0.11)
    for i, (y, r, h) in enumerate([(1.1, 1.35, 2.0), (2.3, 1.05, 1.8), (3.4, 0.72, 1.7)]):
        lathe(c := Mesh(), "foliage", [(0, y), (r, y), (0, y + h)], 9, smooth=False)
        m.merge(c, rot=rot_y(i * 0.5))
    return m


def shrub():
    m = blob("scrub", (0.5, 0.36, 0.45), 4, 0.25, 1, (0, 0.24, 0))
    m.merge(blob("scrub", (0.33, 0.27, 0.36), 5, 0.25, 1, (0.42, 0.16, 0.18)))
    return m


def rock():
    return blob("rock", (0.9, 0.6, 0.7), 9, 0.2, 1, (0, 0.3, 0))


def cloud():
    m = Mesh()
    parts = [(0, 0, 0, 60, 26, 42), (55, -4, 8, 44, 19, 34), (-52, -5, -6, 46, 20, 32),
             (22, 14, -12, 38, 22, 30), (-20, 12, 12, 34, 20, 28)]
    for i, (x, y, z, a, b, c) in enumerate(parts):
        m.merge(blob("cloud", (a, b, c), 20 + i, 0.07, 2, (x, y, z)))
    return m


def terrain_mesh():
    ax, h = env.terrain()
    n = len(ax)
    p = np.stack([np.repeat(ax[:, None], n, 1), h, np.repeat(ax[None], n, 0)], 2).astype(float)
    a, b, c, d = p[:-1, :-1], p[:-1, 1:], p[1:, 1:], p[1:, :-1]
    t = np.concatenate([np.stack([a, b, c], 2).reshape(-1, 3, 3),
                        np.stack([a, c, d], 2).reshape(-1, 3, 3)])
    nrm = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    slope = nrm[:, 1] / np.linalg.norm(nrm, axis=1)
    y = t[:, :, 1].mean(1)
    rng = np.random.Generator(np.random.PCG64(3))
    sand, scrub, stone = (np.array(q) for q in ([.50, .36, .21], [.30, .27, .14], [.25, .19, .15]))
    k = np.clip((y - 6) / 45, 0, 1)[:, None]
    col = sand * (1 - k) + scrub * k
    s = np.clip((0.975 - slope) / 0.06, 0, 1)[:, None]
    col = (col * (1 - s) + stone * s) * (1 + rng.uniform(-.06, .06, len(t)))[:, None]
    return Mesh().add("vertex_terrain", t, colors=col)


# ---------------------------------------------------------------- planet

def land_mask(w=720, h=360):
    """Rasterise Natural Earth 1:110m land. Row 0 is 90N, column 0 is 180W."""
    topo = json.loads((DATA / "land-110m.json").read_text())
    (sx, sy), (tx, ty) = topo["transform"]["scale"], topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        q = np.cumsum(np.array(arc), 0) * [sx, sy] + [tx, ty]
        arcs.append(q)

    def ring(ids):
        """Pixel polygon. Rings that hop the date line are unwrapped, not smeared across it."""
        pts, shift = [], 0
        for i in ids:
            a = arcs[i] if i >= 0 else arcs[~i][::-1]
            for x, y in a[1 if pts else 0:]:
                if pts and y > -84:  # Antarctica's edge along the pole is a real hop
                    shift -= 360 * round((x + shift - pts[-1][0]) / 360)
                pts.append((x + shift, y))
        return pts

    def fill(ids, value):
        for off in (-360, 0, 360):
            draw.polygon([((x + off + 180) / 360 * w, (90 - y) / 180 * h) for x, y in ring(ids)],
                         fill=value)

    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)
    for geom in topo["objects"]["land"]["geometries"]:
        polys = geom["arcs"] if geom["type"] == "MultiPolygon" else [geom["arcs"]]
        for poly in polys:
            fill(poly[0], 255)
            for hole in poly[1:]:
                fill(hole, 0)
    return img


DESERTS = [(16, 31, -15, 34), (14, 32, 35, 58), (-30, -19, 117, 142), (36, 46, 58, 108),
           (-28, -18, 13, 24), (24, 38, -117, -103)]


def earth():
    mask = np.asarray(land_mask()) > 127
    v, f = icosphere(5)
    cen = v[f].mean(1)
    cen /= np.linalg.norm(cen, axis=1, keepdims=True)

    def latlon(p):  # +Y north, +X lon 0, -Z lon 90E
        return np.degrees(np.arcsin(np.clip(p[:, 1], -1, 1))), np.degrees(np.arctan2(-p[:, 2], p[:, 0]))

    def on_land(p):
        lat, lon = latlon(p)
        r = np.clip(((90 - lat) * 2).astype(int), 0, 359)
        return mask[r, ((lon + 180) * 2).astype(int) % 720]

    land = on_land(cen)
    lat, lon = latlon(cen)
    rng = np.random.Generator(np.random.PCG64(7))
    jitter = rng.uniform(-1, 1, len(f))
    a = np.abs(lat) + jitter * 3
    col = np.empty((len(f), 3))
    col[:] = [0.012, 0.075, 0.20]
    col[(~land) & (a < 28)] = [0.014, 0.11, 0.25]
    col[land] = [0.10, 0.20, 0.055]
    col[land & (a < 14)] = [0.03, 0.15, 0.035]
    col[land & (a > 48)] = [0.075, 0.13, 0.06]
    col[land & (a > 64)] = [0.27, 0.26, 0.21]
    for la0, la1, lo0, lo1 in DESERTS:
        col[land & (lat > la0) & (lat < la1) & (lon > lo0) & (lon < lo1)] = [0.55, 0.38, 0.18]
    greenland = land & (lat > 61) & (lon > -56) & (lon < -20)
    col[(land & (lat < -62)) | greenland | ((~land) & (lat > 81))] = [0.80, 0.86, 0.90]
    col *= (1 + jitter * 0.09)[:, None]
    lifted = v * np.where(on_land(v), 1.004, 1.0)[:, None]
    surface = Mesh().add("vertex_earth", lifted[f], colors=col)

    sv, sf = icosphere(4)
    s = sv * 1.016
    shell = Mesh().add("atmosphere_shell", s[sf], normals=sv[sf])
    cloud_mesh = Mesh()
    k = rng.normal(size=(9, 3)) * 5.5
    ph = rng.uniform(0, 6.28, 9)
    noise = np.sin(cen * [1, 2.2, 1] @ k.T + ph).sum(1)
    pick = v[f][noise > 3.3] * 1.010
    cloud_mesh.add("cloud", pick)
    return surface, cloud_mesh, shell
