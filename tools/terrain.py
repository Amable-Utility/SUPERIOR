"""Makes the land round the launch sites from measured data: `python tools/terrain.py <folder for downloads> [site]`.

Heights: Copernicus DEM GLO-30, 30 m apart. Colour: Copernicus Sentinel-2 level 2A, 10 m apart, middle value of the
clearest days, with the light of the day taken out as far as the slopes explain it. Both are open data on Amazon S3.
Needs numpy, pillow, tifffile and imagecodecs. Only the tiles inside each window are fetched.

Writes `assets/terrain/<site>.json` (heights) and `assets/terrain/<site>_colour.webp`. The map is a square of SPAN
metres with the pad in the middle, columns going east and rows going south, along the level at the pad.
"""
import base64
import http.client
import io
import json
import math
import sys
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import tifffile
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DEM = "https://copernicus-dem-30m.s3.amazonaws.com/{0}/{0}.tif"
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/"
SPAN = 40_960.0
CELLS = 1280
PIXELS = 4096
#: White in the picture stands for this share of light given back.
WHITE = 0.5
A, F = 6378137.0, 1 / 298.257223563

SITES = {
    "kauai": dict(at=(22.078, -159.762), zone=4, dem=["N22_00_W160_00", "N21_00_W160_00"], scenes=[
        "4/Q/DK/2025/5/S2B_4QDK_20250502_0_L2A", "4/Q/DK/2025/3/S2B_4QDK_20250303_0_L2A",
        "4/Q/DK/2023/6/S2A_4QDK_20230627_0_L2A", "4/Q/DK/2024/6/S2A_4QDK_20240611_0_L2A",
        "4/Q/DK/2023/8/S2B_4QDK_20230801_0_L2A"]),
    "alvord": dict(at=(42.55, -118.47), zone=11, dem=["N42_00_W119_00"], scenes=[
        "11/T/LH/2024/9/S2B_11TLH_20240922_0_L2A"]),
    "wadi_rum": dict(at=(29.55, 35.42), zone=36, dem=["N29_00_E035_00"], scenes=[
        "36/R/YT/2024/7/S2A_36RYT_20240723_0_L2A"]),
}


def fetch(url, first, last):
    for turn in range(4):
        try:
            ask = urllib.request.Request(url, headers={"Range": f"bytes={first}-{last}"})
            return urllib.request.urlopen(ask, timeout=60).read()
        except (OSError, http.client.HTTPException) as e:
            if turn == 3:
                raise RuntimeError(f"{url}: {e}") from e


def window(url, x0, x1, y0, y1):
    """The part of a remote picture between these map coordinates, and the west and north edge of what came."""
    p = tifffile.TiffFile(io.BytesIO(fetch(url, 0, 400_000))).pages[0]
    size, tie = p.tags["ModelPixelScaleTag"].value[0], p.tags["ModelTiepointTag"].value
    west, north = tie[3], tie[4]
    c0, c1 = max(0, int((x0 - west) / size)), min(p.imagewidth, math.ceil((x1 - west) / size))
    r0, r1 = max(0, int((north - y1) / size)), min(p.imagelength, math.ceil((north - y0) / size))
    out = np.zeros((r1 - r0, c1 - c0), p.dtype)
    across, tw, th = math.ceil(p.imagewidth / p.tilewidth), p.tilewidth, p.tilelength

    def one(tile):
        r, c = tile
        i = r * across + c
        if not p.databytecounts[i]:
            return
        raw = fetch(url, p.dataoffsets[i], p.dataoffsets[i] + p.databytecounts[i] - 1)
        d = np.squeeze(p.decode(raw, i)[0])
        y, x = r * th, c * tw
        a0, a1, b0, b1 = max(y, r0), min(y + d.shape[0], r1), max(x, c0), min(x + d.shape[1], c1)
        out[a0 - r0:a1 - r0, b0 - c0:b1 - c0] = d[a0 - y:a1 - y, b0 - x:b1 - x]

    rows, columns = range(r0 // th, (r1 - 1) // th + 1), range(c0 // tw, (c1 - 1) // tw + 1)
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(one, [(r, c) for r in rows for c in columns]))
    return out, west + c0 * size, north - r0 * size, size


