"""The X/Y belts and the parts that turn: the GT2 pulleys and belt rollers they wrap, and the Z lead
screws with their couplers. The belts aren't in the CAD; they are described by their path for the
viewer, which works out the runs and wraps from the bodies' poses (see LoopDef in
src/machine/manifest.ts). Turns are linear in the joint values: angle about the part's axis (+y, up)
= Σ by[body] × that body's joint value, right-handed.

Everything here is in the GLB frame (mm, Y up) at the home pose.
"""
import numpy as np
import beltpath

UP = np.array([0.0, 1.0, 0.0])
GT2_PITCH = 2.0
# GT2 belt section: 1.38 mm thick with 0.75 mm teeth, its pitch line (the cords) 0.254 mm out from
# the tooth lands. A belt's back running on a smooth surface puts the pitch line 1.38 - 0.75 - 0.254
# out from it; its teeth running on a 20T-size idler put it 0.254 out from the idler's surface, as for
# a toothed pulley's tips.
BACK_TO_PITCH = 1.38 - 0.75 - 0.254
PLD = 0.254

# CoreXY routing, each belt from the clamp it starts at to the one it ends at, both on the toolhead.
# Each motor pulley sends one run straight forward along the outside of the frame to the front corner
# rollers, across the front and back along the other side to the gantry's front roller there, which
# turns it in to the toolhead. Its other run goes forward to the gantry's back roller on its own side,
# which turns it in to the toolhead from the other side. The two belts are mirror images on two
# planes (the right motor's 8.5 mm below the left's) and cross over in plan. Wraps: +1 anticlockwise
# seen from above (the belt's teeth on it), -1 clockwise (its back on it); paths run so the motor
# pulleys are wrapped anticlockwise.
BELTS = {
    "lower": ["clamp",
              ("Gantry Belt Roller (front left)", 1), ("Belt Roller (left lower)", 1),
              ("Belt Roller (right lower)", 1), ("GT2 Timing Pulley (right)", 1),
              ("Gantry Belt Roller (back right)", -1),
              "clamp"],
    "upper": ["clamp",
              ("Gantry Belt Roller (back left)", -1), ("GT2 Timing Pulley (left)", 1),
              ("Belt Roller (left upper)", 1), ("Belt Roller (right upper)", 1),
              ("Gantry Belt Roller (front right)", 1),
              "clamp"],
}
# The parts that turn with each pulley: its grub screws are merged into the pulley's node.
Z_DRIVE = [("Lead Screw (left)", "Lead Screw Coupler (left)"), ("Lead Screw (right)", "Lead Screw Coupler (right)")]


def radii(mesh, centre):
    v = mesh.vertices
    return np.hypot(v[:, 0] - centre[0], v[:, 2] - centre[2])


def axis_centre(mesh):
    """Centre of a part turning about a vertical axis: the middle of its bounds."""
    return mesh.bounds.mean(0)


def roller(mesh):
    """A flanged belt roller: its centre (at the middle of its height) and running-surface radius."""
    c = axis_centre(mesh)
    r = radii(mesh, c)
    return c, r[r > r.max() / 2].min()  # the flanges are the largest radius, the bore well inside half


def pulley_teeth(mesh, plane_y):
    """Tooth count of a toothed pulley from the ring of vertices at one end of its toothed band."""
    c = axis_centre(mesh)
    v, r = mesh.vertices, radii(mesh, c)
    near = (np.abs(v[:, 1] - plane_y) < 4) & (r > 0.6 * r.max()) & (r < 0.9 * r.max())
    ring_y = v[near, 1].min()  # the band's lower end face
    ring = near & (np.abs(v[:, 1] - ring_y) < 0.05)
    a = np.arctan2(v[ring, 2] - c[2], v[ring, 0] - c[0])
    rr = r[ring][np.argsort(a)]
    tip = rr > (rr.min() + rr.max()) / 2
    return int(np.sum(tip & ~np.roll(tip, 1)))


