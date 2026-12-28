# How the simulation works, and where each method comes from

One place for every formula the flight uses. All of them are published science. The code is our own, and nothing is adjusted to
match a result. What a source gives and what we estimated is said each time. Other programs were read for ideas about what
players need, never for code.

## Flight
| What | Method | Source |
|---|---|---|
| Earth, gravity, rotation | WGS-84 ellipsoid with the terms J2 to J6 | NIMA TR8350.2 |
| Motion | All six degrees of freedom, turning kept as a quaternion, 240 steps a second | Textbook mechanics |
| Average air | US Standard Atmosphere 1976 up to 86 km, NRLMSISE-00 averages above | NOAA/NASA/USAF 1976; Picone et al. 2002 |
| A real day | Measured temperature and pressure at the pad; pressure above it from the weight of the air below (hydrostatic equation) and the gas law. Fades to the average day within 10 km above the last row (our choice). Moisture is left out: up to about 1 % | Textbook meteorology |
| Measured wind | Straight lines between the rows. Below the lowest row it dies down towards the ground | Our choice |
| Start of an engine | The push of liquid and hybrid engines rises in a straight line over their usual start time, and the propellant flow with it. Measured thrust curves hold their own start | Our choice |
| Push of a solid motor in thin air | Its measured curve, plus (sea level pressure less the pressure outside) times the mouth of the nozzle, where the player gives its width | Textbook rocket equation |
| Gusts | Dryden turbulence, made of waves with chance phases | MIL-F-8785C, MIL-HDBK-1797 |

## Air on the rocket
| What | Method | Source |
|---|---|---|
| The Moon's place and pull | Its state on the day, carried on under the pull of Earth and Sun in steps of two hours (Runge-Kutta 4); its pull less the pull on the Earth itself (third body) | Vallado, *Fundamentals of Astrodynamics*, ch. 8; start from [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/); mean radius and GM from the IAU and the DE440 ephemeris |
| The Sun and the planets | A slowly changing ellipse for each, with Kepler's equation; size, tilt, turning and gravity measured. Beyond 20,000 km from the Earth the Sun pulls too, beyond a million km the planets as well | [Approximate positions of the planets](https://ssd.jpl.nasa.gov/planets/approx_pos.html), Standish and Williams, table 1; [NASA planetary fact sheets](https://nssdc.gsfc.nasa.gov/planetary/factsheet/) |
| Going to the Moon | Launch plane through the Moon's place on arrival; the burn is found by flying trial paths | our own search |
| How bright the Moon is | Lommel-Seeliger law, scaled to the measured brightness by phase, albedo 0.12 | Allen, *Astrophysical Quantities*; Lane and Irvine 1973 |
| Keeping a speed by throttle | The push that brings the speed back within about a second, plus weight and drag along the way | our own |
| Roll thrusters | A quarter of the nozzles push one way round, at the body's radius, until the gas is used up | torque = inertia x angular acceleration |
| Streamers | Drag factor on the whole flat ribbon, 0.3 unless set | rule of thumb from model rocketry; measured ones range widely |
| Landing on the Moon | The braking is flown ahead as a point ten times a second (midpoint rule, thrust against the motion, mass falling), and the engine lit when it would only just stop in time | our own; no fitted numbers |
| Lift and where it acts | Slender bodies and thin fins, with their help for each other | Barrowman 1967 (NASA NTRS 20010047838) |
| Lift of the body when it flies sideways | Cross flow | Allen and Perkins, NACA 1048 (1951) |
| Fins square to the wind | Drag of a flat plate, 1.17, growing with the square of the flow through the fin. Nearly nothing in straight flight, but it turns a falling rocket nose first. Fins in the shade of the body count in full | Hoerner 1965; splitting lift this way: Polhamus, NASA TN D-3767 (1966) |
| Friction | Turbulent all along, never below the limit set by the roughness | Prandtl and Schlichting, as in Barrowman 1967 |
| Height of the bumps | Table 4-1. "Ordinary paint", 60 µm, is what we count with unless told otherwise | Barrowman 1967; Niskanen 2009 for ordinary paint |
| Noses, steps, blunt ends | Handbook curves by shape and speed | Hoerner 1965, collected in Niskanen 2009 |
| Suction behind while the engines run | The jets fill part of the blunt end, as much as the mouths of their nozzles cover. That part has no suction | Fleeman, *Tactical Missile Design*; the width of the motor for it: Niskanen 2009 |
| Fin edges | Square: pushed by 85 % of the full stagnation pressure in front, full suction behind. Rounded: the handbook curve in front, half the suction behind. Sharp behind: none | Hoerner 1965, collected in Niskanen 2009 |
| Speed where plate fins may begin to flutter | Solid plates only, one material. The average width of the fin stands in for the width, because a plate does not get thinner towards its tip (our choice; for a fin of even width it is the printed formula) | Martin, NACA TN 4197 (1958) |
| Stiffness against shear | Metals and plastic from Poisson's ratio; wood from table 5-1; paper 0.387 times its stiffness; woven glass and carbon typical values | Wood Handbook 2010; Baum 1981 |
| Table a player brings | Drag replaces ours. With a second drag column for running engines, that one counts while they burn; without it the table counts all the time. Lift: ours is scaled and moved as a whole until it agrees, so that turning is still damped. Straight lines between rows, the end values beyond them | Our own method |

