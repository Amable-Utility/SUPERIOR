"""Print our calculated weights beside the published ones. Nothing is adjusted from this table."""
import json
from pathlib import Path

import assembly

A = Path(__file__).resolve().parents[2] / "assets"
PARTS = {p["id"]: p for p in json.loads((A / "parts/catalogue.json").read_text())["parts"]}
LB = 0.45359237
# Whole stages, empty and full, kg. SP-4029 "Ground Ignition Weights" for Apollo 11, and others as named.
STAGES = [
    ("S-IC stage, dry", ["sic_tank_oxidizer", "sic_intertank", "sic_tank_fuel", "engine_f1_cluster", "fins_saturn"], 0, 287531 * LB, "SP-4029"),
    ("S-IC propellant", ["sic_tank_oxidizer", "sic_tank_fuel"], 1, (3305786 + 1424889) * LB, "SP-4029"),
    ("S-II stage, dry", ["sii_tank_fuel", "sii_tank_oxidizer", "engine_j2_cluster"], 0, 79714 * LB, "SP-4029"),
    ("S-II propellant", ["sii_tank_fuel", "sii_tank_oxidizer"], 1, 479964 - 36158 - 0, "This Day in Aviation, full minus dry"),
    ("S-IVB stage, dry", ["sivb_tank_fuel", "sivb_tank_oxidizer", "engine_j2"], 0, 11273, "This Day in Aviation"),
    ("S-IVB propellant", ["sivb_tank_fuel", "sivb_tank_oxidizer"], 1, 119119 - 11273, "same, full minus dry"),
    ("Redstone booster, dry", ["redstone_instruments", "redstone_tank_fuel", "redstone_tank_oxidizer", "engine_a7", "fins_redstone"], 0, 3125, "Astronautix"),
    ("Redstone propellant", ["redstone_tank_fuel", "redstone_tank_oxidizer"], 1, 28440 - 3125, "same, full minus dry"),
    ("Shuttle tank, dry", ["et_tank_oxidizer", "et_intertank", "et_tank_fuel"], 0, 26535, "ESA"),
    ("Shuttle tank hydrogen", ["et_tank_fuel"], 1, 106261, "Wikipedia"),
    ("Agena propellant", ["stage_agena"], 1, 6112, "Spacerockets"),
]


def propellant(p):
    return sum(assembly.DENSITY[t["material"]] * t["volume_m3"] for t in PARTS[p].get("tanks", []))


def rows():
    for name, ids, full, real, source in STAGES:
        yield name, sum(propellant(p) if full else assembly.weigh(PARTS[p])[0] for p in ids), real, source
    for p in PARTS.values():
        if "published" in p:
            fluids = sum(assembly.DENSITY[i["material"]] * i["volume_m3"] for i in p["made_of"] if "aboard" in i["what"])
            m = assembly.weigh(p)[0]
            yield p["display"], m if p["id"] == "adapter_apollo_lander" else m - fluids, p["published"]["mass_kg"], p["published"]["source"]


if __name__ == "__main__":
    print("| Item | Ours, kg | Real, kg | Difference |\n|---|---|---|---|")
    for name, ours, real, _ in rows():
        print(f"| {name} | {ours:,.0f} | {real:,.0f} | {100 * (ours / real - 1):+.0f}% |")
    print("\n| Engine | Shapes alone, kg | Published, kg |\n|---|---|---|")
    for p in PARTS.values():
        if "engine_check" in p:
            c = p["engine_check"]
            print(f"| {p['engine']} | {c['shapes_alone_kg']:,.0f} | {c['mass_kg']:,.0f} |")
