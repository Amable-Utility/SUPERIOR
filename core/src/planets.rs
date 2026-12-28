//! The Sun and the planets: where they are, how fast they go, how they turn and how they pull.
//!
//! Paths round the Sun: "Approximate positions of the planets", E. M. Standish and J. G. Williams, JPL, table 1, an
//! ellipse for each planet that changes slowly, good from 1800 to 2050. Sizes, turning and gravity: NASA's planetary
//! fact sheets. The ellipses of Uranus and Neptune fit the centre of mass of the whole system better than the Sun,
//! which circles it within 1.5 million km; from the Earth that is less than a minute of arc and is left as it is. Axes: Earth's equator and spring point of the year 2000, x to the spring point, z north. Time zero is
//! 20 March 2025, 9:01 UTC, as everywhere in the game's sky.

use crate::math::{Vec3, vec3};
use libm::{cos, sin, sqrt};
use serde::Serialize;

pub const AU: f64 = 149_597_870_700.0;
/// Gravity times mass of the Sun, m3/s2, and its average radius.
pub const SUN_MU: f64 = 1.327_12e20;
pub const SUN_RADIUS: f64 = 695_700e3;
const DAY: f64 = 86_400.0;
/// Centuries from 1 January 2000, 12:00, to time zero.
const START: f64 = (2_460_754.876_495 - 2_451_545.0) / 36_525.0;
/// Tilt of the Earth's axis at the start of 2000.
const TILT_DEG: f64 = 23.439_28;

/// Half the length of the ellipse in Sun distances, how far it is from a circle, tilt, average longitude, longitude of
/// the point closest to the Sun, longitude where it climbs through the Earth's plane. In degrees.
type Path = [f64; 6];

pub struct Body {
    pub name: &'static str,
    /// On 1 January 2000, and the change in a century.
    path: [Path; 2],
    pub mu: f64,
    /// At the equator and at the poles.
    pub radius: [f64; 2],
    /// Hours for one turn against the stars. Negative: it turns the other way.
    pub turn_h: f64,
    /// Where its north pole points: right ascension and declination.
    pole: [f64; 2],
}

const fn body(name: &'static str, path: [Path; 2], mu_km3: f64, radius_km: [f64; 2], turn_h: f64, pole: [f64; 2]) -> Body {
    Body { name, path, mu: mu_km3 * 1e9, radius: [radius_km[0] * 1e3, radius_km[1] * 1e3], turn_h, pole }
}

pub const EARTH: usize = 2;
/// The Earth's row is the common centre of mass of Earth and Moon.
pub static PLANETS: [Body; 8] = [
    body("Mercury", [[0.387_099_27, 0.205_635_93, 7.004_979_02, 252.250_323_50, 77.457_796_28, 48.330_765_93],
        [0.000_000_37, 0.000_019_06, -0.005_947_49, 149_472.674_111_75, 0.160_476_89, -0.125_340_81]],
        22_032.0, [2440.5, 2438.3], 1407.6, [281.010, 61.414]),
    body("Venus", [[0.723_335_66, 0.006_776_72, 3.394_676_05, 181.979_099_50, 131.602_467_18, 76.679_842_55],
        [0.000_003_90, -0.000_041_07, -0.000_788_90, 58_517.815_387_29, 0.002_683_29, -0.277_694_18]],
        324_860.0, [6051.8, 6051.8], -5832.6, [272.76, 67.16]),
    body("Earth", [[1.000_002_61, 0.016_711_23, -0.000_015_31, 100.464_571_66, 102.937_681_93, 0.0],
        [0.000_005_62, -0.000_043_92, -0.012_946_68, 35_999.372_449_81, 0.323_273_64, 0.0]],
        398_600.0, [6378.137, 6356.752], 23.9345, [0.0, 90.0]),
    body("Mars", [[1.523_710_34, 0.093_394_10, 1.849_691_42, -4.553_432_05, -23.943_629_59, 49.559_538_91],
        [0.000_018_47, 0.000_078_82, -0.008_131_31, 19_140.302_684_99, 0.444_410_88, -0.292_573_43]],
        42_828.0, [3396.2, 3376.2], 24.6229, [317.681, 52.887]),
    body("Jupiter", [[5.202_887_00, 0.048_386_24, 1.304_396_95, 34.396_440_51, 14.728_479_83, 100.473_909_09],
        [-0.000_116_07, -0.000_132_53, -0.001_837_14, 3034.746_127_75, 0.212_526_68, 0.204_691_06]],
        1.266_87e8, [71_492.0, 66_854.0], 9.9250, [268.057, 64.495]),
    body("Saturn", [[9.536_675_94, 0.053_861_79, 2.485_991_87, 49.954_244_23, 92.598_878_31, 113.662_424_48],
        [-0.001_250_60, -0.000_509_91, 0.001_936_09, 1222.493_622_01, -0.418_972_16, -0.288_677_94]],
        3.793_1e7, [60_268.0, 54_364.0], 10.656, [40.589, 83.537]),
    body("Uranus", [[19.189_164_64, 0.047_257_44, 0.772_637_83, 313.238_104_51, 170.954_276_30, 74.016_925_03],
        [-0.001_961_76, -0.000_043_97, -0.002_429_39, 428.482_027_85, 0.408_052_81, 0.042_405_89]],
        5.794_0e6, [25_559.0, 24_973.0], -17.24, [257.311, -15.175]),
    body("Neptune", [[30.069_922_76, 0.008_590_48, 1.770_043_47, -55.120_029_69, 44.964_762_27, 131.784_225_74],
        [0.000_262_91, 0.000_051_05, 0.000_353_72, 218.459_453_25, -0.322_414_64, -0.005_086_64]],
        6.835_1e6, [24_764.0, 24_341.0], 16.11, [299.36, 43.46]),
];
const SUN_POLE: [f64; 2] = [286.13, 63.87];
const SUN_TURN_H: f64 = 609.12;