A table a player brings counts for the complete rocket. Once a stage has dropped, our own values take over, because the table says
nothing about what is left.

## Own code in a flight
Players can write a few lines that run 40 times a second beside the control rules (`core/src/code.rs`, our own small language). They read time, height,
speeds, Mach number, air pressure, g, propellant and the time since burnout, staging and the top, and set throttle, air brakes, roll, a speed to hold or a height
to turn round at, or light, stop, drop, open a parachute and land. There are no loops, so it always ends. A mistake is named with its line.

## Side boosters and pods
| What | Method | Source |
|---|---|---|
| Weight, drag, lift, thrust | Each is a small rocket of its own under the same rules, added up at its real place | Our own method; parallel axes for the inertia |
| Push while both burn | Rocket equation in steps, with the thrust and the propellant of all engines that burn | Textbook |
| Where it stands | Against the rocket where that is widest beside it, plus the gap the player sets | Our choice |
| Letting go | When empty, with a push of 1 m/s outwards | Our choice |

Not counted: how neighbours disturb each other's air, fins in the shade of others, and the strength of the fixings. A set of two
uses the average of both sideways inertias. Only the main engine steers. A table of measured air values does not work with them.

## In orbit
| What | Method | Source |
|---|---|---|
| Coasting above 150 km | Steps of 5 s with the same gravity (J2 to J6) and thin air as everywhere else | Runge and Kutta, 4th order |
| Pull of the thinnest air | Drag coefficient 2.2 on the widest cross-section | Usual value for satellites, Vallado |
| Turning | Up to 2 degrees a second. The propellant of the small thrusters is not counted | Our choice |
| Come down | The slowing that puts the low point 40 km up, from the energy of both orbits | Textbook (vis-viva) |

## Files from other programs
| What | Method | Source |
|---|---|---|
| Nose shapes by name | Cone, ogive, ellipse, power, parabola, Haack | Crowell 1996, "The Descriptive Geometry of Nose Cones" |
| Thrust curves (.eng) | Straight lines between the points; push is the area under them | The RASP text format, public |
| Folded parachute | Takes 2.5 times the room of its fibres | Our choice |
| Wood, cardboard, plastic | Density and strength from handbooks, named in `tools/assetgen/weights.py` | Wood Handbook 2010 (US Forest Service) and others |

## Many flights
| What | Method | Source |
|---|---|---|
| Drawing chance values | Latin hypercube: every slice of each bell curve is used once | McKay, Beckman, Conover 1979 |
| The idea itself | Monte Carlo | Metropolis and Ulam 1949 |
| Bell curve from an even number | Formula 26.2 | Abramowitz and Stegun 1964 |
| Ellipses on the map | Main axes of the scatter | Pearson 1901 |
| How sure a share is | Score interval | Wilson 1927 |
| What decides a result | Correlation of ranks | Spearman 1904 |

