# Calisto: ours beside RocketPy (2026-12-28)

RocketPy 1.14.0 flew the same inputs in the same standard air, without wind (`tools/calisto_rocketpy.py`). Ours is the unchanged
first try from `CALISTO_FIRST_TRY.md`. Nothing was adjusted afterwards.

| | Ours | RocketPy | Difference |
|---|---|---|---|
| Liftoff weight, kg | 19.197 | 19.197 | 0 |
| Balance point / centre of pressure from nose, m | 1.499 / 1.670 | 1.499 / 1.670 | 0 |
| Stability at liftoff / burnout, body widths | 1.35 / 2.26 | 1.35 / 2.26 | 0 |
| Speed leaving the rail, m/s | 30.63 | 30.47 | +0.5% |
| Top speed, m/s | 285.92 | 285.87 | +0.02% |
| Top Mach | 0.8590 | 0.8599 | -0.1% |
| Highest air pressure, Pa | 41 531 | 41 520 | +0.03% |
| Strongest acceleration, m/s2 | 105.29 | 105.28 | +0.01% |
| Highest point above the pad, m | 3308.6 | 3306.0 | +0.08% |
| Time to it, s | 25.94 | 25.89 | +0.2% |
| Touchdown speed, m/s | 5.20 | 5.46 | -4.7% |
| Touchdown time, s | 305.9 | 301.6 | +1.4% |

**Causes.** Height: ours counts from the pad, where the balance point already stands 1 m up; theirs starts at 0. That is 1.0 of the 2.6 m.
Touchdown: we keep the drogue open beside the main parachute (11 m2 together), RocketPy swaps it for the main (10 m2). 5.456 / sqrt(1.1)
is 5.20, our value. Rail speed: probably our fixed time steps, not checked.

**What this proves.** Motion, gravity, air, motor, weights and stability agree with an independent program. Both used the same drag file, so
it says nothing about our drag worked out from shape. It is no comparison with a real flight either.

With rail buttons, which the guide has and the owner's list does not, RocketPy leaves the rail at 26.2 m/s and reaches 3302.6 m.
