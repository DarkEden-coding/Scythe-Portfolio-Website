"""Check machine.json's turning parts and loops against the CAD's geometry (contacts.json, written
by build.py). It places every part as the viewer does (its body's pose, then its turns) and, for a
small step of each joint, at home and at a random pose, checks that:

- at every gear mesh, the pitch point moves the same on both gears (they roll, not slip);
- where the chain and the belt wrap their sprockets and pulleys, they move with them;
- the parts bolted together turn together;
- the drives have the measured ratios.

usage: check_motion.py <machine.json> <contacts.json>
"""
import sys, json
import numpy as np

manifest, contacts = (json.load(open(a)) for a in sys.argv[1:3])
bodies = {b["id"]: b for b in manifest["bodies"]}
parts = manifest["parts"]
JOINTS = [b for b, d in bodies.items() if d["joint"]]
TOLERANCE = 0.01  # largest velocity mismatch, as a fraction of the speed


def rotation(origin, axis, angle):
    """4x4 rotation by angle about the line through origin along axis (right-handed)."""
    a = np.array(axis) / np.linalg.norm(axis)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    R = np.eye(3) + np.sin(angle) * K + (1 - np.cos(angle)) * K @ K
    T = np.eye(4)
    T[:3, :3], T[:3, 3] = R, np.array(origin) - R @ origin
    return T


def body_pose(body, q):
    b = bodies[body]
    parent = np.eye(4) if b["parent"] is None else body_pose(b["parent"], q)
    return parent if b["joint"] is None else parent @ rotation(b["joint"]["origin"], b["joint"]["axis"], q[body])


def part_pose(name, q):
    T = body_pose(parts[name]["body"], q)
    for t in parts[name].get("turns", []):
        T = T @ rotation(t["origin"], t["axis"], sum(rate * q[j] for j, rate in t["by"].items()))
    return T


def apply(T, x):
    return T[:3, :3] @ x + T[:3, 3]


def velocity(pose, q, joint, x, h=1e-5):
    """Velocity, per unit of the joint, of the material point at x (at pose q) of a part or body."""
    local = apply(np.linalg.inv(pose(q)), x)
    ahead, behind = (pose(q | {joint: q[joint] + s}) for s in (h, -h))
    return (apply(ahead, local) - apply(behind, local)) / (2 * h)


def spin(pose, against, q, joint, h=1e-5):
    """Angular velocity of a part relative to a body, per unit of the joint."""
    rel = lambda s: (np.linalg.inv(body_pose(against, q | {joint: q[joint] + s})) @ pose(q | {joint: q[joint] + s}))[:3, :3]
    W = (rel(h) - rel(-h)) / (2 * h) @ rel(0).T
    return np.array([W[2, 1], W[0, 2], W[1, 0]])


def mismatch(v1, v2, *others):
    """How far apart two velocities are, as a fraction of the fastest of them and `others`."""
    scale = max(np.linalg.norm(v) for v in (v1, v2, *others))
    return 0.0 if scale < 1e-9 else np.linalg.norm(v1 - v2) / scale


def check_meshes(q):
    worst = (0.0, None)
    for m in contacts["meshes"]:
        a, b = m["parts"]
        Ta, Tb = part_pose(a, q), part_pose(b, q)
        ca, cb = apply(Ta, np.array(m["centres"][0])), apply(Tb, np.array(m["centres"][1]))
        axis = Ta[:3, :3] @ m["axis"]
        off = cb - ca
        off -= (off @ axis) * axis  # B's axis, in A's plane
        na, nb = m["teeth"]
        # The pitch point: between the centres for an external mesh; beyond A, away from the ring's
        # centre, for a gear inside a ring.
        p = ca - off * na / (nb - na) if m["internal"] else ca + off * na / (na + nb)
        for j in JOINTS:
            va = velocity(lambda q: part_pose(a, q), q, j, p)
            vb = velocity(lambda q: part_pose(b, q), q, j, p)
            # A planet's point on its ring stands still: compare with how fast its centre moves.
            e = mismatch(va, vb, velocity(lambda q: part_pose(a, q), q, j, ca))
            if e > worst[0]:
                worst = (e, f"{a} / {b}, {j}: {np.round(va, 3)} vs {np.round(vb, 3)}")
    return worst