## Better rockets
"Improve this rocket" uses a pattern search (Hooke and Jeeves 1961), with a penalty for rockets that are not stable enough.

## Crashes
| What | Method | Source |
|---|---|---|
| Joints | Stiff parts, cut open on paper at every step; the load that has to pass is held against the strength of the wall | Our own method |
| How hard soil pushes back | A fixed part, 1.03 MPa for firm clay, and a part for throwing the soil aside, half density x speed^2 | Prandtl; the form is Poncelet's law (1829) |
| Rolling on | A tenth of the push, at the arm of the contact | Usual values for loose ground are 0.05 to 0.3 |
| Loose parts hitting each other | As stiff barrels that do not bounce or rub. Fins do not take part | Momentum and spin are kept |
| Where a wall folds | Every blow sends out 48 force vectors through the rolled-out wall. Where they meet they mark a point and leave half their force. They turn round at the ends. The marks fold in, strongest first | Our own method |
| How wide a fold is | Half a wave of a thin tube pressed along its length, 1.73 x root of (radius x thickness) | Timoshenko and Gere, *Theory of Elastic Stability* |
| How deep | Until the work that crumpled the part is used up, at the bending strength of a plate | Plastic hinges, strength x thickness^2 / 4 per length |

The folds are an estimate that looks right, not a simulation of the metal. They do not weaken the part, and nothing folds in the air.
Hard ground, water, buildings and trees do not count as such yet: everything lands on firm soil.

## Real land

Three launch sites have measured heights within 20 km of the pad (`core/src/land.rs`, `Grid`), read between four points 32 m apart. Changed on
purpose: the pad stands on a raised mound with sloping sides (3 to 8 m high, `app/src/ground.ts`), the yard round it is level within 260 m and the
land is as measured from 560 m, and over the last 2.5 km before the edge it goes over into the smooth
planet. The sea is what lies at zero height and joins the edge of the map, so low land inland stays dry. Rockets touch the mountains, also on
the way up. Checked: Steens Mountain comes out at 2,961 m (published 2,967 m) and Jabal Ram at 1,730 m (published 1,734 m).

## Limits we know of
See "Known errors" in `TRACKING.md`. Drag near and above the speed of sound can be 10 to 35 % off.

## Landing on the engine, on Earth

The speed to come down at follows from the height left: v = 0.8 m/s + sqrt(2 a h), where a is 55% of the push to spare over the weight. It is also held
low enough that the swivelling engine can keep the rocket tail first against its fins, leaning ten degrees out of the wind. For that the engine has only the
part of the weight that the air does not carry already. Above that speed it may lean less, below it more. The push asked for is the weight, plus a, plus 1.5 times the
error in speed; sideways speed is taken away by leaning. Below 1.8 m/s for the last drop, the engine stops. The engine cannot stop and light
again on the way: with it off, nothing would hold the rocket tail first.

## Landing legs

Each leg is two lower tubes side by side and a brace above, meeting at the foot. Statics of that triangle give the load a foot stands from below: the
brace bows out at Euler's load, pi^2 E I / b^2, or the metal gives in. Under the foot a cartridge gives way first, at 80% of what the tubes
stand while the foot also slides (friction 0.7). "Catches at 3 m/s" is the rocket whose energy, and weight on the way, all cartridges
together can take. In the air every tube feels the flow across it, with a drag coefficient of 1.1. Left out: the balance point does not move
when legs swing out, the ground is level, and legs do not touch the launch pad.

A dropped first stage can do the same. It waits 2 s for the rest to get away, lights its engine at the least push, turns upright and comes down as above. The
engine leans against the turning force of the air, which gyroscopes would show, and the speed is kept so low that a lean of ten degrees, with the legs
out, takes at most half of what the engine can hold. Side boosters can come back the same way: they stop with a chosen share of propellant left. Left out: the exhaust of the stage above. There are no
thrusters or steering fins for the way down, so the engine burns all the way; that costs propellant and suits stages dropped low.

## Air brakes

