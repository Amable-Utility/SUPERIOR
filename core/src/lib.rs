//! SUPERIOR simulation core. SI units, f64, no rendering, no clock, no platform maths.
//!
//! The world comes first and knows nothing about rockets: `earth`, `atmosphere`, `wind`,
//! `environment` and `body`. `tests/world.rs` checks it against textbook answers.
//! Rockets sit on top: `rocket`, `propulsion`, `aero`. `world` flies them.

pub mod aero;
pub mod atmosphere;
pub mod body;
pub mod earth;
pub mod environment;
pub mod math;
pub mod propulsion;
pub mod rocket;
pub mod wind;
pub mod world;