def clamp_x(meshes, toolhead, y, z, side):
    """Where a belt line along X at (y, z) first meets the toolhead coming from the left or right."""
    xs = []
    for name in toolhead:
        section = meshes[name].section(plane_origin=[0, y, 0], plane_normal=UP)
        if section is None:
            continue
        for line in section.discrete:
            a, b = line[:-1], line[1:]
            cross = (a[:, 2] - z) * (b[:, 2] - z) < 0
            f = (z - a[cross, 2]) / (b[cross, 2] - a[cross, 2])
            xs.extend(a[cross, 0] + f * (b[cross, 0] - a[cross, 0]))
    return min(xs) if side < 0 else max(xs)


def belts(meshes, body_of, toolhead):
    """The belt loops, and for each pulley and roller its centre, radius and wrap per belt."""
    loops, stops = [], {}
    for path in BELTS.values():
        named = [s for s in path if s != "clamp"]
        plane_y = np.mean([roller(meshes[n])[0][1] for n, _ in named if "Roller" in n])
        stops_here = []
        for name, wrap in named:
            if name.startswith("GT2"):
                c, _ = roller(meshes[name])
                radius = pulley_teeth(meshes[name], plane_y) * GT2_PITCH / (2 * np.pi)
            else:
                c, surface = roller(meshes[name])
                radius = surface + (PLD if wrap > 0 else BACK_TO_PITCH)
            stops_here.append(dict(body=body_of[name], centre=[c[0], plane_y, c[2]], radius=radius, wrap=wrap, name=name))
        # Each clamp sits on the run from its neighbouring roller, which runs along X (the toolhead's
        # travel), where that run meets the toolhead.
        toolhead_x = np.mean([axis_centre(meshes[n])[0] for n in toolhead])
        ends = []
        for neighbour, outward in ((stops_here[0], 1), (stops_here[-1], -1)):
            side = np.sign(neighbour["centre"][0] - toolhead_x)  # the clamp faces this roller
            t = np.array([side * outward, 0, 0])  # direction of travel along the run
            z = neighbour["centre"][2] - neighbour["wrap"] * neighbour["radius"] * np.cross(UP, t)[2]
            ends.append(dict(body="x", centre=[clamp_x(meshes, toolhead, plane_y, z, side), plane_y, z], radius=0.0, wrap=1))
        full = [ends[0], *stops_here, ends[1]]
        for s in full:
            s["centre"] = [round(float(v), 3) for v in s["centre"]]
            s["radius"] = round(float(s["radius"]), 3)
        loops.append(dict(kind="belt", group="xy", closed=False, normal=UP.tolist(),
                          path=[{k: s[k] for k in ("body", "centre", "radius", "wrap")} for s in full],
                          width=belt_width(meshes, named), pitch=GT2_PITCH))
        for i, s in enumerate(full[1:-1], 1):
            stops[s["name"]] = (len(loops) - 1, i)
    return loops, stops


def belt_width(meshes, named):
    """The belt runs between the rollers' flanges, with some side clearance: 6 mm for a 6.5 mm channel."""
    mesh = meshes[next(n for n, _ in named if "Roller" in n)]
    c, surface = roller(mesh)
    v, r = mesh.vertices, radii(mesh, c)
    on = v[np.abs(r - surface) < 0.01, 1]
    return float(np.floor(on.max() - on.min()))


def pose(bodies, joints):
    """Offset of each body from home for joint values {body: value} (prismatic joints)."""
    by_id = {b["id"]: b for b in bodies}

    def offset(i):
        b = by_id[i]
        own = np.array(b["joint"]["axis"]) * joints.get(i, 0.0) if b["joint"] else np.zeros(3)
        return own + (offset(b["parent"]) if b["parent"] else 0)
    return {i: offset(i) for i in by_id}


def travel_grid(bodies, ids, n=9):
    limits = {b["id"]: (b["joint"]["min"], b["joint"]["max"]) for b in bodies if b["id"] in ids}
    axes = [np.linspace(*limits[i], n) for i in ids]
    return [dict(zip(ids, v)) for v in np.array(np.meshgrid(*axes)).reshape(len(ids), -1).T]


