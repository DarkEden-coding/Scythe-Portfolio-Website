"""What each placed part of the arm CAD is: its viewer node name, the rigid body that carries it
and its subsystem group.

The bodies follow the bolt pattern: parts that share a bolt axis are fastened together, and the
joints are where the bearings are (see arm/README.md). Coordinates here are the CAD's (Onshape:
millimetres, Z up).
"""
import re
import numpy as np

# body: (parent, label of the joint that moves it)
BODIES = {
    "base": (None, None),
    "turret": ("base", "Base yaw"),
    "upperArm": ("turret", "Shoulder"),
    "forearm": ("upperArm", "Elbow"),
    "wrist": ("forearm", "Wrist roll"),
    "tool": ("wrist", "Wrist pitch"),
}
GROUPS = [("structure", "Base and links"), ("actuators", "Actuators"), ("electronics", "Electronics"),
          ("drive", "Gears, chain and bearings"), ("wrist", "Wrist")]

# The three copies of the actuator: their name in the viewer, the body their housing is fixed to and
# the body that carries their output. The shoulder actuator is on its joint's axis, so its output is
# bolted to the next link. The base actuator rides on the turret and walks its spur gear round the
# base's fixed ring of teeth, and the elbow actuator's output sprocket drives the elbow by chain, so
# their outputs stay on the housing's body and turn about the actuator's axis (see motion.py).
ACTUATORS = {
    "Robotic Actuator V2 <1>": ("Base actuator", "turret", "turret"),
    "Robotic Actuator V2 <2>": ("Shoulder actuator", "turret", "upperArm"),
    "Robotic Actuator V2 <3>": ("Elbow actuator", "upperArm", "upperArm"),
}
WRIST = "Wrist Assembly <1>"

TOP = {  # top-level parts: body, group
    "Base": ("base", "structure"),
    "Bearing": ("base", "drive"), "skf_bearing_61812-2rz_2_1": ("base", "drive"),
    "Top Shaft Part": ("turret", "structure"), "Bottom Shaft Part": ("turret", "structure"),
    "Base Motor Holder": ("turret", "structure"), "Part 11": ("turret", "structure"),
    "Part 13": ("turret", "structure"), "Part 17": ("turret", "structure"), "Part 24": ("turret", "structure"),
    "Part 25": ("turret", "structure"),  # under the bottom shaft part, which would hit it within 3°
    "Base Spur Gear": ("turret", "drive"), "Part 12": ("turret", "drive"),  # the shoulder's 61809 bearings
    "Part 14": ("upperArm", "structure"), "Part 15": ("upperArm", "structure"), "Part 16": ("upperArm", "structure"),
    "Part 3": ("upperArm", "structure"), "Main Elbow Body": ("upperArm", "structure"),
    "Secondary Elbow Body": ("upperArm", "structure"), "bearing": ("upperArm", "drive"),
    "Motor Side Sprocket": ("upperArm", "drive"),
    "Pin": ("forearm", "drive"), "Sprocket": ("forearm", "drive"),
    # "Part 4" is both link extrusions; see part_4_body.
}
WRIST_PARTS = {
    "Part 1": ("forearm", "drive"),     # the 80-tooth roll gear, bolted to the forearm
    "Part 3": ("forearm", "wrist"),     # the roll bearing housing on the end of the forearm
    "Part 2": ("forearm", "drive"), "Part 4": ("forearm", "drive"),  # roll bearings
    "Part 14": ("wrist", "wrist"), "Part 15": ("wrist", "wrist"),
    "Step - Nema 17 - 17HS4401S - Usongshine": ("wrist", "wrist"),
    "Spur gear (20 teeth)": ("wrist", "drive"), "Part 12": ("wrist", "drive"),  # roll pinion, pitch belt pulley
    "Part 8": ("wrist", "drive"), "Part 9": ("wrist", "drive"),  # pitch bearings
    "Part 10": ("tool", "drive"), "Part 11": ("tool", "wrist"), "Part 16": ("tool", "wrist"),
}
ELECTRONICS = re.compile(r"^(ODrive_S1|Odrive Cover|Document)\b")
GEARBOX = re.compile(r"^(Sun Gear|Planet Gear|Carrier Top|Carrier Bottom|End Connector|1)( \(\d+\))?$")


