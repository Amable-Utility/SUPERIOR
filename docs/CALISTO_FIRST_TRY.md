# Calisto, first try (2026-12-28)

Calisto is the example rocket of the RocketPy project. This is the output of our first run, unchanged. RocketPy's results were not
looked at and nothing was tuned. Run it with `cargo run --release --example calisto`.

- **Inputs from the owner's list:** sizes, masses, inertia, motor, parachutes, and the drag and thrust files (`assets/benchmarks/calisto/`, MIT licence).
- **Not in the list, taken from the inputs in RocketPy's guide:** launch site at 1400 m, 5.2 m rail leaning at 85° to the north, middle of the grains 0.397 m above the nozzle.
- **Our own choice:** standard air without wind (their guide uses the forecast of the day), straight trailing edge of the fins, and the
  drogue stays open next to the main parachute. No opening delay.

```
mass at liftoff 19.197 kg, at burnout 16.241 kg, propellant 2.956 kg
balance point 1.499 m, centre of pressure 1.670 m from the nose tip
static margin 1.35 at liftoff, 2.26 body widths at burnout
time s  height m  speed m/s   Mach  drag N  thrust N  margin
  0.00 s Ignition { stage: 0 }
   0.0       1.0       0.00  0.000    -0.0       7.6    1.35
  0.06 s Liftoff
  0.41 s RailExit { speed_m_s: 30.626695205414578 }
   1.0      40.2      86.86  0.259    19.5    2034.0    1.66
   2.0     176.3     185.62  0.555    88.1    1900.0    2.21
   3.0     405.4     272.51  0.818   198.4    1650.0    2.95
  3.90 s Burnout { stage: 0 }
   4.0     686.4     277.36  0.835   204.5       0.0    3.07
   5.0     951.5     256.50  0.775   162.9       0.0    2.93
   6.0    1196.8     237.56  0.719   137.2       0.0    2.83
   7.0    1424.0     220.11  0.668   113.6       0.0    2.74
   8.0    1634.3     204.04  0.621    93.8       0.0    2.67
   9.0    1829.2     189.07  0.577    77.8       0.0    2.61
  10.0    2009.5     175.00  0.535    64.7       0.0    2.56
  11.0    2176.0     161.67  0.495    54.0       0.0    2.51
  12.0    2329.5     148.96  0.457    45.0       0.0    2.47
  13.0    2470.4     136.78  0.421    37.4       0.0    2.44
  14.0    2599.3     125.05  0.385    30.8       0.0    2.41
  15.0    2716.6     113.72  0.351    25.2       0.0    2.39
  16.0    2822.5     102.74  0.317    20.4       0.0    2.36
  17.0    2917.4      92.08  0.285    16.3       0.0    2.34
  18.0    3001.6      81.71  0.253    12.7       0.0    2.33
  19.0    3075.2      71.63  0.222     9.8       0.0    2.31
  20.0    3138.5      61.82  0.192     7.3       0.0    2.30
  21.0    3191.6      52.34  0.162     5.2       0.0    2.29
  22.0    3234.7      43.26  0.134     3.6       0.0    2.28
  23.0    3267.8      34.78  0.108     2.3       0.0    2.28
  24.0    3291.0      27.33  0.085     1.4       0.0    2.27
  25.0    3304.6      21.82  0.068     0.9       0.0    2.27
  25.93 s Apogee { height_m: 3308.6449560355395 }
  25.93 s Parachute { index: 0 }
  26.0    3308.6      19.69  0.061     0.7       0.0    2.27
  27.0    3304.0      16.52  0.051    -0.5       0.0    2.27
  28.0    3293.6      15.83  0.049    -0.3       0.0    2.27
  29.0    3278.8      17.42  0.054    -0.5       0.0    2.27
  30.0    3261.2      18.86  0.059    -0.7       0.0    2.27
  50.0    2860.5      19.94  0.062    -0.8       0.0    2.27
  70.0    2465.9      19.53  0.060    -0.8       0.0    2.27
  90.0    2079.3      19.13  0.059    -0.8       0.0    2.27
 110.0    1700.4      18.76  0.057    -0.8       0.0    2.27
 130.0    1328.7      18.41  0.056    -0.8       0.0    2.27
 150.0     963.9      18.07  0.055    -0.8       0.0    2.27
  159.11 s Parachute { index: 1 }
 170.0     720.5       5.39  0.016    -0.1       0.0    2.26
 190.0     612.9       5.36  0.016    -0.1       0.0    2.26
 210.0     506.0       5.33  0.016    -0.1       0.0    2.26
 230.0     399.6       5.30  0.016    -0.1       0.0    2.26
 250.0     293.8       5.28  0.016    -0.1       0.0    2.26
 270.0     188.5       5.25  0.016    -0.1       0.0    2.26
 290.0      83.8       5.22  0.016    -0.1       0.0    2.26
  305.86 s Touchdown { speed_m_s: 5.20102581198133 }
Summary {
    rail_exit_speed_m_s: 30.626695205414578,
    apogee_m: 3308.6449560355395,
    apogee_time_s: 25.9375,
    max_speed_m_s: 285.9215728705991,
    max_mach: 0.8589514177418793,
    max_dynamic_pressure_pa: 41531.01511514121,
    max_felt_acceleration_m_s2: 115.0625724616554,
    max_acceleration_m_s2: 105.28609551466063,
    max_angle_of_attack_deg: 2.376092636235575,
    max_entry_g: 1.769753764847518,
    touchdown_speed_m_s: Some(
        5.20102581198133,
    ),
}
```
