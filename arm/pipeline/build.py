"""Pack the meshed arm parts into one GLB (a node per part) and write machine.json: the bodies
and joints measured from the CAD, joint limits, part groups, explode offsets and facts.

GLB frame: millimetres, Y up (the CAD is Z up), the base on y = 0 with its yaw axis through
x = z = 0, turned about that axis so the arm reaches along +X and the shoulder and elbow axes lie
along Z.

usage: build.py <work dir> <out .glb> <out machine.json>
"""
import sys, json, pathlib
import numpy as np, trimesh
sys.path.insert(0, str(pathlib.Path(__file__).parent))  # run with -I, which leaves it off
import joints, limits, motion
from parts import ACTUATORS, BODIES, GROUPS, WRIST, assign, base_name, centre

work, glb_out, manifest_out = (pathlib.Path(a) for a in sys.argv[1:4])
parts = json.load(open(work / "parts.json"))
survey = json.load(open(work / "survey.json"))
for p, s in zip(parts, survey, strict=True):
    assert p["path"] == s["path"]
    p["survey"], p["bbox"], p["matrix"] = s, np.array(p["bbox"]), np.array(p["matrix"])


def find(name, inside=None):
    """Survey records of the parts called `name` (any " (n)" copy), at the top level or in an
    instance."""
    depth = 2 if inside is None else 3
    return [p["survey"] for p in parts if len(p["path"]) == depth and base_name(p["path"][-1]) == name
            and (inside is None or p["path"][1] == inside)]


# ---- joint axes, CAD frame -------------------------------------------------------------------
FITS = {  # body -> the bearings its joint turns on
    "turret": find("Bearing") + find("skf_bearing_61812-2rz_2_1"),
    "upperArm": find("Part 12"),                 # 61809 bearings either side of the shoulder
    "forearm": find("bearing"),                  # the elbow pin's two bearings
    "wrist": find("Part 2", WRIST) + find("Part 4", WRIST),
    "tool": find("Part 8", WRIST) + find("Part 9", WRIST),
}
cad_axes = {body: joints.fit_axis(records) for body, records in FITS.items()}
actuator_axes = {inst: joints.fit_axis(find("Sun Gear", inst)) for inst in ACTUATORS}
checks = {
    "shoulder actuator vs shoulder bearings": joints.line_gap(*cad_axes["upperArm"][:2], *actuator_axes["Robotic Actuator V2 <2>"][:2]),
    "elbow sprocket vs elbow bearings": joints.line_gap(*cad_axes["forearm"][:2], *joints.fit_axis(find("Sprocket"))[:2]),
    "motor sprocket vs elbow actuator": joints.line_gap(*joints.fit_axis(find("Motor Side Sprocket"))[:2], *actuator_axes["Robotic Actuator V2 <3>"][:2]),
    "base spur gear vs base actuator": joints.line_gap(*joints.fit_axis(find("Base Spur Gear"))[:2], *actuator_axes["Robotic Actuator V2 <1>"][:2]),
    "roll pinion to roll axis (gear centre distance)": joints.line_gap(*joints.fit_axis(find("Spur gear (20 teeth)", WRIST))[:2], *cad_axes["wrist"][:2]),
}
for body, (point, d, residual) in cad_axes.items():
    print(f"{body:9s} axis {np.round(d, 4)} through {np.round(point, 2)}, bearings off it by {residual:.3f} mm")
for what, (angle, gap) in checks.items():
    print(f"  {what}: {angle:.3f} deg apart, {gap:.2f} mm")

# ---- GLB frame -------------------------------------------------------------------------------
Z_UP = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)  # CAD (x, y, z) -> (x, z, -y)
shoulder_dir = Z_UP @ cad_axes["upperArm"][1]
reach_dir = np.cross(shoulder_dir, [0, 1, 0])
reach_dir /= np.linalg.norm(reach_dir)
if reach_dir @ (Z_UP @ cad_axes["forearm"][0]) < 0:
    reach_dir = -reach_dir
YAW = np.array([[reach_dir[0], 0, reach_dir[2]], [0, 1, 0], [-reach_dir[2], 0, reach_dir[0]]])  # reach -> +X
ROT = YAW @ Z_UP
yaw_point = ROT @ cad_axes["turret"][0]
SHIFT = np.array([-yaw_point[0], 0.0, -yaw_point[2]])  # y is set once the meshes are placed


