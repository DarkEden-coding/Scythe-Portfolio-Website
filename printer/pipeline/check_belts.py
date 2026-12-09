"""Check the belts in machine.json over the whole X/Y travel, computing their paths as the viewer does:
- each belt keeps its length (both ends are clamped to the toolhead, so it can't stretch or slacken);
- no run passes through a pulley or roller it doesn't wrap;
- each turning part's surface keeps pace with the belt where the belt meets it (no slip).

usage: check_belts.py <machine.json>
"""
import sys, json, pathlib
import numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).parent))  # run with -I, which leaves it off
import beltpath
from drives import pose

manifest = json.load(open(sys.argv[1]))
bodies, loops, parts = manifest["bodies"], manifest["loops"], manifest["parts"]
limits = {b["id"]: (b["joint"]["min"], b["joint"]["max"]) for b in bodies if b["id"] in ("x", "y")}
grid = [dict(x=x, y=y) for x in np.linspace(*limits["x"], 25) for y in np.linspace(*limits["y"], 25)]
home = pose(bodies, {})
ok = True

# Turning parts by where they sit: the stop each one is, matched by centre (the front corners
# stack two rollers on one axis, one per belt plane, so match in 3D).
turning = {tuple(np.round(t["origin"], 2)): (name, t) for name, p in parts.items() for t in p.get("turns", [])}


def segment_distance(p, a, b):
    t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
    return np.linalg.norm(p - (a + t * (b - a)))


for i, loop in enumerate(loops, 1):
    lengths = np.array([beltpath.length(loop, pose(bodies, j)) for j in grid])
    span = lengths.max() - lengths.min()
    ok &= span < 0.1
    print(f"belt {i}: length {lengths.mean():.3f} mm, varies by {span:.4f} mm over the X/Y travel "
          f"({lengths.min():.3f} .. {lengths.max():.3f})")

    # Clearance: every run against every other stop of either belt (their circles at pitch radius),
    # leaving out the other belt's rollers stacked on this belt's own (same axis, other plane).
    own = {tuple(np.round(st["centre"], 2)[[0, 2]]) for st in loop["path"]}
    worst = {}
    for j in grid:
        offsets = pose(bodies, j)
        _, _, runs, _ = beltpath.walk(loop, offsets)
        for other in loops:
            key = "same belt" if other is loop else "other belt's plane"
            for e, (c, s) in enumerate(beltpath.circles(other, offsets)):
                for k, (_, a, b) in enumerate(runs):
                    stacked = other is not loop and tuple(np.round(other["path"][e]["centre"], 2)[[0, 2]]) in own
                    if s == 0 or stacked or (other is loop and e in (k, k + 1)):
                        continue
                    worst[key] = min(worst.get(key, np.inf), segment_distance(c, a, b) - abs(s))
    ok &= worst["same belt"] > 0
    print("  closest a run passes a circle it doesn't wrap: " +
          ", ".join(f"{gap:.2f} mm ({key})" for key, gap in worst.items()))

    # No slip: Δθ (from the part's `turns`) = Δφ_in − Δs_in / (wrap·r) for small moves anywhere in the travel.
    for k, stop in enumerate(loop["path"][1:-1], 1):
        name, turn = turning[tuple(np.round(stop["centre"], 2))]
        slip = 0.0
        for j in grid[::7]:
            for axis in ("x", "y"):
                moved = dict(j, **{axis: j[axis] + 0.5})
                belt = beltpath.turn(loop, pose(bodies, j), pose(bodies, moved), k)
                part = turn["by"].get(axis, 0) * 0.5
                slip = max(slip, abs(part - belt) * stop["radius"] / 0.5)
        ok &= slip < 0.01
        print(f"  {name:34} by {turn['by']}  slip {slip:.5f} mm per mm of travel")

print("OK" if ok else "FAILED")
sys.exit(0 if ok else 1)