def belt_turns(loops, stops, bodies, moving=("x", "y")):
    """Turn of each pulley and roller, fitted (it is linear up to tiny run-angle changes) over the travel."""
    grid = travel_grid(bodies, list(moving))
    home = pose(bodies, {})
    turns, worst = {}, 0.0
    for name, (li, k) in stops.items():
        stop = loops[li]["path"][k]
        A, b = [], []
        for joints in grid:
            angle = beltpath.turn(loops[li], home, pose(bodies, joints), k)
            A.append([joints[i] for i in moving])
            b.append(angle)
        coef, *_ = np.linalg.lstsq(np.array(A), np.array(b), rcond=None)
        worst = max(worst, np.abs(np.array(A) @ coef - b).max() * stop["radius"])
        turns[name] = dict(origin=stop["centre"], axis=UP.tolist(),
                           by={i: round(float(c), 6) for i, c in zip(moving, coef) if abs(c) > 1e-4})
    return turns, worst


def lead(mesh, centre):
    """A lead screw's lead, mm per turn, signed + for a right-hand thread, and its number of starts.

    The thread's cross-section rotates about the axis by 360° per lead of height (anticlockwise
    seen from above going up for a right-hand thread). Compare sections a little apart, then
    further apart (searching near the expected rotation) for precision.
    """
    def profile(y, n=3600):
        s = mesh.section(plane_origin=[0, y, 0], plane_normal=UP)
        p = np.vstack(s.discrete)
        a = -np.arctan2(p[:, 2] - centre[2], p[:, 0] - centre[0])  # anticlockwise about +y
        r = np.hypot(p[:, 0] - centre[0], p[:, 2] - centre[2])
        o = np.argsort(a)
        return np.interp(np.linspace(-np.pi, np.pi, n, endpoint=False), a[o], r[o], period=2 * np.pi)

    y0 = mesh.bounds.mean(0)[1]
    p0 = profile(y0)
    starts = int(np.argmax(np.abs(np.fft.rfft(p0 - p0.mean()))[1:20]) + 1)
    step = 360 / len(p0)
    half = len(p0) // (2 * starts)  # the profile repeats every 360°/starts
    rate = 0.0  # degrees per mm of height
    for dy in (0.1, 0.5, 2.0, 8.0):
        expected = int(round(rate * dy / step))
        shifts = np.arange(expected - half, expected + half)
        best = max(shifts, key=lambda k: np.dot(np.roll(p0, k), profile(y0 + dy)))
        rate = best * step / dy
    return 360 / rate, starts


def z_drive_turns(meshes, bodies):
    """The lead screws and their couplers turn by 2π per lead of the bed's travel."""
    axis = np.array(next(b for b in bodies if b["id"] == "z")["joint"]["axis"])
    turns, leads = {}, []
    for screw, coupler in Z_DRIVE:
        c = axis_centre(meshes[screw])
        signed, starts = lead(meshes[screw], c)
        signed = round(signed, 1)  # measured to about 0.05%; leads are round numbers
        leads.append((screw, signed, starts))
        # The nut rides the bed; a right-hand screw turning +θ about +y moves it -θ/2π leads along +y.
        rate = -2 * np.pi * float(axis @ UP) / signed
        for name in (screw, coupler):
            turns[name] = dict(origin=[round(float(c[0]), 3), round(float(c[1]), 3), round(float(c[2]), 3)],
                               axis=UP.tolist(), by={"z": round(rate, 6)})
    return turns, leads


def spring_bands(meshes):
    """The constant-force springs' bands: from each coil, at the top of the frame, straight down its
    inner side to the Z axis plate, which they hold up. The CAD has only the coils; the viewer draws
    the bands as plain steel loops (kind "band") clamped at both ends."""
    plate_top = meshes["Z Axis Plate"].bounds[1][1]
    bands = []
    for side in ("left", "right"):
        lo, hi = meshes[f"Constant-Force Spring ({side})"].bounds
        inner = hi[0] if side == "left" else lo[0]
        x = inner - np.sign(inner) * 0.2  # half the band's thickness in from the coil's edge
        z = (lo[2] + hi[2]) / 2
        width = 0.9 * (hi[2] - lo[2])
        bands.append(dict(kind="band", group="z", closed=False, normal=[0, 0, 1], width=round(width, 1), pitch=5,
                          path=[dict(body="frame", centre=[round(x, 2), round(lo[1] + 1, 2), round(z, 2)], radius=0, wrap=1),
                                dict(body="z", centre=[round(x, 2), round(plate_top, 2), round(z, 2)], radius=0, wrap=1)]))
    return bands