def glb_point(p):
    return ROT @ p + SHIFT


def load(shape, cache={}):
    path = work / "mesh" / f"{shape}.npz"
    if shape not in cache:
        cache[shape] = np.load(path) if path.exists() else None
    return cache[shape]


def part_mesh(p):
    d = load(p["shape"])
    if d is None:
        return None
    M = ROT @ p["matrix"][:3, :3]
    mesh = trimesh.Trimesh(d["v"] @ M.T + (ROT @ p["matrix"][:3, 3] + SHIFT), d["f"],
                           vertex_normals=d["n"] @ M.T, process=False)
    colour = np.zeros((len(d["v"]), 3), np.float32)
    colour[d["f"].ravel()] = np.repeat(d["c"], 3, axis=0)
    rgba = np.hstack([colour, np.ones((len(colour), 1))])
    mesh.visual = trimesh.visual.ColorVisuals(mesh, vertex_colors=(rgba * 255).round().astype(np.uint8))
    return mesh


# The base bearing's ring of balls is hidden between its rings and shields, and its spheres trip
# the actuator meshing's re-triangulation fallback, which makes it a tenth of the model.
parts = [p for p in parts if not (base_name(p["path"][-1]) == "skf_bearing_61812-2rz_2_1" and not p["survey"]["cylinders"])]
assign(parts, {inst: a[1] for inst, a in actuator_axes.items()}, cad_axes["forearm"][0])
meshes = {p["name"]: part_mesh(p) for p in parts}
parts = [p for p in parts if meshes[p["name"]] is not None]
floor = min(m.bounds[0, 1] for m in meshes.values())
SHIFT[1] = -floor
for m in meshes.values():
    m.apply_translation([0, -floor, 0])


def unit(v):
    return v / np.linalg.norm(v)


# ---- joints, GLB frame -----------------------------------------------------------------------
axes = {}
for body, (point, d, _) in cad_axes.items():
    o, a = glb_point(point), ROT @ d
    axes[body] = [o, a]
yaw, shoulder, elbow, roll, pitch = (axes[b] for b in ("turret", "upperArm", "forearm", "wrist", "tool"))
yaw[0] = np.array([0.0, 0.0, 0.0])
yaw[1] = np.array([0.0, 1.0, 0.0])  # the bearings fit it exactly vertical
for o_a in (shoulder, elbow):  # positive turns the arm up from +X towards +Y
    o_a[1] = o_a[1] * np.sign(o_a[1][2])
# The wrist axes cross: the wrist centre is where the pitch axis meets the roll axis.
roll[1] = unit(roll[1]) * np.sign(roll[1] @ (roll[0] - elbow[0]))
t = np.linalg.lstsq(np.stack([roll[1], -pitch[1]], 1), pitch[0] - roll[0], rcond=None)[0]
on_roll, on_pitch = roll[0] + t[0] * roll[1], pitch[0] + t[1] * pitch[1]
wrist_centre = (on_roll + on_pitch) / 2
print(f"wrist axes cross within {np.linalg.norm(on_roll - on_pitch):.3f} mm at {np.round(wrist_centre, 2)}")
roll[0] = pitch[0] = wrist_centre
pitch[1] = pitch[1] * np.sign(pitch[1][1])

# Project the shoulder and elbow points onto the arm's plane (through the yaw axis), so the
# chain's origins line up for the write-up; the shoulder axis passes within a fraction of a mm.
for o_a in (shoulder, elbow):
    o_a[0] = o_a[0] - o_a[0][2] * o_a[1] / o_a[1][2]

children = {b: [c for c, (parent, _) in BODIES.items() if parent == b] for b in BODIES}


def subtree(body):
    return [body] + [d for c in children[body] for d in subtree(c)]


# Tool point: the far end of the tool, from the wrist centre.
tool_parts = [p for p in parts if p["body"] == "tool"]
tool_vertices = np.vstack([meshes[p["name"]].vertices for p in tool_parts])
tool_point = tool_vertices[np.argmax(np.linalg.norm(tool_vertices - wrist_centre, axis=1))]

