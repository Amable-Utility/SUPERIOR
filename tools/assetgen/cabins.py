"""Crew cabins, at real size and kept simple: seats, crew, panels, lockers, tanks and parachutes.

Drawn as the crew sees it: x to their right, y to the nose, z to the top of their heads. seated() then turns
it so the cutaway opens on their right side, like the outside models. Main sizes are measured from NASA's
cabin drawings; see docs/ROCKET_INTERIOR.txt.
"""
import math

from insideshapes import bottle, cut, sphere, spot
from meshlib import Mesh, box, cylinder, lathe, rot_x, rot_y, rot_z, strut

IN = 0.0254


def seated(pieces):
    out = []
    for name, m in pieces:
        turned = Mesh().merge(m, rot=rot_y(-math.pi / 2))
        out.append((name, cut(turned) if getattr(m, "cut", False) else turned))
    return out


def limb(m, mat, a, b, r):
    strut(m, mat, a, b, r, 12)
    for end in (a, b):
        sphere(r, end, mat, m, 1)


def person(m, x, back, hip):
    """Seated adult, 1.78 m tall when standing. back: height of the seat back. hip: how far up the hips are."""
    y = back + 0.14
    limb(m, "suit_white", (x, y, hip), (x, y, hip + 0.42), 0.14)
    sphere(0.155, (x, y, hip + 0.71), "suit_white", m)
    sphere(0.12, (x, y + 0.06, hip + 0.71), "camera_glass", m)
    for s in (-1, 1):
        knee = (x + 0.11 * s, y + 0.43, hip + 0.08)
        foot = (x + 0.11 * s, y + 0.40, hip - 0.34)
        limb(m, "suit_white", (x + 0.09 * s, y, hip), knee, 0.075)
        limb(m, "suit_white", knee, foot, 0.06)
        elbow = (x + 0.23 * s, y + 0.06, hip + 0.22)
        limb(m, "suit_white", (x + 0.2 * s, y, hip + 0.48), elbow, 0.055)
        limb(m, "suit_white", elbow, (x + 0.2 * s, y + 0.29, hip + 0.16), 0.045)


def seat(m, x, back, hip, width=0.54, mat="box_grey"):
    box(m, mat, (x, back - 0.03, hip + 0.35), (width, 0.05, 1.0))
    box(m, mat, (x, back + 0.24, hip - 0.13), (width, 0.48, 0.04))


def crew(places, back, hip, width=0.54):
    seats, people = Mesh(), Mesh()
    for x in places:
        seat(seats, x, back, hip, width)
        person(people, x, back, hip)
    return [("seats", seats), ("crew, 1.78 m tall for scale", people)]


def vessel(profile):
    """The airtight wall. profile: (radius, height) from the floor up."""
    return ("airtight cabin wall", cut(lathe(Mesh(), "cabin_wall", profile, 48)))


def panel(m, at, size, tilt=0.0):
    """Instrument board facing the crew, with a dark face."""
    box(m, "box_grey", at, (size[0], 0.05, size[1]), rot_x(tilt))
    box(m, "box_black", (at[0], at[1] - 0.028, at[2]), (size[0] * 0.9, 0.012, size[1] * 0.86), rot_x(tilt))


def mercury():
    board, chutes, kit, retro = Mesh(), Mesh(), Mesh(), Mesh()
    panel(board, (0.04, 0.95, 0.27), (0.61, 0.55), 0.2)
    panel(board, (0, 0.88, 0.13), (0.30, 0.29), 0.2)
    scope = cylinder(Mesh(), "engine_metal", 0.05, 0.0, 0.32, 20)
    periscope = Mesh().merge(scope, (0, 1.0, -0.26), rot_x(-math.pi / 2))
    for z in (-0.19, 0.19):
        bottle(0.17, 1.5, 1.98, (0, 0, z), "ripstop_nylon", 0.06, chutes)
    bottle(0.12, 2.06, 2.34, mat="ripstop_white", dome=0.04, m=chutes)
    for x, z in ((-0.404, -0.086), (-0.315, -0.324)):
        sphere(0.118, (x, 0.85, z), m=kit)
    for k in range(3):
        bottle(0.13, -0.4, -0.06, spot(0.22, 2 * math.pi * k / 3), "engine_metal", 0.05, retro)
    return seated([vessel([(0, 0.17), (0.5, 0.18), (0.78, 0.27), (0.38, 1.33), (0, 1.36)]), *crew([0], 0.33, -0.2),
                   ("instrument panel", board), ("periscope", periscope), ("nitrogen bottles", kit),
                   ("parachutes, packed", chutes), ("braking rockets", retro)])


