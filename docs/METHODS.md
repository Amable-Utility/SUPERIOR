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
| Gusts | Dryden turbulence, made of waves with chance phases | MIL-F-8785C, MIL-HDBK-1797 |

## Air on the rocket
| What | Method | Source |
|---|---|---|
| The Moon's place and pull | Two-body ellipse from its state on the day; its pull less the pull on the Earth itself (third body) | Vallado, *Fundamentals of Astrodynamics*, ch. 8; mean radius and GM from the IAU and the DE440 ephemeris |
| Going to the Moon | Launch plane through the Moon's place on arrival; the burn is found by flying trial paths | our own search |
| How bright the Moon is | Lommel-Seeliger law, scaled to the measured brightness by phase, albedo 0.12 | Allen, *Astrophysical Quantities*; Lane and Irvine 1973 |
| Keeping a speed by throttle | The push that brings the speed back within about a second, plus weight and drag along the way | our own |
| Roll thrusters | A quarter of the nozzles push one way round, at the body's radius, until the gas is used up | torque = inertia x angular acceleration |
| Streamers | Drag factor on the whole flat ribbon, 0.3 unless set | rule of thumb from model rocketry; measured ones range widely |
| Landing on the Moon | The braking is flown ahead as a point ten times a second (midpoint rule, thrust against the motion, mass falling), and the engine lit when it would only just stop in time | our own; no fitted numbers |
| Lift and where it acts | Slender bodies and thin fins, with their help for each other | Barrowman 1967 (NASA NTRS 20010047838) |
| Lift of the body when it flies sideways | Cross flow | Allen and Perkins, NACA 1048 (1951) |
| Friction | Turbulent all along, never below the limit set by the roughness | Prandtl and Schlichting, as in Barrowman 1967 |
| Height of the bumps | Table 4-1. "Ordinary paint", 60 µm, is what we count with unless told otherwise | Barrowman 1967; Niskanen 2009 for ordinary paint |
| Noses, steps, blunt ends | Handbook curves by shape and speed | Hoerner 1965, collected in Niskanen 2009 |
| Fin edges | Square: pushed by 85 % of the full stagnation pressure in front, full suction behind. Rounded: the handbook curve in front, half the suction behind. Sharp behind: none | Hoerner 1965, collected in Niskanen 2009 |
| Speed where plate fins may begin to flutter | Solid plates only, one material. The average width of the fin stands in for the width, because a plate does not get thinner towards its tip (our choice; for a fin of even width it is the printed formula) | Martin, NACA TN 4197 (1958) |
| Stiffness against shear | Metals and plastic from Poisson's ratio; wood from table 5-1; paper 0.387 times its stiffness; woven glass and carbon typical values | Wood Handbook 2010; Baum 1981 |
| Table a player brings | Drag replaces ours. Lift: ours is scaled and moved as a whole until it agrees, so that turning is still damped. Straight lines between rows, the end values beyond them | Our own method |

A table a player brings counts for the complete rocket. Once a stage has dropped, our own values take over, because the table says
nothing about what is left.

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

## Limits we know of
See "Known errors" in `TRACKING.md`. Drag near and above the speed of sound can be 10 to 35 % off.