# ---- limits ----------------------------------------------------------------------------------
gearbox_outputs = {p["name"] for p in parts if p["path"][1] in ACTUATORS and p["body"] != ACTUATORS[p["path"][1]][1]}
points = {p["name"]: limits.samples(meshes[p["name"]]) for p in parts}


def labelled(selection):
    return (np.vstack([points[p["name"]] for p in selection]),
            np.concatenate([[p["name"]] * len(points[p["name"]]) for p in selection]))


# Gears, sprockets and bearings turn as their joint does, which the rigid bodies don't model, so
# they and the actuators' turning insides are left out.
skip = gearbox_outputs | {p["name"] for p in parts if p["group"] == "drive"}
# The base and the wrist roll turn all the way round; the others stop at 150° either way, short of
# winding the chain and cables round.
CAPS = {"turret": np.pi, "wrist": np.pi}
travel = {}
for body in ("turret", "upperArm", "forearm", "wrist", "tool"):
    inside = set(subtree(body))
    moving_parts = [p for p in parts if p["body"] in inside and p["name"] not in skip]
    moving = labelled(moving_parts)
    link = np.concatenate([[p["body"] == body] * len(points[p["name"]]) for p in moving_parts])
    static = labelled([p for p in parts if p["body"] not in inside and p["name"] not in skip])
    cap = CAPS.get(body, np.radians(150))
    travel[body], stops = limits.sweep(moving, static, link, *axes[body], cap)
    print(f"{body:9s} travel {np.degrees(travel[body]).round(0)} deg; stops: {stops}")

# ---- explode ---------------------------------------------------------------------------------
# Each body's parts spread along its joint axis, away from the joint, and each body moves with the
# point of its parent where it is attached plus a gap along the link. Each actuator spreads along
# its own axis away from its output end, so the motor and the ODrive come off the back.
SPREAD, ACTUATOR_SPREAD, GAP = 0.5, 0.9, 40.0
spread_axis = {"base": (np.zeros(3), np.array([0.0, 1.0, 0.0]))} | {b: tuple(axes[b]) for b in axes}


def spread(body, point):
    o, a = spread_axis[body]
    return SPREAD * ((point - o) @ a) * a


body_offset = {"base": np.zeros(3)}
for body in list(BODIES)[1:]:
    parent = BODIES[body][0]
    o = spread_axis[body][0]
    link = o - spread_axis[parent][0]
    link = link - (link @ spread_axis[body][1]) * spread_axis[body][1]
    direction = unit(link) if np.linalg.norm(link) > 1 else np.array([0.0, 1.0, 0.0])
    body_offset[body] = body_offset[parent] + spread(parent, o) + GAP * direction

actuator_frame = {}
for inst in ACTUATORS:
    mine = [p for p in parts if p["path"][1] == inst]
    a = unit(ROT @ actuator_axes[inst][1])
    output = meshes[next(p["name"] for p in mine if base_name(p["path"][-1]) == "End Connector")].centroid
    motor = meshes[next(p["name"] for p in mine if base_name(p["path"][-1]) == "Motor Housing")].centroid
    a = a * np.sign((motor - output) @ a)
    actuator_frame[inst] = (output, a, ACTUATORS[inst][1])


def explode(p):
    c = meshes[p["name"]].bounds.mean(0)
    if p["path"][1] in actuator_frame:
        output, a, housing = actuator_frame[p["path"][1]]
        return body_offset[housing] + spread(housing, output) + ACTUATOR_SPREAD * ((c - output) @ a) * a
    return body_offset[p["body"]] + spread(p["body"], c)


