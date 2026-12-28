# Sources and credits

All 3D models are our own, made by the code in `tools/assetgen`. Rockets, parts, engines and the drone are our own designs with invented
names. Every data file says where its numbers come from: **published**, **derived** (calculated) or **estimated** (our judgement).
The formulas of the simulation are in `METHODS.md` with their sources.

## World
| Source | Used for | Licence | Copied files? |
|---|---|---|---|
| US Standard Atmosphere 1976 | Air up to 86 km | Public domain | No |
| NRLMSISE-00, run through [pymsis](https://github.com/SWxTREC/pymsis) 0.13.0 | Air above 86 km | Model public domain, pymsis MIT | No, only computed averages: `tools/assetgen/data/nrlmsise00.json` |
| WGS-84 and EGM-96 | Shape and gravity of the Earth | Public | No |
| Natural Earth 1:110m land, via `world-atlas` 2.0.2 | Continents | Public domain | Yes: `tools/assetgen/data/land-110m.json` |

### Sky seen from space
Packed by `tools/sky.py` into `assets/sky/`.
| Source | Used for | Licence | Copied files? |
|---|---|---|---|
| [d3-celestial](https://github.com/ofrohn/d3-celestial), from the Hipparcos catalogue | 5,044 stars to magnitude 6: place, brightness, colour | BSD 3-Clause, kept beside the files | Yes, repacked |
| NASA Visible Earth: Blue Marble and Earth at Night, as shipped with [three-globe](https://github.com/vasturiano/three-globe) (MIT) | Land by day, town lights by night | NASA pictures, free to use, no endorsement | Yes, made smaller |
| [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720), NASA's Scientific Visualization Studio | Colour and height of the whole Moon (`moon_colour.webp`, `moon_height.webp`) | NASA picture, free to use, no endorsement | Yes, made smaller |
| [astropy](https://www.astropy.org) | Places of the Moon and five planets on 20 March 2025 | BSD 3-Clause | No, only the results |
| [JPL Solar System Dynamics](https://ssd.jpl.nasa.gov) and [NASA planetary fact sheets](https://nssdc.gsfc.nasa.gov/planetary/factsheet/) | Paths of the planets, the Moon's start, sizes, tilts, turning, gravity | Facts from NASA, free to use, no endorsement | Numbers only |

Satellites: heights and tilts are those of real orbits. Where each one is along its orbit is made up. The Milky Way, aurora and glowing air are drawn by our own code.

### Real launch sites
Packed by `tools/terrain.py` into `assets/terrain/`: squares of 41 km round the launch pads on Kauaʻi (Hawaii), in the Alvord Desert (Oregon) and in
Wadi Rum (Jordan). The places are real; no real launch pad is shown.
| Source | Used for | Licence | Copied files? |
|---|---|---|---|
| [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) | Heights and shores, one point every 32 m | Free with notice: © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved | Yes, resampled |
| [Sentinel-2 L2A](https://registry.opendata.aws/sentinel-2-l2a-cogs/) | Colour from above, 10 m a pixel: the middle of several clear days, with the sunlight on slopes taken out | Free with notice: contains modified Copernicus Sentinel data 2023–2025 | Yes, changed |

### Drone
| Source | Used for | Licence | Copied files? |
|---|---|---|---|
| [RotorPy](https://github.com/spencerfolk/rotorpy) (AscTec Hummingbird values) | Thrust coefficient of the propellers | MIT | No |
| [RotorS](https://github.com/ethz-asl/rotors_simulator) (ETH Zurich) | Sideways drag of a turning propeller | Apache 2.0 | No |

### Strength of joints
| Source | Used for | Copied files? |
|---|---|---|
| [ISO 898-1 bolt loads](https://www.engineeringtoolbox.com/metric-bolts-minimum-ultimate-tensile-proof-loads-d_2026.html) | Screws of class 8.8 | No |
| [3M SJ3533N data sheet](https://multimedia.3m.com/mws/media/1582655O/3m-fastener-sj3533n.pdf) | Hook and loop straps | No |

Riveted seams keep 70% of the plate's strength; published tests give 56 to 85%. Soil strength is the textbook formula for
stiff clay (Prandtl). Carbon, nylon, rubber and the springiness of parts are estimates, marked in `tools/assetgen/weights.py`
and `assets/drone/kestrel.json`.

Propeller power, motor and body drag values are estimates, marked in `assets/drone/kestrel.json`.

## Left out on purpose
Propellant mixtures, mixture ratios, chamber temperatures, grain geometry and manufacturing steps. They are not in this
repository. `tests/test_assets.py` guards against this.