/// The pole of Neptune circles slowly, as its large moon pulls on it: a turn in some 690 years.
fn pole(i: usize, time_s: f64) -> Vec3 {
    let [ra, dec] = PLANETS[i].pole;
    let n = (357.85 + 52.316 * (START + time_s / (36_525.0 * DAY))).to_radians();
    towards(if PLANETS[i].name == "Neptune" { [ra + 0.70 * sin(n), dec - 0.51 * cos(n)] } else { [ra, dec] })
}

fn towards([ra, dec]: [f64; 2]) -> Vec3 {
    let (a, d) = (ra.to_radians(), dec.to_radians());
    vec3(cos(d) * cos(a), cos(d) * sin(a), sin(d))
}

/// From the plane of the Earth's path to its equator.
fn to_equator(r: Vec3) -> Vec3 {
    let t = TILT_DEG.to_radians();
    vec3(r.x, cos(t) * r.y - sin(t) * r.z, sin(t) * r.y + cos(t) * r.z)
}

impl Body {
    fn elements(&self, time_s: f64) -> Path {
        let t = START + time_s / (36_525.0 * DAY);
        core::array::from_fn(|i| self.path[0][i] + self.path[1][i] * t)
    }

    /// Place and velocity from the Sun, in the plane of the Earth's path. m, m/s.
    pub fn round_sun(&self, time_s: f64) -> (Vec3, Vec3) {
        let [a, e, tilt, mean, low, node] = self.elements(time_s);
        let (a, m) = (a * AU, (mean - low).to_radians());
        let m = m - core::f64::consts::TAU * libm::round(m / core::f64::consts::TAU);
        let mut x = m + e * sin(m);
        for _ in 0..5 {
            x -= (x - e * sin(x) - m) / (1.0 - e * cos(x));
        }
        let rate = self.path[1][3].to_radians() / (36_525.0 * DAY);
        let (s, c, b) = (sin(x), cos(x), sqrt(1.0 - e * e));
        let quick = a * rate / (1.0 - e * c);
        let (w, n, i) = ((low - node).to_radians(), node.to_radians(), tilt.to_radians());
        let p = vec3(cos(w) * cos(n) - sin(w) * sin(n) * cos(i), cos(w) * sin(n) + sin(w) * cos(n) * cos(i), sin(w) * sin(i));
        let q = vec3(-sin(w) * cos(n) - cos(w) * sin(n) * cos(i), -sin(w) * sin(n) + cos(w) * cos(n) * cos(i), cos(w) * sin(i));
        (p * (a * (c - e)) + q * (a * b * s), p * (-quick * s) + q * (quick * b * c))
    }
}

/// From the common centre of mass of Earth and Moon to the Sun.
pub fn sun_from_earth(time_s: f64) -> Vec3 {
    -to_equator(PLANETS[EARTH].round_sun(time_s).0)
}

/// From there to a planet.
pub fn from_earth(i: usize, time_s: f64) -> Vec3 {
    to_equator(PLANETS[i].round_sun(time_s).0) + sun_from_earth(time_s)
}

/// What a far body adds to the pull felt at a place near the Earth, seen from the Earth, which falls towards it too.
pub fn tide(mu: f64, body: Vec3, place: Vec3, least: f64) -> Vec3 {
    let to = body - place;
    let (near, far) = (to.norm().max(least), body.norm());
    to * (mu / (near * near * near)) - body * (mu / (far * far * far))
}

