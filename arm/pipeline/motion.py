"""How the arm's gears, sprockets, pulleys and motor rotors turn as the joints move, and its chain
and belt: machine.json's part `turns` and its `loops` (see src/machine/manifest.ts), in the GLB
frame.

A rate is radians of turn per radian of a joint. Each drive's rate is worked out about an axis
pointing the same way as its joint's, so a positive rate turns the same way as the joint.
"""
import numpy as np
import joints
from parts import ACTUATORS, OUTPUT, PLANET1, PLANET2, ROTOR, STAGE1, WRIST

CHAIN_PITCH, CHAIN_WIDTH = 6.35, 3.18  # #25 roller chain: pitch and inner width, mm
# GT2. The belt isn't in the CAD; the pulleys' teeth are 10 and 11.8 mm wide, so a 9 mm belt.
BELT_PITCH, BELT_WIDTH = 2.0, 9.0

# The toothed parts: (part, the instance it is in or None, tooth-tip or roller-seat radius, mm).
TOOTHED = {
    "base ring": ("Base", None, 82.0),
    "base pinion": ("Base Spur Gear", None, 42.0),
    "motor sprocket": ("Motor Side Sprocket", None, 1.69),
    "elbow sprocket": ("Sprocket", None, 1.69),
    "roll gear": ("Part 1", WRIST, 41.0),
    "roll pinion": ("Spur gear (20 teeth)", WRIST, 11.0),
    "pitch pulley": ("Part 10", WRIST, 10.57),
    "stepper pulley": ("Part 12", WRIST, 5.16),
}

# Turns of each actuator member per turn of the output: the part's own, or for a planet its
# carrier's (its orbit). Each planet also spins on its pin, relative to its carrier, SPIN times
# its carrier's turn: the ring it rolls round is fixed.
G = joints.PLANETARY_STAGE
CARRIES = {ROTOR: G * G, STAGE1: G, PLANET1: G, OUTPUT: 1.0, PLANET2: 1.0}
SPIN = -joints.RING / joints.PLANET


def unit(v):
    return v / np.linalg.norm(v)


def measure(find):
    """Each toothed part's tooth count, and the middle of its teeth and its axis (CAD frame)."""
    gears = {}
    for key, (name, inside, radius) in TOOTHED.items():
        record = find(name, inside)[0]
        centre, axis = joints.tooth_centre(record, radius)
        gears[key] = {"teeth": joints.teeth(record, radius), "centre": centre, "axis": axis}
    return gears


def sprocket_radius(teeth):
    return CHAIN_PITCH / (2 * np.sin(np.pi / teeth))


def pulley_radius(teeth):
    return teeth * BELT_PITCH / (2 * np.pi)


def turn(origin, axis, by):
    return {"origin": np.round(origin, 3).tolist(), "axis": np.round(unit(axis), 6).tolist(),
            "by": {body: round(float(rate), 6) for body, rate in by.items()}}


def motion(parts, gears, joint_axes, actuator_axes, glb_point, glb_dir):
    """Turns by part name, and the loops (without explode offsets). joint_axes: body -> GLB (origin,
    axis); actuator_axes: instance -> CAD (point, axis)."""
    n = {key: g["teeth"] for key, g in gears.items()}
    J = {body: unit(a) for body, (_, a) in joint_axes.items()}

    def gear(key, like):
        """A toothed part's centre and its axis, pointing like `like` (GLB)."""
        a = glb_dir(gears[key]["axis"])
        return glb_point(gears[key]["centre"]), a * np.sign(a @ like)

    # The spur gear walks round the base's fixed ring, which turns backwards relative to the turret:
    # an external mesh, so the spur turns forwards, ring/pinion times the yaw. The chain turns both
    # sprockets the same way, the roll pinion meshes outside the forearm's fixed roll gear, and the
    # belt turns both its pulleys the same way.
    spur = n["base ring"] / n["base pinion"]
    chain = n["elbow sprocket"] / n["motor sprocket"]
    roll = n["roll gear"] / n["roll pinion"]
    pitch = n["pitch pulley"] / n["stepper pulley"]
    # What each actuator's output drives: the joint and the output's turn per radian of it.
    output_drive = dict(zip(ACTUATORS, [("turret", spur), ("upperArm", 1.0), ("forearm", chain)]))

    turns = {}
    for inst, (_, housing, _) in ACTUATORS.items():
        a = unit(glb_dir(actuator_axes[inst][1]))
        # The two stages' axes are 0.25 mm apart in the CAD, each exact on its own (its planets
        # 28.825 mm from its sun, its ring on the sun's axis), so each part turns about the axis of
        # the sun nearest it.
        suns = [glb_point(np.array(p["survey"]["com"])) for p in parts
                if p["path"][1] == inst and p["path"][-1].split(" (")[0] == "Sun Gear"]
        joint, ratio = output_drive[inst]
        output = ratio * (J[joint] @ a)  # turns of the output about a per radian of the joint

        def by(k):
            return {joint: k * output}

        for p in parts:
            member = p.get("member") if p["path"][1] == inst else None
            if member is None:
                continue
            # A part bolted to the next link (the shoulder's output) already turns with it.
            carrier = CARRIES[member] - (p["body"] != housing)
            c = glb_point(np.array(p["survey"]["com"]))
            o = min(suns, key=lambda sun: abs((sun - c) @ a))
            ts = [turn(o, a, by(carrier))] if abs(carrier) > 1e-9 else []
            if member in (PLANET1, PLANET2):
                ts.append(turn(c, a, by(SPIN * CARRIES[member])))
            turns[p["name"]] = ts

    for name, key, joint, rate in [("Base Spur Gear", "base pinion", "turret", spur),
                                   ("Motor Side Sprocket", "motor sprocket", "forearm", chain),
                                   ("Wrist / Spur gear (20 teeth)", "roll pinion", "wrist", roll),
                                   ("Wrist / Part 12", "stepper pulley", "tool", pitch)]:
        turns[name] = [turn(*gear(key, J[joint]), {joint: rate})]

    # Both loops go anticlockwise round both their sprockets or pulleys, looking down the driven
    # joint's axis, so they run forwards at the driven member's pitch radius times the joint.
    def loop(kind, body, joint, stops, tooth_pitch, width):
        radii = [sprocket_radius(n[k]) if kind == "chain" else pulley_radius(n[k]) for k in stops]
        return {"kind": kind, "group": "drive", "closed": True,
                "normal": np.round(J[joint], 6).tolist(),
                "path": [{"body": body, "centre": np.round(gear(k, J[joint])[0], 3).tolist(),
                          "radius": round(float(r), 4), "wrap": 1} for k, r in zip(stops, radii)],
                "width": width, "pitch": tooth_pitch, "by": {joint: round(float(radii[-1]), 6)}}

    loops = [loop("chain", "upperArm", "forearm", ["motor sprocket", "elbow sprocket"], CHAIN_PITCH, CHAIN_WIDTH),
             loop("belt", "wrist", "tool", ["stepper pulley", "pitch pulley"], BELT_PITCH, BELT_WIDTH)]
    for lp in loops:  # the loop's plane is through its first stop's centre
        c0, normal = np.array(lp["path"][0]["centre"]), np.array(lp["normal"])
        off = [(np.array(s["centre"]) - c0) @ normal for s in lp["path"]]
        print(f"{lp['kind']}: stops off its plane by {np.round(off, 2)} mm, radii {[s['radius'] for s in lp['path']]}")
    return turns, loops


