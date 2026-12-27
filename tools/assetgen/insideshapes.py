"""Small shapes shared by the insides of tanks, stages and cabins."""
import math

import numpy as np

from meshlib import Mesh, icosphere, lathe


def cut(mesh):
    """Mark a piece that wraps around others: a cutaway view removes its near half (z > 0)."""
    mesh.cut = True
    return mesh


def spot(radius, angle, y=0.0):
    """A place on a circle around the axis."""
    return np.array([radius * math.cos(angle), y, radius * math.sin(angle)])


def sphere(r, at, mat="titanium_grey", m=None, detail=2):
    v, f = icosphere(detail)
    return (m or Mesh()).add(mat, v[f] * r + np.asarray(at, float), v[f])


def ball_volume(v):
    return (3 * v / (4 * math.pi)) ** (1 / 3)


def bottle(r, y0, y1, at=(0, 0, 0), mat="titanium_grey", dome=None, m=None, seg=28):
    """Tank with rounded ends standing between y0 and y1."""
    d = r if dome is None else dome
    a = np.linspace(0, math.pi / 2, 7)
    low = [(r * math.sin(t), y0 + d * (1 - math.cos(t))) for t in a]
    high = [(x, y0 + y1 - y) for x, y in low[::-1]]
    return (m or Mesh()).merge(lathe(Mesh(), mat, low + high, seg), at)


def pipe(points, r, mat="stainless_304", m=None, seg=12, bend=0.35):
    """Round pipe through the points, with rounded corners."""
    p = [np.asarray(q, float) for q in points]
    path = [p[0]]
    for a, b, c in zip(p, p[1:], p[2:]):
        k = min(bend, 0.45 * np.linalg.norm(b - a), 0.45 * np.linalg.norm(c - b))
        s, e = b + (a - b) / np.linalg.norm(a - b) * k, b + (c - b) / np.linalg.norm(c - b) * k
        path += [(1 - t) ** 2 * s + 2 * t * (1 - t) * b + t * t * e for t in np.linspace(0, 1, 6)]
    path = np.array(path + [p[-1]])
    step = np.gradient(path, axis=0)
    step /= np.linalg.norm(step, axis=1, keepdims=True)
    side = np.cross(step[0], [1, 0, 0] if abs(step[0][0]) < 0.9 else [0, 0, 1])
    a = np.linspace(0, 2 * math.pi, seg + 1)
    ring, out = [], []
    for at, t in zip(path, step):
        side = side - t * (side @ t)
        side /= np.linalg.norm(side)
        n = np.outer(np.cos(a), side) + np.outer(np.sin(a), np.cross(t, side))
        ring.append(at + n * r), out.append(n)
    ring, out = np.array(ring), np.array(out)

    def corners(x):
        lo, hi = x[:-1], x[1:]
        return np.concatenate([np.stack([lo[:, :-1], hi[:, :-1], hi[:, 1:]], 2).reshape(-1, 3, 3),
                               np.stack([lo[:, :-1], hi[:, 1:], lo[:, 1:]], 2).reshape(-1, 3, 3)])
    return (m or Mesh()).add(mat, corners(ring), corners(out))
