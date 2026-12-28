//! The shape of the land around a launch site. The picture asks for the same heights, so what looks like a hill is one.
//!
//! The land is level near the start, rises gently further out, and is level again where the painted planet takes over.
//! Real places have measured heights in place of invented hills. The app hands them over before the first flight there.

use crate::earth::{Compass, Planet};
use crate::math::{Vec3, smoothstep};
use libm::{floor, sqrt};
use std::collections::BTreeMap;
use std::sync::Mutex;

/// No invented hill is higher than this, m.
pub const HIGHEST: f64 = 400.0;

#[derive(Clone, Copy, Debug)]
struct Hills {
    high: f64,
    /// Level up to the first, full height from the second.
    from: [f64; 2],
    /// Full height up to the first, level from the second.
    to: [f64; 2],
    /// Length of the largest hills, m.
    wide: f64,
}

/// Measured heights on a square round a site, above the level of its pad.
#[derive(Debug)]
pub struct Grid {
    /// Squares along one side. There is one more height than squares.
    cells: usize,
    span_m: f64,
    heights: Vec<f32>,
    /// What belongs to the sea, not to a lake or to low land behind the beach.
    wet: Vec<bool>,
    highest: f64,
}

/// The pad stands on made ground: level up to the first, as it was from the second, m.
const MADE_GROUND: [f64; 2] = [260.0, 560.0];
/// Over the last stretch before the edge the heights go over into the level planet, m.
const EDGE: f64 = 2500.0;

static GRIDS: Mutex<BTreeMap<String, &'static Grid>> = Mutex::new(BTreeMap::new());

impl Grid {
    /// `altitudes` go east along each row, rows go south. The sea is what lies at zero and reaches the edge.
    pub fn learn(id: &str, span_m: f64, cells: usize, pad_m: f64, altitudes: &[f32]) -> Result<(), String> {
        let n = cells + 1;
        if cells < 2 || cells > 4096 || altitudes.len() != n * n || !(span_m > 0.0 && span_m < 70_000.0) {
            return Err("that map of the land is broken".into());
        }
        if altitudes.iter().any(|h| !(h.abs() < 9000.0)) {
            return Err("that map of the land has heights that cannot be".into());
        }
        let mut grids = GRIDS.lock().map_err(|_| "the maps cannot be reached")?;
        if grids.contains_key(id) {
            return Ok(());
        }
        let mut wet = vec![false; n * n];
        let mut next: Vec<usize> =
            (0..n).flat_map(|k| [k, n * (n - 1) + k, n * k, n * k + n - 1]).collect();
        while let Some(at) = next.pop() {
            if wet[at] || altitudes[at].abs() > 0.05 {
                continue;
            }
            wet[at] = true;
            let (r, c) = (at / n, at % n);
            next.extend((r > 0).then(|| at - n));
            next.extend((r + 1 < n).then(|| at + n));
            next.extend((c > 0).then(|| at - 1));
            next.extend((c + 1 < n).then(|| at + 1));
        }
        let heights: Vec<f32> = altitudes.iter().map(|h| h - pad_m as f32).collect();
        let highest = f64::from(heights.iter().copied().fold(0.0, f32::max));
        // Kept to the end: there are only a few, and every world made from now on points to them.
        let grid = Box::leak(Box::new(Self { cells, span_m, heights, wet, highest }));
        grids.insert(id.into(), grid);
        Ok(())
    }

    pub fn known(id: &str) -> Option<&'static Self> {
        GRIDS.lock().ok()?.get(id).copied()
    }

    /// The square's row and column, and how far into it. `None` outside.
    fn square(&self, east: f64, south: f64) -> Option<(usize, usize, f64, f64)> {
        let step = self.span_m / self.cells as f64;
        let (x, z) = (east / step + self.cells as f64 / 2.0, south / step + self.cells as f64 / 2.0);
        let most = self.cells as f64;
        if !(x >= 0.0 && z >= 0.0 && x < most && z < most) {
            return None;
        }
        Some((z as usize, x as usize, z - floor(z), x - floor(x)))
    }

    fn rise(&self, east: f64, south: f64, mound: &Mound) -> f64 {
        let Some((r, c, v, u)) = self.square(east, south) else { return 0.0 };
        let n = self.cells + 1;
        let h = |r: usize, c: usize| f64::from(self.heights[r * n + c]);
        let row = |r: usize| h(r, c) + (h(r, c + 1) - h(r, c)) * u;
        let d = sqrt(east * east + south * south);
        let edge = self.span_m / 2.0 - east.abs().max(south.abs());
        let natural = (row(r) + (row(r + 1) - row(r)) * v) * smooth(MADE_GROUND[0], MADE_GROUND[1], d);
        (natural - mound.drop(east, south)) * smooth(0.0, EDGE, edge)
    }

    /// The level of the sea there, or `Some(None)` on land. `None` outside the map.
    pub fn sea(&self, east: f64, south: f64, mound: &Mound) -> Option<Option<f64>> {
        let (r, c, v, u) = self.square(east, south)?;
        let n = self.cells + 1;
        // The corner next to it decides.
        let at = (r + usize::from(v > 0.5)) * n + c + usize::from(u > 0.5);
        Some(self.wet[at].then(|| self.rise(east, south, mound)))
    }
}

