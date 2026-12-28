//! Skin temperatures of the body that carries the nose.

use super::*;
use crate::heat::{Hottest, Meets, Warm};

/// Skin warms slowly: this many steps are taken at once.
const EVERY: u64 = 24;

impl World {
    /// Hottest skin now, K.
    pub(super) fn skin_now(&self) -> Option<f64> {
        let b = &self.bodies[0];
        let with = self.rocket.sections.iter().zip(&self.warm).filter(|(c, _)| b.stages.contains(&c.stage));
        with.filter(|(c, _)| c.skin.holds > 0.0).map(|(_, w)| w.k).reduce(f64::max)
    }

    pub(super) fn warm_up(&mut self) {
        if !self.tick.is_multiple_of(EVERY) || self.bodies[0].phase != Phase::Flying {
            return;
        }
        let b = self.bodies[0].clone();
        let tower = self.rocket.escape_tower.is_some();
        let here = self.environment.at(b.state.position);
        if self.warm.is_empty() {
            self.warm = vec![Warm::new(here.air.temperature_k); self.rocket.sections.len()];
        }
        let wind = b.state.attitude.conj().rotate(b.state.velocity - here.air_velocity);
        let speed = wind.norm();
        let forward = wind.y >= 0.0;
        let round =
            |c: &&crate::joints::Section| !c.surface && b.stages.contains(&c.stage) && (!c.tower || tower);
        let ends = self.rocket.sections.iter().filter(round);
        let (front, back) =
            ends.fold((f64::INFINITY, 0.0_f64), |a, c| (a.0.min(c.front), a.1.max(c.front + c.length)));
        let first = if forward { front } else { back };
        let inside =
            |c: &crate::joints::Section| first >= c.front - 1e-6 && first <= c.front + c.length + 1e-6;
        let Some(lead) = self.rocket.sections.iter().filter(round).find(|c| inside(c)) else { return };
        let end = self.rocket.radius_at(first + if forward { 1e-3 } else { -1e-3 });
        let blunt = end > 0.3 * lead.radius;
        let (lead, mut seen) = ((lead.stage, lead.index), None);
        for (c, w) in self.rocket.sections.iter().zip(&mut self.warm) {
            if !b.stages.contains(&c.stage) || (c.tower && !tower) {
                continue;
            }
            let middle = c.front + c.length / 2.0;
            let far = (middle - first).abs();
            let leads = !c.surface && (c.stage, c.index) == lead;
            let meets = if blunt && leads {
                Meets::Face(end)
            } else if c.surface {
                // Fins, plates and legs meet fresh air.
                Meets::Along(c.length / 2.0, false)
            } else {
                Meets::Along(far, blunt && c.radius <= end)
            };
            w.step(&c.skin, &here.air, speed, meets, DT * EVERY as f64);
            if c.skin.holds <= 0.0 {
                continue;
            }
            let share = w.hottest_k / c.skin.stands_k;
            let old = self.summary.skin.map_or(0.0, |s| s.hottest_k / s.stands_k);
            if share > old {
                let now = Hottest {
                    stage: c.stage,
                    index: c.index,
                    surface: c.surface,
                    hottest_k: w.hottest_k,
                    stands_k: c.skin.stands_k,
                };
                if share >= 1.0 && old < 1.0 {
                    seen = Some(EventKind::TooHot { stage: c.stage, index: c.index, surface: c.surface });
                }
                self.summary.skin = Some(now);
            }
            if leads && c.skin.shield[0] > 0.0 && w.charred > 0.0 {
                self.summary.shield_m = Some([w.charred.min(c.skin.shield[0]), c.skin.shield[0]]);
            }
        }
        if let Some(e) = seen {
            self.emit(0, e);
        }
    }
}