Plates hinged at their upper edge open up to 80 degrees. The push on a plate is square to it and falls with the sine of its angle to the wind, so the
drag area is n x width x length x 1.17 x sin^2(angle) (flat plate: Hoerner, Fluid-Dynamic Drag, 1965), times the pressure of air brought to a stop,
which grows with the Mach number. To turn round at a chosen height, the rocket flies ahead as a point ten times a second, with its own drag and
that of the plates, and halves the range of openings until the top fits. In `core/tests/brakes.rs` it turns round within 1 m of the height it was told.
Left out: air thrown from the plates onto the body and fins, and plates that bend. The part maker says from which speed they would.

## Rotors

Blades that fold out and spin by themselves can take the place of a parachute. Momentum theory for a freely spinning rotor gives a fall at 1.75 times
the speed of the air it would push down in hovering (Leishman, Principles of Helicopter Aerodynamics). Balancing the work of blade friction
against weight times speed adds 0.75 (cd / cl) x tip speed, with cl 0.6 and cd 0.03 along the whole blade: our estimates for small blades. That makes a
drag factor of 0.8 to 1.1 on the circle the blades sweep. The blades weigh as thin carbon shells, and have to fit into the part folded.

## Water

Rockets that come down in the sea float, sink or break there. Three things push on every part: the weight of the water it takes the place of
(Archimedes); drag with the density of sea water (1.1 across a barrel, 0.82 on a flat face); and the blow of hitting the surface, from the growth of
the water that has to move along (von Karman, NACA TN 321, 1929): pi x density x radius x speed squared per metre for a barrel lying flat, at first
touch. Checked by hand in `core/tests/water.rs`: floating depth, speed left after the blow, the first push, and sinking speed.

Our estimates: flat ends are wet all over after 20% of their radius; bobbing dies out with 10% of critical damping; torn off parts that are open at an
end fill in about 4 s. Left out: waves, leaks through crushed walls, and walls that fold from the blow of the water.

Where the sea is: near a coastal site, its measured shore or, at the invented cliff coast, a drawn one. Elsewhere, a map in cells of half a degree, read from the picture of
the Earth (`tools/sea.py`). White sea ice counts as land, and the far sea lies as high as the launch site.

## Heat from fast air

Every part has one skin temperature. A blunt end that meets the air first is heated as Sutton and Graves found (NASA TR R-376, 1971): 1.7415e-4 x root of
(density / radius) x speed cubed. Skin along the flow is heated by the rubbing that also slows it (Reynolds analogy): half the friction factor x 1.24.
In very thin air no more heat comes than the molecules carry. Skin gives heat back by glowing. Cork, foam and ablator lying over it hold heat back.

Checked against aircraft: a cabin at Mach 2.02 and 17 km settles between 85 and 105 C (Concorde: 90 to 100), skin at Mach 3.2 and 24 km between 230 and
320 C (SR-71: the same range over most of it).

Each material has a temperature at which about half of its strength is left (rounded handbook values; for glued fibres, where the glue softens). The game
says so when a part gets hotter, but the part does not lose strength yet. Our estimates: a heat shield chars at 1,900 K and takes 12 MJ with every
kilogram; the sides behind a blunt end get 15% of the heat. Left out: the very tip of a nose, front edges of fins, shocks from one part on
another, heat that flows on into the tanks.

## Gliding wing

A cloth wing of open cells takes the place of a parachute. Lift factor 0.55 flying by itself; drag factor 0.11 for cells, cloth and lines, plus the drag that lift
costs any wing: lift squared / (pi x 0.85 x width / depth). With both brakes pulled: 1.0 and 0.15 more. These are our rounded values for ram-air
wings. Lift stands at right angles to the air flow and leans into turns by up to 26 degrees; nothing else turns it.

The pilot is a small computer. It flies to a point downwind of the pad, circles there, turns against the wind 26 s before the ground, weaves if it has
height to spare, and pulls the brakes in the last 1.2 s. In ten test flights from 2.5 km, in still air and light wind, it lands within 50 m of the pad.
Left out: a wing that folds up in rough air, and the slow drift of its trim. The rocket comes down moving forward and tips over, which often snaps a fin.