/// A raised pad with sloping sides. Its top is the level everything is measured from.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Mound {
    /// Half its top, east and south, m.
    pub half: [f64; 2],
    /// How far the sides reach out, and how high the top stands above the yard, m.
    pub spread: f64,
    pub high: f64,
}

impl Mound {
    /// How far the ground lies below the top there, m.
    fn drop(&self, east: f64, south: f64) -> f64 {
        if self.high <= 0.0 {
            return 0.0;
        }
        let out = (east.abs() - self.half[0]).max(south.abs() - self.half[1]);
        self.high * (out / self.spread.max(0.1)).clamp(0.0, 1.0)
    }
}

#[derive(Clone, Copy, Debug)]
enum Shape {
    Hills { seed: u32, hills: Hills },
    Measured(&'static Grid, Mound),
}

#[derive(Clone, Copy, Debug)]
pub struct Land {
    foot: Vec3,
    compass: Compass,
    shape: Shape,
}

fn smooth(from: f64, to: f64, x: f64) -> f64 {
    smoothstep(((x - from) / (to - from)).clamp(0.0, 1.0))
}

fn mix(mut h: u32) -> u32 {
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}

impl Land {
    /// `None` where the land is level. The seed follows from the place, so each has its own hills, the same every time.
    pub fn around(
        planet: &Planet,
        latitude_deg: f64,
        longitude_deg: f64,
        ground_m: f64,
        surface: &str,
    ) -> Option<Self> {
        let hills = match surface {
            "desert_soil" => {
                Hills { high: 170.0, from: [1500.0, 4200.0], to: [9000.0, 14_000.0], wide: 2900.0 }
            }
            // A dry lake is as level as a table, with mountains around it.
            "dry_lakebed" => {
                Hills { high: 380.0, from: [3300.0, 7000.0], to: [10_000.0, 15_000.0], wide: 3700.0 }
            }
            _ => return None,
        };
        let foot = planet.position(latitude_deg, longitude_deg, ground_m);
        let place = |deg: f64| floor(deg * 1000.0) as i64 as u32;
        let seed = mix(place(latitude_deg).wrapping_mul(0x9e37_79b9) ^ place(longitude_deg));
        Some(Self { foot, compass: planet.locate(foot).1, shape: Shape::Hills { seed, hills } })
    }

    /// A real place, by the name its heights were learned under. `ground_m` is the level of the pad's top.
    pub fn measured(
        planet: &Planet,
        latitude_deg: f64,
        longitude_deg: f64,
        ground_m: f64,
        id: &str,
        mound: Mound,
    ) -> Option<Self> {
        let grid = Grid::known(id)?;
        let foot = planet.position(latitude_deg, longitude_deg, ground_m);
        Some(Self { foot, compass: planet.locate(foot).1, shape: Shape::Measured(grid, mound) })
    }

    /// Nothing around the site is higher than this above its level, m.
    pub fn highest(&self) -> f64 {
        match self.shape {
            Shape::Hills { .. } => HIGHEST,
            Shape::Measured(g, _) => g.highest,
        }
    }

    /// Height above the level of the site, m, this far east and south of it.
    pub fn rise(&self, east: f64, south: f64) -> f64 {
        match &self.shape {
            Shape::Hills { seed, hills } => hills.rise(*seed, east, south),
            Shape::Measured(g, m) => g.rise(east, south, m),
        }
    }

    /// The same, for a place in the planet-fixed frame.
    pub fn rise_at(&self, position: Vec3) -> f64 {
        let p = position - self.foot;
        // The other side of the planet has the same directions.
        if p.dot(self.compass.up) < -50_000.0 {
            return 0.0;
        }
        self.rise(p.dot(self.compass.east), -p.dot(self.compass.north))
    }
}

impl Hills {
    fn corner(seed: u32, x: i32, z: i32, layer: u32) -> f64 {
        let h =
            mix(seed
                ^ mix((x as u32).wrapping_mul(0x9e37_79b9) ^ mix((z as u32).wrapping_add(layer << 24))));
        f64::from(h) / f64::from(u32::MAX)
    }

    /// Smooth ups and downs between 0 and 1.
    fn wave(seed: u32, x: f64, z: f64, layer: u32) -> f64 {
        let (i, k) = (floor(x), floor(z));
        let soft = |f: f64| f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        let (u, w, i, k) = (soft(x - i), soft(z - k), i as i32, k as i32);
        let row = |k: i32| {
            let a = Self::corner(seed, i, k, layer);
            a + (Self::corner(seed, i + 1, k, layer) - a) * u
        };
        let a = row(k);
        a + (row(k + 1) - a) * w
    }

    fn rise(&self, seed: u32, east: f64, south: f64) -> f64 {
        let (h, d) = (self, sqrt(east * east + south * south));
        if d <= h.from[0] || d >= h.to[1] {
            return 0.0;
        }
        let (x, z) = (east / h.wide, south / h.wide);
        let much = 0.6 * Self::wave(seed, x, z, 1)
            + 0.27 * Self::wave(seed, x * 2.3 + 5.2, z * 2.3 + 1.7, 2)
            + 0.13 * Self::wave(seed, x * 5.1 + 2.9, z * 5.1 + 8.3, 3);
        let ring = smooth(h.from[0], h.from[1], d) * (1.0 - smooth(h.to[0], h.to[1], d));
        // Wide valleys, rounded tops.
        h.high * ring * smooth(0.28, 0.85, much)
    }
}
