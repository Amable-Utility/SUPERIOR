//! SUPERIOR simulation core. SI units, f64, no rendering, no clock, no platform maths.
//!
//! The world comes first and knows nothing about rockets: `earth`, `atmosphere`, `wind`,
//! `weather`, `environment` and `body`. `tests/world.rs` checks it against textbook answers.
//! Rockets sit on top: `rocket`, `propulsion`, `aero`. `path` is the route a player draws and
//! `guidance` steers along it. `world` flies them.
//! `drone` is the other thing that flies: four fans, a battery and a flight controller in the same world.
//! `breakup` is what happens when something hits the ground: stiff pieces held by joints that can break.
//! `fold` says where the walls of those pieces fold in.
//! `spread` flies one rocket many times with small differences.
//! `rules` are the player's own: when something is so, do something.
//! `joints` works out how strong those of a rocket are.

pub mod aero;
pub mod atmosphere;
pub mod body;
pub mod brakes;
pub mod breakup;
pub mod drag;
pub mod drone;
pub mod earth;
pub mod effects;
pub mod environment;
pub mod fold;
pub mod guidance;
pub mod heat;
pub mod joints;
pub mod land;
pub mod legs;
pub mod maker;
pub mod math;
pub mod moon;
pub mod path;
pub mod planets;
pub mod propulsion;
pub mod rocket;
pub mod rules;
pub mod sea;
pub mod sides;
pub mod spread;
pub mod water;
pub mod weather;
pub mod wind;
pub mod world;