/// Seen from something in flight.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Seen {
    pub name: &'static str,
    /// From it to the middle of the body.
    pub to_m: Vec3,
    /// At its equator and its poles.
    pub radius_m: [f64; 2],
    /// Towards its north pole.
    pub pole: Vec3,
    /// How far it has turned since time zero, degrees. Which side it showed then is not known here.
    pub turned_deg: f64,
    /// From the Sun to the body.
    pub lit_from_sun: Vec3,
}

/// The Sun first, then all planets but the Earth, from a place given from the Earth's middle.
pub fn seen(place: Vec3, time_s: f64) -> Vec<Seen> {
    let sun = sun_from_earth(time_s);
    let turned = |hours: f64| 360.0 * libm::fmod(time_s / (hours * 3600.0), 1.0);
    let mut all = vec![Seen {
        name: "Sun",
        to_m: sun - place,
        radius_m: [SUN_RADIUS; 2],
        pole: towards(SUN_POLE),
        turned_deg: turned(SUN_TURN_H),
        lit_from_sun: Vec3::ZERO,
    }];
    for (i, b) in PLANETS.iter().enumerate().filter(|(i, _)| *i != EARTH) {
        let at = from_earth(i, time_s);
        all.push(Seen {
            name: b.name,
            to_m: at - place,
            radius_m: b.radius,
            pole: pole(i, time_s),
            turned_deg: turned(b.turn_h),
            lit_from_sun: at - sun,
        });
    }
    all
}

/// The body whose surface a place is below, and the speed against its middle.
pub fn struck(place: Vec3, velocity: Vec3, time_s: f64) -> Option<(&'static str, f64)> {
    let hit = |radius: f64, at: &dyn Fn(f64) -> Vec3| {
        ((at(time_s) - place).norm() <= radius)
            .then(|| (velocity - (at(time_s + 30.0) - at(time_s - 30.0)) * (1.0 / 60.0)).norm())
    };
    if let Some(v) = hit(SUN_RADIUS, &sun_from_earth) {
        return Some(("Sun", v));
    }
    (0..PLANETS.len())
        .filter(|i| *i != EARTH)
        .find_map(|i| hit(PLANETS[i].radius[0], &|t| from_earth(i, t)).map(|v| (PLANETS[i].name, v)))
}

/// From the Sun to a place given from the Earth's middle, on the map's axes, in Sun distances.
pub fn on_map(place: Vec3, time_s: f64) -> Vec3 {
    let (r, t) = (place - sun_from_earth(time_s), -TILT_DEG.to_radians());
    vec3(r.x, cos(t) * r.y - sin(t) * r.z, sin(t) * r.y + cos(t) * r.z) * (1.0 / AU)
}

/// One planet on a map of the whole system. Axes: the plane of the Earth's path, z north.
#[derive(Clone, Debug, Serialize)]
pub struct Mapped {
    pub name: &'static str,
    pub at_au: Vec3,
    pub speed_m_s: f64,
    pub sun_au: f64,
    pub closest_au: f64,
    pub farthest_au: f64,
    pub roundness: f64,
    /// Between its path and the Earth's.
    pub path_tilt_deg: f64,
    /// Between its axis and the upright on its own path. Above 90 it turns backwards.
    pub axis_tilt_deg: f64,
    pub year_days: f64,
    pub turn_h: f64,
    pub radius_m: f64,
    pub gravity_m_s2: f64,
    /// Once round, starting where it is.
    pub path_au: Vec<Vec3>,
}

pub fn map(time_s: f64) -> Vec<Mapped> {
    PLANETS
        .iter()
        .enumerate()
        .map(|(i, b)| {
            let (r, v) = b.round_sun(time_s);
            let [a, e, tilt, ..] = b.elements(time_s);
            let year = 360.0 * 36_525.0 / b.path[1][3];
            let lean = to_equator(r.cross(v)).unit().dot(pole(i, time_s)).clamp(-1.0, 1.0);
            Mapped {
                name: b.name,
                at_au: r * (1.0 / AU),
                speed_m_s: v.norm(),
                sun_au: r.norm() / AU,
                closest_au: a * (1.0 - e),
                farthest_au: a * (1.0 + e),
                roundness: e,
                path_tilt_deg: tilt.abs(),
                axis_tilt_deg: libm::acos(if b.turn_h < 0.0 { -lean } else { lean }).to_degrees(),
                year_days: year,
                turn_h: b.turn_h.abs(),
                radius_m: b.radius[0],
                gravity_m_s2: b.mu / (b.radius[0] * b.radius[0]),
                path_au: (0..=180)
                    .map(|k| b.round_sun(time_s + year * DAY * f64::from(k) / 180.0).0 * (1.0 / AU))
                    .collect(),
            }
        })
        .collect()
}