def contacts(parts, gears, loops, glb_point, glb_dir):
    """Where the turning parts touch, for check_motion.py, from the CAD's geometry alone: each gear
    mesh (part names, tooth counts, centres and axis), each loop stop's part, the parts bolted
    together, and the drives' ratios (part, the body it turns against, joint, expected ratio)."""
    by_name = {p["name"]: p for p in parts}
    com = lambda p: glb_point(np.array(p["survey"]["com"]))
    meshes = []

    def mesh(a, b, teeth, centres, axis, internal=False):
        meshes.append({"parts": [a, b], "teeth": list(teeth), "internal": internal,
                       "centres": [np.round(c, 4).tolist() for c in centres], "axis": np.round(unit(axis), 6).tolist()})

    for inst, (label, housing, _) in ACTUATORS.items():
        mine = [p for p in parts if p["path"][1] == inst]
        named = lambda n: [p for p in mine if p["path"][-1].split(" (")[0] == n]
        a = glb_dir(joints.main_axis(named("Sun Gear")[0]["survey"]))
        sun = {p["member"]: p for p in named("Sun Gear")}
        rings = named("Ring Segment")
        for planet in named("Planet Gear"):
            s = sun[ROTOR if planet["member"] == PLANET1 else STAGE1]
            ring = min(rings, key=lambda r: abs((com(r) - com(planet)) @ a))
            mesh(s["name"], planet["name"], (joints.SUN, joints.PLANET), (com(s), com(planet)), a)
            mesh(planet["name"], ring["name"], (joints.PLANET, joints.RING), (com(planet), com(ring)), a, True)
    g = lambda key: (glb_point(gears[key]["centre"]), glb_dir(gears[key]["axis"]))
    n = {key: gear["teeth"] for key, gear in gears.items()}
    for a, b, ka, kb in [("Base Spur Gear", "Base", "base pinion", "base ring"),
                         ("Wrist / Spur gear (20 teeth)", "Wrist / Part 1", "roll pinion", "roll gear")]:
        mesh(a, b, (n[ka], n[kb]), (g(ka)[0], g(kb)[0]), g(ka)[1])
    assert all(m["parts"][0] in by_name and m["parts"][1] in by_name for m in meshes)
    on_loops = [["Motor Side Sprocket", "Sprocket"], ["Wrist / Part 12", "Wrist / Part 10"]]
    assert [lp["kind"] for lp in loops] == ["chain", "belt"]
    bolted = [["Base actuator / End Connector", "Base Spur Gear"],
              ["Elbow actuator / End Connector", "Motor Side Sprocket"]]
    # Turns of a part, relative to a body, per turn of a joint or of another part.
    ratio = lambda part, against, per, expected: {"part": part, "against": against, "per": per, "expected": expected}
    gearbox = G * G
    ratios = [ratio(f"{label} / Magnet Holder", housing, f"{label} / End Connector", gearbox)
              for label, housing, _ in ACTUATORS.values()]
    ratios += [ratio("Base actuator / Magnet Holder", "turret", "turret", gearbox * n["base ring"] / n["base pinion"]),
               ratio("Shoulder actuator / Magnet Holder", "turret", "upperArm", gearbox),
               ratio("Elbow actuator / Magnet Holder", "upperArm", "forearm", gearbox * n["elbow sprocket"] / n["motor sprocket"]),
               ratio("Wrist / Spur gear (20 teeth)", "wrist", "wrist", n["roll gear"] / n["roll pinion"]),
               ratio("Wrist / Part 12", "wrist", "tool", n["pitch pulley"] / n["stepper pulley"])]
    return {"meshes": meshes, "loops": on_loops, "bolted": bolted, "ratios": ratios}
