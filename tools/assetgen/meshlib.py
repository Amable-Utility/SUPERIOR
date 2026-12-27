"""Small mesh builder and GLB writer. Units are metres, +Y is up (glTF 2.0)."""
import json
import struct

import numpy as np

CREASE_COS = np.cos(np.radians(35))


class Mesh:
    """Triangles grouped by material. Each triangle keeps its own vertices."""

    def __init__(self):
        self.groups = {}

    def add(self, material, tris, normals=None, colors=None):
        """tris: (n,3,3). Flat normals are used if none are given.

        Triangles are re-wound to agree with the supplied normals. Without
        normals the caller's counter-clockwise winding is authoritative.
        """
        tris = np.asarray(tris, float)
        face = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
        area = np.linalg.norm(face, axis=1)
        keep = area > 1e-14
        tris, face, area = tris[keep], face[keep], area[keep]
        if normals is None:
            normals = np.repeat((face / area[:, None])[:, None], 3, axis=1)
        else:
            normals = np.asarray(normals, float)[keep]
            flip = (face * normals.sum(1)).sum(1) < 0
            tris[flip] = tris[flip][:, ::-1]
            normals = normals.copy()
            normals[flip] = normals[flip][:, ::-1]
        if colors is not None:
            colors = np.asarray(colors, float)[keep]
        self.groups.setdefault(material, []).append((tris, normals, colors))
        return self

    def merge(self, other, offset=(0, 0, 0), rot=None):
        rot = np.eye(3) if rot is None else rot
        for mat, chunks in other.groups.items():
            for t, n, c in chunks:
                self.groups.setdefault(mat, []).append(
                    (t @ rot.T + np.asarray(offset, float), n @ rot.T, c))
        return self

    def bounds(self):
        pts = np.concatenate([t.reshape(-1, 3) for g in self.groups.values() for t, _, _ in g])
        return pts.min(0), pts.max(0)

    def triangle_count(self):
        return sum(len(t) for g in self.groups.values() for t, _, _ in g)


def rot_y(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def rot_x(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def lathe(mesh, material, profile, seg=48, smooth=True):
    """Revolve (radius, y) points about +Y. Outside lies to the right of travel
    when moving up, so a closed solid runs bottom centre -> side -> top centre."""
    p = np.asarray(profile, float)
    d = np.diff(p, axis=0)
    length = np.linalg.norm(d, axis=1)
    keep = length > 1e-9
    p = np.concatenate([p[:-1][keep], p[-1:]])
    d, length = d[keep], length[keep]
    sn = np.stack([d[:, 1], -d[:, 0]], 1) / length[:, None]
    ang = np.linspace(0, 2 * np.pi, seg + 1)
    ang[-1] = 0.0  # close the seam exactly
    ca, sa = np.cos(ang), np.sin(ang)

    def ring(pt, n):
        pos = np.stack([pt[0] * ca, np.full_like(ca, pt[1]), pt[0] * sa], 1)
        nor = np.stack([n[0] * ca, np.full_like(ca, n[1]), n[0] * sa], 1)
        return pos, nor

    for i in range(len(d)):
        n0 = n1 = sn[i]
        if smooth and i > 0 and sn[i] @ sn[i - 1] > CREASE_COS:
            n0 = sn[i] + sn[i - 1]
            n0 = n0 / np.linalg.norm(n0)
        if smooth and i < len(d) - 1 and sn[i] @ sn[i + 1] > CREASE_COS:
            n1 = sn[i] + sn[i + 1]
            n1 = n1 / np.linalg.norm(n1)
        (a, na), (b, nb) = ring(p[i], n0), ring(p[i + 1], n1)
        t = np.concatenate([np.stack([a[:-1], b[:-1], b[1:]], 1),
                            np.stack([a[:-1], b[1:], a[1:]], 1)])
        n = np.concatenate([np.stack([na[:-1], nb[:-1], nb[1:]], 1),
                            np.stack([na[:-1], nb[1:], na[1:]], 1)])
        mesh.add(material, t, n)
    return mesh


def cylinder(mesh, material, r, y0, y1, seg=48, r_top=None):
    r_top = r if r_top is None else r_top
    return lathe(mesh, material, [(0, y0), (r, y0), (r_top, y1), (0, y1)], seg)


def tube(mesh, material, r_out, r_in, y0, y1, seg=48):
    return lathe(mesh, material,
                 [(r_in, y0), (r_out, y0), (r_out, y1), (r_in, y1), (r_in, y0)], seg)


def quads(mesh, material, q):
    q = np.asarray(q, float)
    return mesh.add(material, np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]))


def box(mesh, material, center, size, rot=None):
    s = np.asarray(size, float) / 2
    v = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]) * s
    if rot is not None:
        v = v @ rot.T
    v = v + np.asarray(center, float)
    f = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
    return quads(mesh, material, v[np.array(f)])


