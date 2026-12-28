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

## Second test: our own drag from shape (2026-12-28)

The drag file is left aside and drag comes from the outline alone: `cargo run --release --example calisto -- shape`. First try, unchanged.
Fin thickness is not published, so 3 mm was fixed before the run.

| | Drag from shape | Drag file | Difference |
|---|---|---|---|
| Highest point above the pad, m | 3080.0 | 3308.6 | -6.9% |
| Time to it, s | 24.87 | 25.94 | -4.1% |
| Top speed, m/s | 282.4 | 285.9 | -1.2% |

| Mach | Ours | File | Difference |
|---|---|---|---|
| 0.1 | 0.429 | 0.402 | +7% |
| 0.3 | 0.438 | 0.382 | +15% |
| 0.5 | 0.457 | 0.381 | +20% |
| 0.8 | 0.520 | 0.401 | +30% |
| 1.0 | 0.644 | 0.627 | +3% |
| 1.3 | 0.560 | 0.656 | -15% |
| 2.0 | 0.416 | 0.512 | -19% |

**Tracing it.** Diagnostic runs, nothing in the game was changed:

- Fin thickness hardly matters: 3102 m at 2 mm, 3038 m at 5 mm.
- **Roughness of the skin matters most.** We take ordinary paint, bumps of 60 micrometres, for every rocket. Calisto's is not published.
  20 micrometres gives 3219 m, 5 (smooth paint) gives 3356 m. The file's 3309 m lies between, so it is a missing input. It was not picked to fit.
- **Above Mach 1 we are 15 to 19% low, and smoother skin makes that worse.** So something in the supersonic part differs. Not found
  yet. This flight stays below Mach 0.86 and is not touched by it.
- How the drag file itself was made is not stated in it, so it is a reference, not a measurement.

## Tracing the gap above Mach 1 (2026-12-28)

The line above that "something in the supersonic part differs" is about us against Calisto's drag file. To see which of the two is off, our
formulas were set beside real measurements: the RM-10 research rocket, body without fins, polished, at a Reynolds number of 30 million
(NACA Report 1160, 1954, figure 6, read to about 0.002). The code matches the handbook formulas as we know them. Now a test in `core/src/drag.rs`.

| | Mach 1.49, ours | measured | Mach 1.98, ours | measured |
|---|---|---|---|---|
| Friction | 0.078 | 0.080 | 0.071 | 0.073 |
| Pressure ahead of the base | 0.044 | 0.046 | 0.033 | 0.042 |
| Suction behind the base | 0.062 | 0.035 | 0.047 | 0.036 |
| Total | 0.185 | 0.156 | 0.150 | 0.148 |

- **No missing drag on the body up to Mach 2.** We are 1 to 19% *above* the measurement there, so the body formulas do not explain
  being 15 to 19% *below* Calisto's file.
- **Two real weaknesses of ours:** suction behind a tapered tail is too strong near Mach 1.5, and pressure on the nose fades too fast
  with speed (21% low at Mach 2). Against LV4's published table we are 11% low at Mach 3. Left as they are until there is a better formula with a source.
- **Fins are the likely place, not proven.** The list gives neither their thickness nor their edges. We take rounded edges, 3 mm. Square edges would
  add about 0.04, and 5 mm square ones about 0.11; the gap at Mach 1.3 and 2 is 0.10. The same change would also raise drag below Mach 1.
- RM-10's own fins are thin and sharp, which our formula for rounded edges does not cover, so fins are not checked by this.