def places(at, n):
    """Latitude and longitude of n x n points of the square, from steps along the level at the pad."""
    half, (lat, lon) = SPAN / 2, map(math.radians, at)
    e2 = F * (2 - F)
    ax = np.linspace(-half, half, n)
    east, north = np.meshgrid(ax, -ax)
    s, c = math.sin(lat), math.cos(lat)
    big = A / math.sqrt(1 - e2 * s * s)
    sl, cl = math.sin(lon), math.cos(lon)
    # The square is flat and touches the ground at the pad. Its points are dropped straight down.
    x = big * c * cl - sl * east - s * cl * north
    y = big * c * sl + cl * east - s * sl * north
    z = big * (1 - e2) * s + c * north
    p = np.hypot(x, y)
    la = np.arctan2(z, p * (1 - e2))
    for _ in range(4):
        h = p / np.cos(la) - A / np.sqrt(1 - e2 * np.sin(la) ** 2)
        big = A / np.sqrt(1 - e2 * np.sin(la) ** 2)
        la = np.arctan2(z, p * (1 - e2 * big / (big + h)))
    return np.degrees(la), np.degrees(np.arctan2(y, x))


def utm(lat, lon, zone):
    """Universal Transverse Mercator, north. Series of Snyder, Map projections, USGS Professional Paper 1395, 1987."""
    e, k = F * (2 - F), 0.9996
    ep, p, l = e / (1 - e), np.radians(lat), np.radians(lon - (zone * 6 - 183))
    s, c, t = np.sin(p), np.cos(p), np.tan(p) ** 2
    n, q, a = A / np.sqrt(1 - e * s * s), ep * c * c, l * c
    m = A * ((1 - e / 4 - 3 * e**2 / 64 - 5 * e**3 / 256) * p
             - (3 * e / 8 + 3 * e**2 / 32 + 45 * e**3 / 1024) * np.sin(2 * p)
             + (15 * e**2 / 256 + 45 * e**3 / 1024) * np.sin(4 * p) - 35 * e**3 / 3072 * np.sin(6 * p))
    x = k * n * (a + (1 - t + q) * a**3 / 6 + (5 - 18 * t + t * t + 72 * q - 58 * ep) * a**5 / 120) + 5e5
    y = k * (m + n * np.tan(p) * (a * a / 2 + (5 - t + 9 * q + 4 * q * q) * a**4 / 24
                                  + (61 - 58 * t + t * t + 600 * q - 330 * ep) * a**6 / 720))
    return x, y


def read(a, row, column):
    """Values between the pixels."""
    r, c = np.clip(row, 0, a.shape[0] - 1.001), np.clip(column, 0, a.shape[1] - 1.001)
    i, k = r.astype(int), c.astype(int)
    u, v = r - i, c - k
    a = a.astype(np.float32)
    return (a[i, k] * (1 - v) + a[i, k + 1] * v) * (1 - u) + (a[i + 1, k] * (1 - v) + a[i + 1, k + 1] * v) * u


def heights(site, folder):
    lat, lon = places(site["at"], CELLS + 1)
    out = np.zeros(lat.shape)
    for tile in site["dem"]:
        name = f"Copernicus_DSM_COG_10_{tile}_DEM"
        path = folder / (name + ".tif")
        if not path.exists():
            path.write_bytes(urllib.request.urlopen(DEM.format(name), timeout=300).read())
        a = tifffile.imread(path)
        south = int(tile[1:3]) * (1 if tile[0] == "N" else -1)
        west = int(tile[8:11]) * (1 if tile[7] == "E" else -1)
        here = (lat >= south) & (lat < south + 1) & (lon >= west) & (lon < west + 1)
        z = read(a, (south + 1 - lat) * a.shape[0] - 0.5, (lon - west) * a.shape[1] - 0.5)
        out[here] = z[here]
    return out