def strut(mesh, material, a, b, r, seg=8):
    """Cylinder from point a to point b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    length = np.linalg.norm(d)
    y = d / length
    ref = np.array([1.0, 0, 0]) if abs(y[0]) < 0.9 else np.array([0, 0, 1.0])
    x = np.cross(y, ref)
    x /= np.linalg.norm(x)
    m = cylinder(Mesh(), material, r, 0, length, seg)
    return mesh.merge(m, a, np.stack([x, y, np.cross(x, y)], 1))


def loft(mesh, material, rings):
    """Join equal-length closed loops of points and cap both ends (convex)."""
    rings = np.asarray(rings, float)
    center = rings.reshape(-1, 3).mean(0)
    tris = []
    for a, b in zip(rings[:-1], rings[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            tris += [[a[i], a[j], b[j]], [a[i], b[j], b[i]]]
    for r in (rings[0], rings[-1]):
        tris += [[r[0], r[i], r[i + 1]] for i in range(1, len(r) - 1)]
    tris = np.array(tris)
    out = tris.mean(1) - center
    face = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    flip = (face * out).sum(1) < 0
    tris[flip] = tris[flip][:, ::-1]
    return mesh.add(material, tris)


def icosphere(subdiv):
    g = (1 + 5 ** 0.5) / 2
    v = [(-1, g, 0), (1, g, 0), (-1, -g, 0), (1, -g, 0), (0, -1, g), (0, 1, g),
         (0, -1, -g), (0, 1, -g), (g, 0, -1), (g, 0, 1), (-g, 0, -1), (-g, 0, 1)]
    v = [np.array(p) / np.linalg.norm(p) for p in v]
    f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4),
         (11, 10, 2), (10, 7, 6), (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8),
         (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    for _ in range(subdiv):
        cache, out = {}, []

        def mid(a, b):
            k = (min(a, b), max(a, b))
            if k not in cache:
                m = v[a] + v[b]
                v.append(m / np.linalg.norm(m))
                cache[k] = len(v) - 1
            return cache[k]

        for a, b, c in f:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            out += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
        f = out
    return np.array(v), np.array(f)


def write_glb(path, nodes, materials, extras=None):
    """nodes: list of (name, Mesh, translation, extras) under one root node."""
    blob = bytearray()
    g = {"asset": {"version": "2.0", "generator": "SUPERIOR assetgen"},
         "scene": 0, "scenes": [{"nodes": [0]}],
         "nodes": [{"name": path.stem, "children": []}],
         "meshes": [], "materials": [], "accessors": [], "bufferViews": [], "buffers": []}
    if extras:
        g["nodes"][0]["extras"] = extras
    used = {}

    def accessor(arr, ctype, kind, target, minmax=False, normalized=False):
        while len(blob) % 4:
            blob.append(0)
        raw = arr.tobytes()
        g["bufferViews"].append({"buffer": 0, "byteOffset": len(blob),
                                 "byteLength": len(raw), "target": target})
        blob.extend(raw)
        a = {"bufferView": len(g["bufferViews"]) - 1, "componentType": ctype,
             "count": len(arr), "type": kind}
        if minmax:
            a["min"], a["max"] = arr.min(0).tolist(), arr.max(0).tolist()
        if normalized:
            a["normalized"] = True
        g["accessors"].append(a)
        return len(g["accessors"]) - 1

    for name, mesh, translation, node_extras in nodes:
        prims = []
        for mat, chunks in mesh.groups.items():
            if mat not in used:
                used[mat] = len(g["materials"])
                g["materials"].append(gltf_material(mat, materials[mat]["render"]))
            pos = np.concatenate([c[0].reshape(-1, 3) for c in chunks]).astype("<f4")
            nor = np.concatenate([c[1].reshape(-1, 3) for c in chunks])
            nor = (nor / np.linalg.norm(nor, axis=1, keepdims=True)).astype("<f4")
            table = np.concatenate([pos, nor], 1)
            col = None
            if chunks[0][2] is not None:
                rgb = np.concatenate([np.repeat(c[2][:, None], 3, 1).reshape(-1, 3) for c in chunks])
                col = np.concatenate([rgb, np.ones((len(rgb), 1))], 1)
                table = np.concatenate([table, col.astype("<f4")], 1)
            table = np.round(table, 6)
            _, first, inverse = np.unique(table, axis=0, return_index=True, return_inverse=True)
            order = np.argsort(first)
            rank = np.empty_like(order)
            rank[order] = np.arange(len(order))
            keep, idx = first[order], rank[inverse.reshape(-1)]
            attrs = {"POSITION": accessor(pos[keep], 5126, "VEC3", 34962, True),
                     "NORMAL": accessor(nor[keep], 5126, "VEC3", 34962)}
            if col is not None:
                c8 = np.round(np.clip(col[keep], 0, 1) * 255).astype("u1")
                attrs["COLOR_0"] = accessor(c8, 5121, "VEC4", 34962, normalized=True)
            small = len(keep) < 65535
            ind = accessor(idx.astype("<u2" if small else "<u4"), 5123 if small else 5125,
                           "SCALAR", 34963)
            prims.append({"attributes": attrs, "indices": ind, "material": used[mat]})
        g["meshes"].append({"name": name, "primitives": prims})
        node = {"name": name, "mesh": len(g["meshes"]) - 1}
        if any(translation):
            node["translation"] = [float(x) for x in translation]
        if node_extras:
            node["extras"] = node_extras
        g["nodes"].append(node)
        g["nodes"][0]["children"].append(len(g["nodes"]) - 1)
    while len(blob) % 4:
        blob.append(0)
    g["buffers"].append({"byteLength": len(blob)})
    js = json.dumps(g, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(blob))
                     + struct.pack("<I4s", len(js), b"JSON") + js
                     + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))


def gltf_material(name, r):
    m = {"name": name, "pbrMetallicRoughness": {
        "baseColorFactor": list(r["color"]) + [r.get("alpha", 1.0)],
        "metallicFactor": r["metallic"], "roughnessFactor": r["roughness"]}}
    if r.get("alpha", 1.0) < 1:
        m["alphaMode"] = "BLEND"
    if r.get("double_sided"):
        m["doubleSided"] = True
    if "emissive" in r:
        m["emissiveFactor"] = r["emissive"]
    return m