# ---- facts -----------------------------------------------------------------------------------
stage_count = {inst: len(find("Sun Gear", inst)) for inst in ACTUATORS}
gearbox = {inst: joints.PLANETARY_STAGE ** n for inst, n in stage_count.items()}
gears = motion.measure(find)
teeth = {key: g["teeth"] for key, g in gears.items()}
print("teeth", teeth, "stages", stage_count)
drives = {
    "turret": (f"Base actuator, {stage_count['Robotic Actuator V2 <1>']}-stage planetary, "
               f"{teeth['base pinion']}:{teeth['base ring']} spur", gearbox["Robotic Actuator V2 <1>"] * teeth["base ring"] / teeth["base pinion"]),
    "upperArm": (f"Shoulder actuator, {stage_count['Robotic Actuator V2 <2>']}-stage planetary, direct", gearbox["Robotic Actuator V2 <2>"]),
    "forearm": (f"Elbow actuator, {stage_count['Robotic Actuator V2 <3>']}-stage planetary, "
                f"{teeth['motor sprocket']}:{teeth['elbow sprocket']} chain", gearbox["Robotic Actuator V2 <3>"] * teeth["elbow sprocket"] / teeth["motor sprocket"]),
    "wrist": (f"NEMA 17 stepper, {teeth['roll pinion']}:{teeth['roll gear']} spur", teeth["roll gear"] / teeth["roll pinion"]),
    "tool": (f"NEMA 17 stepper, {teeth['stepper pulley']}:{teeth['pitch pulley']} belt", teeth["pitch pulley"] / teeth["stepper pulley"]),
}


def perpendicular_distance(a, b, axis):
    d = b - a
    return float(np.linalg.norm(d - (d @ axis) * axis))


upper = perpendicular_distance(shoulder[0], elbow[0], shoulder[1])
fore = perpendicular_distance(elbow[0], wrist_centre, elbow[1])
hand = float(np.linalg.norm(tool_point - wrist_centre))
base_radius = np.hypot(meshes["Base"].vertices[:, 0], meshes["Base"].vertices[:, 2]).max()
facts = {
    "Degrees of freedom": len(BODIES) - 1,
    "Reach": f"{round(upper + fore + hand)} mm",  # shoulder axis to tool point, straightened out
    "Actuators": "3 planetary BLDC, 2 NEMA 17",
    "Motor controllers": "3 ODrive S1",
    "Shoulder height": f"{round(shoulder[0][1])} mm",
    "Base footprint": f"Ø{round(2 * base_radius)} mm",
    "Parts": len(parts),
    "Upper arm (shoulder to elbow)": f"{upper:.1f} mm",
    "Forearm (elbow to wrist centre)": f"{fore:.1f} mm",
    "Wrist centre to tool point": f"{hand:.1f} mm",
} | {f"{BODIES[b][1]} reduction": f"{ratio:.1f}:1 ({how})" for b, (how, ratio) in drives.items()}

# ---- write -----------------------------------------------------------------------------------
manifest = {
    "units": "mm",
    "groups": [{"id": g, "label": label} for g, label in GROUPS],
    "bodies": [{"id": b, "parent": parent, "joint": None if label is None else {
        "type": "revolute", "origin": np.round(axes[b][0], 3).tolist(), "axis": np.round(unit(axes[b][1]), 6).tolist(),
        "min": round(float(travel[b][0]), 3), "max": round(float(travel[b][1]), 3), "label": label}}
        for b, (parent, label) in BODIES.items()],
    "parts": {p["name"]: {"body": p["body"], "group": p["group"], "explode": np.round(explode(p), 1).tolist()}
              for p in parts},
    "facts": facts,
    "endEffector": {"body": "tool", "point": np.round(tool_point, 2).tolist()},
}
# ---- turning parts, chain and belt -----------------------------------------------------------
turns, loops = motion.motion(parts, gears, axes, actuator_axes, glb_point, lambda d: ROT @ d)
for name, ts in turns.items():
    if ts:
        manifest["parts"][name]["turns"] = ts
part_of = {"chain": ["Motor Side Sprocket", "Sprocket"], "belt": ["Wrist / Part 12", "Wrist / Part 10"]}
for lp in loops:  # explode midway between the two parts it runs round
    lp["explode"] = np.round(np.mean([manifest["parts"][n]["explode"] for n in part_of[lp["kind"]]], 0), 1).tolist()
manifest["loops"] = loops
json.dump(motion.contacts(parts, gears, loops, glb_point, lambda d: ROT @ d), open(work / "contacts.json", "w"), indent=1)
scene = trimesh.Scene()
for p in parts:
    scene.add_geometry(meshes[p["name"]], node_name=p["name"], geom_name=p["name"])
glb_out.parent.mkdir(parents=True, exist_ok=True)
scene.export(glb_out)
json.dump(manifest, open(manifest_out, "w"), indent=1, ensure_ascii=False)
print(f"{len(parts)} parts -> {glb_out} ({glb_out.stat().st_size / 1e6:.1f} MB), {manifest_out}")
