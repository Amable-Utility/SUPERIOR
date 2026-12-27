# Part maker and crash plan

Status: **the part maker is built, the crash part is not.** Written 2026-12-27 so the idea survives between sessions.
Lines marked *owner* are the owner's words or wishes. Lines marked *proposal* are ours and open to change.

**Progress (2026-12-27):** steps 1 to 4 are in the game, except wings and free 3D shapes. `core/src/maker.rs` (properties),
`core/src/drag.rs` (drag from shape), `app/src/screens/make.ts` (screen), `app/src/view/own.ts` (3D shape). Choices made:
- Engines are real presets made larger or smaller: push grows with nozzle area, weight with volume.
- A new player starts on an empty base. The prebuilt rockets stay as examples. Own parts are saved with the design.
- Check: the catalogue's fuel tank drawn again weighs 18.1 kg against 19.5 kg and holds 16% more. We leave out its baffles and
  gas room, and the catalogue's volume is what the source fills in.

## What the owner wants

- *owner* An asset creator: "like self 3d modelling with material properties", and many more parts ("swarm just mean many parts", not many agents).
- *owner* Gameplay: "empty base, add assets to make your rocket", rather than using the prebuilt rockets.
- *owner* The player selects what part to make, and its properties are created automatically:

  | Part | Shown while modelling |
  |---|---|
  | Fuel tank | Empty volume inside |
  | Thruster | "Maximum propulsion + cross-section area" type property |
  | Anything else | Weight, flexibility and air based properties |

- *owner* "Full creative freedom".
- *owner* After that, realistic crash physics: anything that hits the ground slides, gets crushed, folds and breaks.
- *owner* No full metal simulation. Use force direction estimation (below).

## Rules that still hold

- Weight is volume x density, metric. Densities come from `assets/materials/densities.json`.
- World physics first. A wrong result is an error in the part, the world or the inputs. Never tune a number to get a wanted result.
- Life sized. Only real materials and freely usable models.
- Virtual parts only, with preset propellant options. No recipes, mixtures, manufacturing steps or real engine test instructions, and no weapon content.
- Interface: calm slate panels, one panel at the bottom, no bright colours, no big bold text (`app/src/style.css`).
- Light on the processor. Limits are in `docs/GRAPHICS.md`.

## What already exists

| Have | Where |
|---|---|
| Part format: outline, bill of materials, tanks, joining ends, fins | `assets/parts/catalogue.json`, `Part` in `app/src/contract.ts` |
| Density, stiffness, yield strength per material | `assets/materials/materials.json`, `densities.json` |
| Breaking strengths, buckling share, seam share | `assets/materials/strengths.json` |
| Joints that break under load | `core/src/joints.rs`, `core/src/breakup.rs` |
| Lift, drag across the flow, fins, for any stack | `core/src/aero.rs` |
| Pictures of parts for the cards | `app/src/view/pictures.ts` |
| Add and Replace buttons, bottom panel | `app/src/screens/build.ts` |

Missing: making a part in the game, saving own parts, bending, wrecks that slide, pieces that hit each other.

## Part 1: the part maker

*proposal*, in this order:

1. **Empty base.** A new rocket starts as a bare launch pad. The prebuilt rockets stay in the "Rockets" list as examples.
2. **Pick a kind**: tank, thruster, nose, body tube, adapter, fins, wing, legs, free shape.
3. **Shape it.** Drag points of the side outline; the game turns the outline into a round body. Fins and wings are a flat outline with a thickness.
   Free shapes join simple blocks (box, cylinder, cone, ball). This covers nearly everything without a full 3D editor.
4. **Choose material and wall thickness.** Ribs are an option later.
5. **Read the properties live**, in the bottom panel (next section).
6. **Save** as an own part in the browser, in the same format as the catalogue, so building, flying and breaking work without special cases.
   Export and import as a file.

The Rust core works out every number once per change, so the game and its tests share one answer.

### Properties

| Property | Worked out from |
|---|---|
| Weight, balance point | Wall volume x density |
| Empty volume (tanks) | Inside of the outline, less wall and domes |
| Cross-section area | Widest place; nozzle exit for thrusters |
| Maximum thrust | Preset engine class and the size of the nozzle. Presets only. The method and its check still have to be settled |
| Flexibility | Stiffness x shape of the cut (E x I). Show as "bends x mm under its own weight on its side", easy to picture |
| Strength | Yield and breaking strength x cut, less buckling of thin walls |
| Air | Drag and lift from the outline, the way `aero.rs` does it now |

