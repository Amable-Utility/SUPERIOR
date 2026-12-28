"""What things weigh, from first principles: volume of each piece x density of its material.

Change a density here and every part made of that material changes weight. The same table is written to
assets/materials/densities.json, which the simulation core and the builder screen read.

Wall thicknesses come from the load they carry (pressure, weight above, thrust) and handbook strengths.
Published masses are never used to choose them. They are kept beside each part only as a check.
Engines are the one exception: simple shapes find about half of an engine, so `fittings` adds the rest
(frame, manifolds, actuators) from the published engine weight, and keeps the calculated figure too.
"""
import math

G0 = 9.80665

# ---- density of every material, kg per cubic metre ----
IRON = 7870.0
CARBON_STEEL = 7850.0
STAINLESS_STEEL = 8000.0
CASE_STEEL = 7830.0            # D6AC, solid motor cases
ALUMINUM_2014 = 2800.0
ALUMINUM_2219 = 2840.0
ALUMINUM_5052 = 2680.0
ALUMINUM_6061 = 2700.0
ALUMINUM_7075 = 2810.0
ALUMINUM_LITHIUM = 2710.0
MAGNESIUM = 1770.0
TITANIUM = 4430.0
BERYLLIUM = 1850.0
NICKEL_ALLOY = 8190.0
COPPER = 8960.0
NIOBIUM = 8850.0
GRAPHITE = 1800.0
CARBON_NOMEX_PANEL = 321.78
FIBERGLASS = 1850.0
CARBON_PHENOLIC = 1450.0
HEAT_SHIELD_ABLATOR = 510.0
CORK = 480.0
FOAM = 38.0
NYLON = 1140.0
KEVLAR = 1440.0
GLASS = 2500.0
RUBBER = 1100.0
CARBON_FIBRE = 1600.0          # woven laminate. Estimated: they run from about 1500 to 1780
# Woods with 12% moisture: 1000 x specific gravity x 1.12. Wood Handbook (US Forest Products Laboratory, 2010).
BALSA = 179.0
BASSWOOD = 414.0
BIRCH = 694.0
CARDBOARD = 680.0              # wound paper tubes. Estimated: typical
ABS_PLASTIC = 1050.0
WIRING = 4500.0                # copper with its insulation
ELECTRONICS = 800.0            # boxes, batteries and life support, as packed
PEOPLE = 985.0
# Liquids and solids that the engines burn, or that keep tanks under pressure.
LIQUID_OXYGEN = 1141.0
LIQUID_HYDROGEN = 70.8
KEROSENE = 810.0
ALCOHOL = 860.0
HYDRAZINE_FUEL = 900.0
UDMH = 791.0
NITROGEN_TETROXIDE = 1440.0
NITRIC_ACID = 1550.0
SOLID_PROPELLANT = 1760.0
XENON = 1600.0
HELIUM_TANKED = 40.0

DENSITY = {
    "iron": IRON, "carbon_steel": CARBON_STEEL, "stainless_304": STAINLESS_STEEL, "case_steel": CASE_STEEL,
    "aluminum_2014": ALUMINUM_2014, "aluminum_2219": ALUMINUM_2219, "aluminum_5052": ALUMINUM_5052,
    "aluminum_6061_t6": ALUMINUM_6061, "aluminum_7075": ALUMINUM_7075, "aluminum_lithium": ALUMINUM_LITHIUM,
    "magnesium": MAGNESIUM, "titanium": TITANIUM, "beryllium": BERYLLIUM, "nickel_alloy": NICKEL_ALLOY,
    "copper": COPPER, "niobium": NIOBIUM, "graphite": GRAPHITE, "carbon_nomex_panel": CARBON_NOMEX_PANEL,
    "fiberglass_panel": FIBERGLASS, "carbon_phenolic": CARBON_PHENOLIC, "ablator": HEAT_SHIELD_ABLATOR,
    "cork": CORK, "foam": FOAM, "ripstop_nylon": NYLON, "kevlar_cord": KEVLAR, "glass": GLASS,
    "rubber": RUBBER, "carbon_fibre": CARBON_FIBRE, "balsa": BALSA, "basswood": BASSWOOD,
    "birch": BIRCH, "cardboard": CARDBOARD, "abs_plastic": ABS_PLASTIC, "wiring": WIRING, "electronics": ELECTRONICS, "people": PEOPLE,
    "liquid_oxygen": LIQUID_OXYGEN, "liquid_hydrogen": LIQUID_HYDROGEN, "kerosene": KEROSENE,
    "alcohol": ALCOHOL, "hydrazine_fuel": HYDRAZINE_FUEL, "udmh": UDMH,
    "nitrogen_tetroxide": NITROGEN_TETROXIDE, "nitric_acid": NITRIC_ACID,
    "solid_propellant": SOLID_PROPELLANT, "xenon": XENON, "helium_tanked": HELIUM_TANKED,
}
FLUIDS = ("liquid_oxygen", "liquid_hydrogen", "kerosene", "alcohol", "hydrazine_fuel", "udmh",
          "nitrogen_tetroxide", "nitric_acid", "solid_propellant", "xenon", "helium_tanked")