def colour(site, high, folder):
    lat, lon = places(site["at"], PIXELS)
    x, y = utm(lat, lon, site["zone"])
    box = x.min() - 100, x.max() + 100, y.min() - 100, y.max() + 100
    step = SPAN / CELLS
    down, right = np.gradient(high, step)
    n = np.stack([-right, down, np.ones_like(high)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    grid = np.linspace(0, CELLS, PIXELS)
    rows, columns = np.meshgrid(grid, grid, indexing="ij")
    days, plain = [], []
    for scene in site["scenes"]:
        facts = json.loads(fetch(f"{S2}{scene}/{scene.split('/')[-1]}.json", 0, 200_000))["properties"]
        # Newer pictures carry 1,000 counts more than the light, unless the archive has taken them off.
        extra = 0 if facts.get("earthsearch:boa_offset_applied", True) else 1000
        sun, way = math.radians(facts["view:sun_elevation"]), math.radians(facts["view:sun_azimuth"])
        lit = n @ np.array([math.cos(sun) * math.sin(way), math.cos(sun) * math.cos(way), math.sin(sun)])
        # A quarter of the light comes from the sky. Shadows thrown by ridges stay in the picture.
        light = read(0.25 + 0.75 * np.clip(lit, 0, 1) / math.sin(sun), rows, columns).clip(0.72, 1.25)
        bands = []
        for band in ("B04", "B03", "B02"):
            keep = folder / f"{scene.split('/')[-1]}_{band}_{site['name']}.npz"
            if not keep.exists():
                a, west, north, size = window(f"{S2}{scene}/{band}.tif", *box)
                np.savez(keep, a=a, at=[west, north, size])
            f = np.load(keep)
            west, north, size = f["at"]
            bands.append(read(f["a"], (north - y) / size - 0.5, (x - west) / size - 0.5))
        a, west, north, size = window(f"{S2}{scene}/SCL.tif", *box)
        kind = a[((north - y) / size).astype(int).clip(0, a.shape[0] - 1), ((x - west) / size).astype(int).clip(0, a.shape[1] - 1)]
        share = (np.stack(bands, -1) - extra).clip(0) / 10_000 / light[..., None]
        # Pixels the satellite could not read stand at nothing.
        share[share.min(-1) <= 0] = np.nan
        plain.append(share.astype(np.float16))
        share[np.isin(kind, (0, 1, 3, 8, 9, 10))] = np.nan
        days.append(share.astype(np.float16))
        print("  ", scene.split("/")[-1], f"sun {math.degrees(sun):.0f} deg, {np.isnan(share[..., 0]).mean():.1%} clouded", flush=True)
    if len(days) == 1:
        out = days[0].astype(np.float32)
    else:
        out = np.empty(days[0].shape, np.float32)
        for r in range(0, PIXELS, 256):
            out[r:r + 256] = np.nanmedian(np.stack([d[r:r + 256] for d in days]).astype(np.float32), 0)
    # Bright sand and surf pass for cloud on every day. There the cloud mask is not asked.
    gone = np.isnan(out[..., 0])
    if gone.any():
        there = np.stack([d[gone] for d in plain]).astype(np.float32)
        out[gone] = np.nan_to_num(np.nanmedian(there, 0), nan=0.2)
    v = (out / WHITE).clip(0, 1)
    v = np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)
    return Image.fromarray((v * 255 + 0.5).astype("uint8"))


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(exist_ok=True, parents=True)
    goal = ROOT / "assets/terrain"
    goal.mkdir(exist_ok=True)
    for name in sys.argv[2:] or SITES:
        site = {**SITES[name], "name": name}
        high = heights(site, folder)
        # Tenths of a metre, each as the change from its western neighbour, which packs far better.
        tenths = np.round(high * 10).astype(np.int32)
        steps = np.diff(tenths, axis=1, prepend=0)
        steps[1:, 0] = np.diff(tenths[:, 0])
        packed = zlib.compress(steps.astype("<i2").tobytes(), 9)
        middle = high[CELLS // 2, CELLS // 2]
        facts = {"schema": "superior/terrain@1", "id": name, "latitude_deg": site["at"][0], "longitude_deg": site["at"][1],
                 "span_m": SPAN, "cells": CELLS, "unit_m": 0.1, "pad_m": round(float(middle), 1),
                 "heights": base64.b64encode(packed).decode()}
        (goal / f"{name}.json").write_text(json.dumps(facts))
        print(f"{name}: {high.min():.0f} to {high.max():.0f} m, pad at {middle:.1f} m, {len(packed) / 1e6:.2f} MB", flush=True)
        colour(site, high, folder).save(goal / f"{name}_colour.webp", quality=82, method=6)


if __name__ == "__main__":
    main()