Drag today comes from a table per rocket, not from its shape. Own shapes need drag from the outline first. **This comes before free shapes.**

## Part 2: crash by force direction

### The owner's idea

> When something hits the ground, shoot force vectors in multiple directions inside the object and use a material property which might be real that
> allows force to travel inside it. Mark a point every time a vector collides with another vector or with a point, let go of the previous vectors,
> and keep marking. Give those points a magnitude. The object folds or breaks around them.

(Shortened from the owner's message.)

### Why it is close to real

A hit sends stress waves through the material. They bounce off free edges and add up where they meet. The property the owner asks for is real:

- **Speed of the wave** in a thin bar: `c = sqrt(E / density)`. With our numbers for aluminium 6061: sqrt(68.9e9 / 2700) = about 5,050 m/s.
- **Impedance** `Z = density x c`. At a joint between two materials with the same cut, the share of stress sent back is `(Z2 - Z1) / (Z2 + Z1)`
  and the share passed on is `2 x Z2 / (Z1 + Z2)`.
- At a free edge a push comes back as a pull. That is why the far side of a part can crack.
- **Size of the first wave**: `stress = density x c x speed of the hit` for a stiff ground. Soil gives way, so the real value is lower.

### How it would work

*proposal*:

1. Split each part into small cells (about 200 to 1,000). A cell knows its material and wall thickness.
2. At touchdown, take the force and direction at every contact from `breakup.rs`.
3. From each contact send a fan of vectors (start with 64) into the material, sharing the force. More go along the direction of the hit.
4. Step them from cell to cell. Each loses strength with distance. At an edge it bounces; at a joint it splits by impedance.
5. **Near misses count.** In 3D two thin lines almost never touch exactly. When vectors pass through the same cell, add them there as directions,
   not only as sizes: opposite pushes squeeze, equal ones add up.
6. A cell where they meet becomes a **marked point** with a magnitude. The vectors that met there are let go, and the point sends out what is left, weaker.
   Stop when a vector is below 5% of its start, or after 8 bounces, so it always ends.
7. Compare each point with the material there:
   - below yield: springs back
   - above yield: folds; the point becomes a hinge
   - above breaking strength: tears; it becomes a new cut, handed to `breakup.rs` as a joint that gave way
8. Move the vertices of the picture around the hinges. Do it once, then play it over the time the crash takes.

### Two things that keep it honest

- **Thin walls buckle.** At landing speeds of around 10 m/s thin tubes mostly fold because the wall gives way, not because waves meet.
  So the strength of a cell must include wall thickness and radius (as `buckling_share` does now). Thin tanks crumple, solid parts do not.
- **Energy.** Folding and tearing together may not use more energy than the crash had. Share out what there is, strongest points first, then stop.

It is an estimate that looks right, not an exact crash simulation. Say so in the game where the numbers are shown.

### Sliding

After the first hit a wreck keeps its speed along the ground. Friction with the surface slows it, it digs in, tips and rolls on slopes.
Surfaces are in `assets/environment/surfaces.json`. Pieces should also hit each other. Fire and explosions are not planned.

## Order of work

1. Own part format, saving, and properties for a round body. Check: remake a catalogue part from its outline and compare weight and volume.
2. Drag from shape. Check against the tables and sources used now.
3. Modelling screen with tanks, tubes, noses and adapters. Empty base.
4. Fins and wings, thrusters, then free shapes.
5. Many more ready-made parts, made with the same maker.
6. Sliding wrecks and pieces that hit each other.
7. Force direction: cells, vectors, marked points. First only drawn as dots, so it can be looked at before anything bends.
8. Folding and tearing.

## Checks

- Weight, volume and balance point of a plain cylinder, cone and ball equal the formulas.
- A wave in a bar arrives after `length / c` and comes back turned round from a free end.
- Two equal waves that meet head on give twice the stress in the middle.
- Total energy never grows. The same crash gives the same result every time, in the browser and in the native build.
- A thin tube folds before a thick one of the same material. Compare folding force with published tube crush tests, once a free source is found.
- Time: aim for under 50 ms for one crash, once, away from the drawing loop. Not measured yet.

## Open questions for the owner

1. Do the prebuilt rockets stay as examples (proposed), or go away?
2. Is dragging an outline enough to start with, or is free 3D sculpting wanted from day one?
3. Should folding also happen in the air, for example when a rocket turns sideways at high speed?

## Left open elsewhere

- The owner's page still shows the version before the About window and the result button fix. Both are in the code.
- Hybrid Hauler and Space Shot break joints when they land under a parachute. See Known issues in `TRACKING.md`; the crash work will touch this.