# Breaking strength, Pa. Handbook values at room temperature.
STRENGTH = {"aluminum_2014": 483e6, "aluminum_2219": 455e6, "aluminum_5052": 262e6,
            "aluminum_6061_t6": 310e6, "aluminum_7075": 572e6, "aluminum_lithium": 570e6,
            "titanium": 950e6, "stainless_304": 1100e6, "case_steel": 1340e6, "nickel_alloy": 1100e6,
            "carbon_steel": 1200e6, "copper": 220e6, "niobium": 380e6, "magnesium": 260e6}
# Used only for joints and crumpling, never for sizing walls. The first five are estimates or typical values:
# woven carbon laminates are sold from about 200 to 600 MPa; the panel counts only its two carbon faces, which
# are 18% of its thickness by weight; the blade is nylon with some glass in it.
STRENGTH_OF_JOINED = {"carbon_fibre": 400e6, "carbon_nomex_panel": 70e6, "fiberglass_panel": 260e6,
                      "nylon_blade": 120e6, "rubber": 15e6, "beryllium": 370e6,
                      # Woods along the grain, when bent: Wood Handbook, tables 5-3a and 5-5a. The next two are
                      # estimates.
                      "balsa": 21.6e6, "basswood": 60e6, "birch": 114e6, "cardboard": 30e6, "abs_plastic": 40e6,
                      "steel_screw": 800e6,           # class 8.8 in ISO 898-1: 4,020 N for an M3
                      "hook_and_loop": 0.152e6}       # sliding, 3M data sheet SJ3533N: 15.2 N per cm2
RIVETED = 0.7          # a riveted seam keeps this much of the plate's strength: tests give 0.56 to 0.85
SHEAR = 0.577          # sideways strength of a metal, as a share of its pulling strength (von Mises)
SAFETY = 1.4           # crewed rockets are built to carry 1.4 times the worst load
BUCKLING = 0.25        # a stiffened skin buckles at about a quarter of its breaking stress
STIFFENING = 1.30      # frames, welds and joints on top of the plain wall
THINNEST = 0.8e-3      # thinnest sheet that can be handled and welded


class Bill:
    """Bill of materials for one part. Heights are measured up from the part's aft face."""

    def __init__(self, length):
        self.length, self.items = length, []

    def add(self, what, material, volume, at=None):
        assert material in DENSITY and volume > 0, (what, material, volume)
        self.items.append({"what": what, "material": material, "volume_m3": float(f"{volume:.5g}"),
                           "at_m": round(self.length / 2 if at is None else at, 3)})
        return self

    # -- shapes --
    def cone(self, what, material, r0, r1, height, wall, at=None):
        return self.add(what, material, math.pi * (r0 + r1) * math.hypot(height, r1 - r0) * wall, at)

    def shell(self, what, material, r, height, wall, at=None):
        return self.cone(what, material, r, r, height, wall, at)

    def dome(self, what, material, r, height, wall, at=None):
        return self.add(what, material, dome_area(r, height) * wall, at)

    def disc(self, what, material, r, thick, at=None):
        return self.add(what, material, math.pi * r * r * thick, at)

    def pipe(self, what, material, bore, run, wall, at=None):
        return self.add(what, material, math.pi * bore * run * wall, at)

    def baffles(self, material, r, heights, width, sheet):
        """Flat rings around the inside of a tank that stop the liquid sloshing."""
        for at in heights:
            self.add("slosh baffle", material, math.pi * (r * r - (r - width) ** 2) * sheet, at)
        return self

    def bottles(self, what, material, count, r, pressure, at):
        """Round high-pressure bottles."""
        wall = max(THINNEST, SAFETY * pressure * r / (2 * STRENGTH[material]))
        return self.add(what, material, count * 4 * math.pi * r * r * wall, at)

    # -- walls sized by what they carry --
    def structure(self, what, material, r0, r1, height, carries_kg, g, at=None):
        """A skirt or interstage holding up `carries_kg` at `g` times normal weight."""
        wall = compression_wall(material, min(r0, r1), carries_kg * g * G0)
        return self.cone(what, material, r0, r1, height, wall * STIFFENING, at)

    def tank(self, what, material, r, height, dome, pressure, base=0.0, domes=2, carries_kg=0.0, g=1.0):
        """Cylinder with domed ends. The wall holds the pressure, or the weight above if that is worse."""
        hoop = pressure_wall(material, r, pressure)
        wall = max(hoop, compression_wall(material, r, carries_kg * g * G0))
        if height > 0:
            self.shell(what + " wall", material, r, height, wall * STIFFENING, base + height / 2)
        for i in range(domes):
            self.dome(what + " dome", material, r, dome, hoop * STIFFENING, base + height * (1 - i))
        return self

    def fittings(self, published_kg, material="nickel_alloy", at=None):
        """Close an engine to its published weight. Returns what the shapes alone came to."""
        found = self.mass()
        gap = published_kg - found
        if gap > 0:
            self.add("fittings: frame, manifolds, actuators", material, gap / DENSITY[material], at)
        else:
            pump = next(i for i in self.items if i["what"] == "turbopump")
            pump["volume_m3"] = float(f"{pump['volume_m3'] + gap / DENSITY[pump['material']]:.5g}")
            assert pump["volume_m3"] > 0
        return found

    def mass(self):
        return sum(DENSITY[i["material"]] * i["volume_m3"] for i in self.items)