def base_name(name):
    return re.sub(r" \(\d+\)$", "", name)


def centre(part):
    return (part["bbox"][:3] + part["bbox"][3:]) / 2


# What turns with what inside an actuator: the rotor (with the magnet holder, the motor adapter and
# the first stage's sun), the first stage's carrier pair (with the second stage's sun, which it
# carries) and the output (the second stage's carrier pair and the end connector). Each stage's
# planets ride on its carrier. The housing, stator, ring segments, end cap and electronics are fixed.
ROTOR, STAGE1, OUTPUT, PLANET1, PLANET2 = "rotor", "stage1", "output", "planet1", "planet2"


def actuator_members(parts, axis_dir):
    """What each turning part of one actuator moves with, by id(part). The small parts (the gears'
    MR105 bearings) go with the gear they sit in."""
    along = lambda p: centre(p) @ axis_dir
    named = lambda *names: [p for p in parts if base_name(p["path"][-1]) in names]
    connector = named("End Connector")[0]
    from_output = lambda p: abs(along(p) - along(connector))
    carriers = sorted(named("Carrier Top", "Carrier Bottom"), key=from_output)
    suns = sorted(named("Sun Gear"), key=from_output)
    assert len(carriers) == 4 and len(suns) == 2, "expected two planetary stages"
    lo, hi = sorted(along(p) for p in carriers[:2])
    members = {id(connector): OUTPUT, id(suns[0]): STAGE1, id(suns[1]): ROTOR}
    members |= {id(p): OUTPUT for p in carriers[:2]} | {id(p): STAGE1 for p in carriers[2:]}
    members |= {id(p): ROTOR for p in named("Rotar", "Magnet Holder", "Motor Adapter")}
    planets = named("Planet Gear")
    members |= {id(p): PLANET2 if lo <= along(p) <= hi else PLANET1 for p in planets}
    gears = planets + suns
    for p in named("1"):
        members[id(p)] = members[id(min(gears, key=lambda g: np.linalg.norm(centre(g) - centre(p))))]
    return members


def assign(parts, actuator_axes, elbow_point):
    """Give every part a node name, body and group (in place). Parts are dicts with path and bbox
    (CAD frame); actuator_axes maps an actuator instance to its axis direction."""
    for inst, (label, housing, driven) in ACTUATORS.items():
        mine = [p for p in parts if p["path"][1] == inst]
        members = actuator_members(mine, actuator_axes[inst])
        for p in mine:
            p["name"] = f"{label} / {p['path'][-1]}"
            p["member"] = members.get(id(p))
            p["body"] = driven if p["member"] in (OUTPUT, PLANET2) else housing
            p["group"] = "electronics" if ELECTRONICS.match(p["path"][-1]) else "actuators"
    for p in parts:
        if len(p["path"]) == 3 and p["path"][1] == WRIST:
            p["name"] = f"Wrist / {p['path'][-1]}"
            p["body"], p["group"] = WRIST_PARTS[base_name(p["path"][-1])]
        elif len(p["path"]) == 2:
            name = base_name(p["path"][-1])
            p["name"] = p["path"][-1]
            if name == "Part 4":  # the two link extrusions: the forearm's centre is out past the elbow
                beyond = np.hypot(*centre(p)[:2]) > np.hypot(*elbow_point[:2])
                p["body"], p["group"] = ("forearm" if beyond else "upperArm"), "structure"
            else:
                p["body"], p["group"] = TOP[name]
    unique_names(parts)


def unique_names(parts):
    """Number repeated names " (1)", " (2)"... in assembly order, as Onshape does."""
    seen = {}
    for p in parts:
        n = seen.get(p["name"], 0)
        seen[p["name"]] = n + 1
        if n:
            p["name"] = f"{p['name']} ({n})"
    assert len({p["name"] for p in parts}) == len(parts)