def check_loops(q):
    worst = (0.0, None)
    for loop, names in zip(manifest["loops"], contacts["loops"]):
        first = loop["path"][0]["body"]
        for stop, name in zip(loop["path"], names):
            others = [np.array(s["centre"]) for s in loop["path"] if s is not stop]
            frame = lambda q: body_pose(stop["body"], q)
            normal = body_pose(first, q)[:3, :3] @ loop["normal"]
            c = apply(frame(q), np.array(stop["centre"]))
            away = c - apply(frame(q), others[0])
            away -= (away @ normal) * normal
            p = c + stop["radius"] * away / np.linalg.norm(away)  # on the far side of the wrap
            travel = stop["wrap"] * np.cross(normal, p - c) / stop["radius"]
            for j in JOINTS:
                v_loop = velocity(frame, q, j, p) + loop["by"].get(j, 0.0) * travel
                v_part = velocity(lambda q: part_pose(name, q), q, j, p)
                e = mismatch(v_loop, v_part)
                if e > worst[0]:
                    worst = (e, f"{loop['kind']} at {name}, {j}: {np.round(v_loop, 3)} vs {np.round(v_part, 3)}")
    return worst


def check_bolted(q):
    worst = (0.0, None)
    for a, b in contacts["bolted"]:
        for j in JOINTS:
            wa = spin(lambda q: part_pose(a, q), "base", q, j)
            wb = spin(lambda q: part_pose(b, q), "base", q, j)
            e = mismatch(wa, wb)
            if e > worst[0]:
                worst = (e, f"{a} / {b}, {j}")
    return worst


def check_ratios(q):
    """The ratios, measured at the joint that drives each (or the first that moves the parts)."""
    ok = True
    for r in contacts["ratios"]:
        pose = lambda q: part_pose(r["part"], q)
        if r["per"] in bodies:
            joint = r["per"]
            per = 1.0
            w = spin(pose, r["against"], q, joint)
        else:
            joint = next(j for j in JOINTS if np.linalg.norm(spin(lambda q: part_pose(r["per"], q), r["against"], q, j)) > 1e-6)
            per = np.linalg.norm(spin(lambda q: part_pose(r["per"], q), r["against"], q, joint))
            w = spin(pose, r["against"], q, joint)
        got = np.linalg.norm(w) / per
        good = abs(got / r["expected"] - 1) < 1e-3
        ok &= good
        print(f"  {r['part']} against {r['against']} per {r['per']}: {got:.3f} (expected {r['expected']:.3f}){'' if good else '  <-- WRONG'}")
    return ok


rng = np.random.default_rng(1)
poses = {"home": {j: 0.0 for j in JOINTS},
         "random pose": {j: float(rng.uniform(bodies[j]["joint"]["min"], bodies[j]["joint"]["max"])) for j in JOINTS}}
ok = True
for label, q in poses.items():
    print(f"{label}: {', '.join(f'{j} {np.degrees(v):.0f} deg' for j, v in q.items())}")
    for what, check, count in [("gear meshes", check_meshes, len(contacts["meshes"])),
                               ("chain and belt", check_loops, sum(len(lp["path"]) for lp in manifest["loops"])),
                               ("bolted parts", check_bolted, len(contacts["bolted"]))]:
        e, where = check(q)
        ok &= e < TOLERANCE
        print(f"  {what} ({count}): worst mismatch {100 * e:.3f}%{'' if e < TOLERANCE else '  <-- WRONG'}" + (f" at {where}" if where else ""))
    ok &= check_ratios(q)
print("all good" if ok else "FAILED")
sys.exit(0 if ok else 1)