def dome_area(r, h):
    """Half of an ellipsoid of revolution, radius r and height h < r."""
    if abs(h - r) < 1e-9:
        return 2 * math.pi * r * r
    e = math.sqrt(1 - (h / r) ** 2)
    return math.pi * r * r * (1 + (1 - e * e) / e * math.atanh(e))


def tank_volume(r, height, dome, domes=2):
    return math.pi * r * r * (height + domes * dome * 2 / 3)


def pressure_wall(material, r, pressure):
    return max(THINNEST, SAFETY * pressure * r / STRENGTH[material])


def compression_wall(material, r, load_n):
    return max(THINNEST, SAFETY * load_n / (2 * math.pi * r * BUCKLING * STRENGTH[material]))


def tank_pressure(liquid, depth, g, gas=1.5e5):
    """Gas pressure above the liquid plus the weight of the column at `g`."""
    return gas + DENSITY[liquid] * G0 * g * depth


def liquid_engine(b, at, thrust, chamber_pa, throat_r, exit_r, nozzle_m, flows, hot="nickel_alloy",
                  bell="nickel_alloy", pump=True, count=1):
    """One rocket engine, or `count` of them. flows: [(liquid, kg/s)]. The same rules for every engine."""
    n = count
    chamber_r, chamber_l = 1.25 * throat_r, 2.4 * throat_r + 0.15
    jacket = SAFETY * chamber_pa * chamber_r / STRENGTH[hot] + 1.0e-3
    b.shell("chamber", hot, chamber_r, chamber_l, n * jacket, at)
    # The nozzle is a wall of tubes with hoops. It thins as the gas pressure falls towards the exit.
    b.cone("nozzle", bell, throat_r, exit_r, nozzle_m, n * (1.2e-3 + 0.25 * jacket), at - nozzle_m / 2)
    plate = chamber_r * math.sqrt(0.75 * SAFETY * chamber_pa / STRENGTH[hot])
    b.disc("injector", hot, chamber_r, n * plate, at + chamber_l / 2)
    b.dome("injector dome", hot, chamber_r, 0.7 * chamber_r, n * jacket, at + chamber_l / 2)
    block = SAFETY * thrust / (BUCKLING * STRENGTH["carbon_steel"])
    b.add("gimbal and thrust mount", "carbon_steel", n * block * 2 * chamber_r, at + chamber_l)
    feed = 1.7 * chamber_pa if pump else 1.3 * chamber_pa
    power = 0.0
    for liquid, flow in flows:
        q = flow / DENSITY[liquid]
        power += q * feed / 0.7
        bore = math.sqrt(4 * q / (math.pi * 12.0))  # liquid runs at about 12 m/s
        wall = SAFETY * feed * bore / 2 / STRENGTH["stainless_304"] + 1.0e-3
        b.pipe("pipes", "stainless_304", bore, n * 5 * exit_r, wall, at)
        b.add("valves", "aluminum_7075", n * 2 * 1.5 * math.pi * bore ** 2 * max(0.2 * bore, 0.004), at)
    if pump:
        # Rocket pumps manage very roughly 240 MW per cubic metre of metal, casing included.
        b.add("turbopump", "nickel_alloy", n * power / 240e6, at)
    b.add("wiring and sensors", "wiring", n * 2.0e-4 * (1 + 4 * exit_r), at)
    return b