def gemini():
    board, lockers, chute, tanks, retro, radar = Mesh(), Mesh(), Mesh(), Mesh(), Mesh(), Mesh()
    for x in (-0.36, 0.36):
        panel(board, (x, 3.36, 0.14), (0.40, 0.28), 0.2)
    panel(board, (0, 3.2, 0.12), (0.24, 0.62), 0.2)
    for x in (-0.3, 0, 0.3):
        box(lockers, "box_grey", (x, 2.56, 0.2), (0.24, 0.1, 0.5))
    bottle(0.29, 4.75, 5.35, mat="ripstop_nylon", dome=0.08, m=chute)
    for k in range(4):
        sphere(21.12 * IN / 2, spot(0.85, math.pi / 4 + k * math.pi / 2, 0.75), m=tanks)
        sphere(0.17, spot(0.42, k * math.pi / 2, 1.95), "engine_metal", retro)
    sphere(16.2 * IN / 2, (0, 0.75, 0), "bare_metal", tanks)
    cylinder(radar, "box_black", 0.24, 5.5, 5.62, 28)
    return seated([vessel([(0, 2.5), (0.9, 2.5), (1.0, 2.55), (0.50, 3.70), (0, 3.76)]), *crew([-0.36, 0.36], 2.64, -0.26, 0.5),
                   ("instrument panels", board), ("lockers", lockers), ("parachute, packed", chute),
                   ("thruster fuel and helium tanks", tanks), ("braking rockets", retro), ("meeting radar", radar)])


def apollo():
    board, bays, lockers, struts, hatch, chutes = Mesh(), Mesh(), Mesh(), Mesh(), Mesh(), Mesh()
    panel(board, (0, 1.72, 0), (1.0, 0.9))
    slope = math.atan2(0.30, 0.48)
    for s in (-1, 1):  # the outer thirds bend back towards the crew: 2.13 m in all
        wing = Mesh()
        panel(wing, (0, 0, 0), (0.566, 0.84))
        board.merge(wing, (0.74 * s, 1.57, 0), rot_z(-s * slope))
        box(bays, "box_grey", (1.12 * s, 0.62, -0.3), (0.2, 0.66, 1.0), rot_y(s * 0.31))
        for z in (0.5, -0.5):
            strut(struts, "bare_metal", (0.4 * s, 0.8, z * 0.9), (0.38 * s, 1.88, z), 0.035, 12)
        box(lockers, "box_grey", (0.75 * s, 0.28, 0.35), (0.6, 0.24, 0.6))
    box(bays, "box_grey", (0, 0.60, -1.03), (1.3, 0.76, 0.16))
    box(bays, "box_black", (0, 1.24, -0.92), (0.46, 0.4, 0.16), rot_x(0.55))
    for x in (-0.48, -0.16, 0.16, 0.48):
        box(lockers, "box_grey", (x, 0.2, -0.75), (0.3, 0.2, 0.3))
    cylinder(hatch, "bare_metal", 0.38, 2.0, 2.05, 40)
    for k in range(5):
        a = 2 * math.pi * k / 5
        box(chutes, "ripstop_nylon" if k < 3 else "ripstop_white", spot(0.5, a, 2.18), (0.13, 0.22, 0.4), rot_y(-a))
    return seated([vessel([(0, -0.17), (0.8, -0.10), (1.35, 0.05), (1.56, 0.26), (1.60, 0.5), (0.68, 1.95), (0.42, 2.03), (0.40, 2.7)]),
                   *crew([-0.61, 0, 0.61], 0.80, -0.2, 0.53), ("main instrument panel", board), ("equipment bays", bays),
                   ("lockers", lockers), ("struts that soften the landing", struts), ("tunnel hatch", hatch), ("parachutes, packed", chutes)])


CABINS = {"capsule_mercury": mercury, "capsule_gemini": gemini, "capsule_apollo": apollo}
