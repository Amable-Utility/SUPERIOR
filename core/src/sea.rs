//! Where there is sea instead of ground. Near a launch site on a coast a drawn shoreline counts, which the picture
//! follows too; everywhere else a map of the Earth in cells of half a degree.

use crate::earth::{Compass, Planet};
use crate::land::{Grid, Mound};
use crate::math::Vec3;
use libm::{asin, atan2, exp, sin, sqrt};
use std::f64::consts::PI;
use std::sync::OnceLock;

/// Closer to the site than this, its own shoreline counts, m.
const NEAR: f64 = 40_000.0;
/// How far the sea lies below the cliffs of the invented coast, m.
const CLIFFS: f64 = 35.0;

#[derive(Clone, Copy, Debug)]
enum Shore {
    /// No sea near the site.
    None,
    Beach,
    Cliffs,
    /// The sea of a measured map of the land.
    Measured(&'static Grid, Mound),
}

#[derive(Clone, Copy, Debug)]
pub struct Sea {
    foot: Vec3,
    compass: Compass,
    shore: Shore,
}

#[derive(serde::Deserialize)]
struct Map {
    rows: Vec<Vec<u16>>,
}

fn map() -> &'static Map {
    static MAP: OnceLock<Map> = OnceLock::new();
    MAP.get_or_init(|| {
        let text = include_str!("../../assets/environment/sea.json");
        serde_json::from_str(text).expect("the map of the sea is checked by a test")
    })
}

/// How far east of the pad the beach is at this place south of it, m.
fn beach(z: f64) -> f64 {
    1250.0 + 90.0 * sin(z / 410.0 + 0.4) + 60.0 * sin(z / 1130.0 + 2.0) + 0.12 * z
}

/// The same for the invented cliff coast. The numbers are those of `app/src/view/coastline.ts`.
fn cliffs(z: f64) -> f64 {
    const WAVES: [[f64; 3]; 3] = [[38.0, 143.0, 0.7], [17.0, 51.0, 2.1], [8.0, 19.0, 0.0]];
    const BUMPS: [[f64; 3]; 9] = [
        [-105.0, 390.0, 85.0],
        [340.0, 720.0, 115.0],
        [-90.0, 1060.0, 120.0],
        [700.0, 1950.0, 330.0],
        [-160.0, -340.0, 200.0],
        [450.0, -1500.0, 400.0],
        [1200.0, 4500.0, 700.0],
        [-400.0, 3000.0, 600.0],
        [1900.0, 9000.0, 1400.0],
    ];
    let waves: f64 = WAVES.iter().map(|[k, l, at]| k * sin(z / l + at)).sum();
    let bumps: f64 = BUMPS.iter().map(|[k, at, w]| k * exp(-((z - at) / w) * ((z - at) / w))).sum();
    208.0 + waves + bumps
}

/// Whether the map has sea there. Angles in radians.
fn mapped(latitude: f64, longitude: f64) -> bool {
    let rows = &map().rows;
    let row = ((0.5 - latitude / PI) * rows.len() as f64).clamp(0.0, rows.len() as f64 - 1.0) as usize;
    let mut left = ((longitude / (2.0 * PI) + 0.5) * 2.0 * rows.len() as f64) as i64;
    for (k, run) in rows[row].iter().enumerate() {
        left -= i64::from(*run);
        if left < 0 {
            return k % 2 == 0;
        }
    }
    false
}

impl Sea {
    pub fn around(
        planet: &Planet,
        latitude_deg: f64,
        longitude_deg: f64,
        ground_m: f64,
        surface: &str,
    ) -> Self {
        let foot = planet.position(latitude_deg, longitude_deg, ground_m);
        let shore = match surface {
            "coast" => Shore::Beach,
            "cliffs" => Shore::Cliffs,
            _ => Shore::None,
        };
        Self { foot, compass: planet.locate(foot).1, shore }
    }

    /// The sea of a real place, by the name its heights were learned under.
    pub fn measured(
        planet: &Planet,
        latitude_deg: f64,
        longitude_deg: f64,
        ground_m: f64,
        id: &str,
        mound: Mound,
    ) -> Option<Self> {
        let shore = Shore::Measured(Grid::known(id)?, mound);
        let foot = planet.position(latitude_deg, longitude_deg, ground_m);
        Some(Self { foot, compass: planet.locate(foot).1, shore })
    }

    /// Height of the sea's surface above the level of the site, for a place in the planet-fixed frame. `None` on land.
    pub fn level(&self, position: Vec3) -> Option<f64> {
        let p = position - self.foot;
        let (east, south) = (p.dot(self.compass.east), -p.dot(self.compass.north));
        if p.dot(self.compass.up) > -50_000.0 && sqrt(east * east + south * south) < NEAR {
            let drawn = match self.shore {
                Shore::None => Some(None),
                Shore::Beach => Some((east > beach(south)).then_some(0.0)),
                Shore::Cliffs => Some((east > cliffs(south)).then_some(-CLIFFS)),
                Shore::Measured(g, ref m) => g.sea(east, south, m),
            };
            if let Some(level) = drawn {
                return level;
            }
        }
        let far = position.norm().max(1.0);
        // The rest of the planet lies as high as the site, so the sea does too.
        mapped(asin(position.z / far), atan2(position.y, position.x)).then_some(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_map_is_whole_and_knows_some_places() {
        assert!(map().rows.len() == 360 && map().rows.iter().all(|r| r.iter().sum::<u16>() == 720));
        let sea = |lat: f64, lon: f64| mapped(lat.to_radians(), lon.to_radians());
        for (lat, lon) in [(0.0, -30.0), (30.0, -70.0), (-40.0, 90.0), (20.0, -160.0), (0.0, 0.0)] {
            assert!(sea(lat, lon), "{lat} {lon} is sea");
        }
        for (lat, lon) in [(23.0, 10.0), (40.0, -100.0), (-25.0, 135.0), (55.0, 90.0), (-10.0, -55.0)] {
            assert!(!sea(lat, lon), "{lat} {lon} is land");
        }
    }
}
