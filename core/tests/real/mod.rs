//! Real rockets as frozen test data: they check the flight core and are not part of the game.
#![allow(dead_code)]

use serde_json::Value;
use superior_core::rocket::Catalog;

macro_rules! asset {
    ($p:literal) => {
        include_str!(concat!("../../../assets/", $p))
    };
}

fn joined(ours: &str, real: &str, key: &str) -> String {
    let (mut a, mut b): (Value, Value) =
        (serde_json::from_str(ours).unwrap(), serde_json::from_str(real).unwrap());
    let more = b[key].as_array_mut().unwrap();
    a[key].as_array_mut().unwrap().append(more);
    a.to_string()
}

/// The game's parts and the real ones.
pub fn catalog() -> Catalog {
    let parts = joined(asset!("parts/catalogue.json"), include_str!("parts.json"), "parts");
    let engines = joined(asset!("propulsion/engines.json"), include_str!("engines.json"), "engines");
    Catalog::from_json(
        &parts,
        &engines,
        include_str!("../data/drag.json"),
        asset!("materials/densities.json"),
    )
    .unwrap()
}

/// A build by its name, from the game or from here.
pub fn build(id: &str) -> String {
    let root = env!("CARGO_MANIFEST_DIR");
    std::fs::read_to_string(format!("{root}/tests/real/{id}.json"))
        .or_else(|_| std::fs::read_to_string(format!("{root}/../assets/builds/{id}.json")))
        .unwrap()
}

/// A file of the student rockets that were studied.
pub fn data(path: &str) -> String {
    std::fs::read_to_string(format!("{}/tests/data/{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
