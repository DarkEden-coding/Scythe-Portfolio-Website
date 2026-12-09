"""Pack the meshed printer parts into one GLB (a node per part, electronics merged per board) and
write machine.json: the moving bodies with their measured travel, the subsystem groups, explode
offsets and measured facts.

GLB frame: millimetres, Y up (the CAD is Z up), the bottom of the frame at y = 0 and the
frame centred on x and z. The front of the printer faces +z.

usage: build.py <work dir> <out .glb> <out machine.json>
"""
import sys, json, pathlib
import numpy as np, trimesh
sys.path.insert(0, str(pathlib.Path(__file__).parent))  # run with -I, which leaves it off
from parts import Part, build_nodes, unique_names
import kinematics
import drives

work, glb_out, manifest_out = (pathlib.Path(a) for a in sys.argv[1:4])
parts = [Part(p["path"], p["shape"], np.array(p["matrix"]), np.array(p["bbox"]))
         for p in json.load(open(work / "parts.json"))]
nodes, n_dropped = build_nodes(parts)
unique_names(nodes)

# CAD (x, y, z) -> GLB (x, z, -y), then shift so the frame sits on the floor, centred.
R = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)
frame_box = np.array([n.bbox for n in nodes if n.name.startswith("8020")])
lo, hi = R @ frame_box[:, :3].min(0), R @ frame_box[:, 3:].max(0)
lo, hi = np.minimum(lo, hi), np.maximum(lo, hi)
SHIFT = -np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])


def load(shape, cache={}):
    if shape not in cache:
        cache[shape] = np.load(work / "mesh" / f"{shape}.npz") if (work / "mesh" / f"{shape}.npz").exists() else None
    return cache[shape]


def node_mesh(node):
    vs, ns, fs, cs, offset = [], [], [], [], 0
    for p in node.parts:
        d = load(p.shape)
        if d is None:
            continue
        M = R @ p.matrix[:3, :3]
        vs.append(d["v"] @ M.T + (R @ p.matrix[:3, 3] + SHIFT))
        ns.append(d["n"] @ M.T)
        fs.append(d["f"] + offset)
        colour = np.zeros((len(d["v"]), 3), np.float32)
        colour[d["f"].ravel()] = np.repeat(d["c"], 3, axis=0)
        cs.append(colour)
        offset += len(d["v"])
    mesh = trimesh.Trimesh(np.vstack(vs), np.vstack(fs), vertex_normals=np.vstack(ns), process=False)
    rgba = np.hstack([np.vstack(cs), np.ones((offset, 1))])
    mesh.visual = trimesh.visual.ColorVisuals(mesh, vertex_colors=(rgba * 255).round().astype(np.uint8))
    return mesh


meshes = {n.name: node_mesh(n) for n in nodes}
by_body = {}
for n in nodes:
    by_body.setdefault(n.body, []).append(n)


# ---- travel -------------------------------------------------------------------------------
_points = {}


def points(name, mesh):
    if name not in _points:
        _points[name] = kinematics.surface_points(mesh)
    return _points[name]


def items(bodies):
    return [(n.name, meshes[n.name].bounds.ravel(), meshes[n.name]) for b in bodies for n in by_body[b]]


def box(name):
    return meshes[name].bounds.ravel()


def named(base, body):
    """Nodes on a body called base, with or without a "(where)" suffix."""
    return [n.name for n in by_body[body] if n.name == base or n.name.startswith(base + " (")]


def rail_limits(blocks, rails, axis):
    """Tightest limits keeping each block on the rail it rides (the one whose box contains it across)."""
    lo, hi = -np.inf, np.inf
    across = [k for k in range(3) if k != axis]
    for b in blocks:
        rail = next(r for r in rails if kinematics.boxes_overlap(box(b), box(r), across))
        a, z = kinematics.on_rail(box(b), box(rail), axis)
        lo, hi = max(lo, a), min(hi, z)
    return lo, hi


def slide(name, moving, axis, rails=None, still=None):
    still = still or [b for b in by_body if b not in moving]
    (lo, lo_by), (hi, hi_by) = kinematics.travel(items(moving), items(still), axis, points)
    if rails:
        rlo, rhi = rail_limits(*rails, axis)
        if rlo > lo:
            lo, lo_by = rlo, ("carriage", "rail end")
        if rhi < hi:
            hi, hi_by = rhi, ("carriage", "rail end")
    print(f"{name}: {lo:7.1f} ({' hits '.join(lo_by)})  {hi:7.1f} ({' hits '.join(hi_by)})")
    return lo, hi


# X is tested against the gantry only: frame parts in the toolhead's way (the tops of the Z rods)
# are in the way only at some Y positions, which a single slide can't capture.
x_lo, x_hi = slide("X", ["x"], 0, (named("X Carriage", "x"), named("X Rail", "y")), still=["y"])
slide("X at the home Y, against everything", ["x"], 0)
# The stop arm rides just over the X endstop's lever (which it pushes down) rather than into it,
# so the slide misses it: X ends where the arm reaches the lever.
x_hi = min(x_hi, box("X Endstop PCB")[0] - box("Stop Arm")[3])
print(f"X: {x_hi:.1f} when the stop arm reaches the X endstop")
# Y moves the gantry and the toolhead on it along GLB z (CAD +Y, the back, is GLB -z).
z_lo, z_hi = slide("Y", ["y", "x"], 2, (named("Y Carriage", "y"), named("Y Rail", "frame")))
# The bed moves along GLB y; at the top of its travel it meets the nozzle.
b_lo, b_hi = slide("Z", ["z"], 1)

# The joints stop where the nozzle would leave the bed sheet, inside the travel measured above.
nozzle = box(named("Nozzle", "x")[0])
sheet = box(named("Bed Sheet", "z")[0])
tip = (nozzle[:3] + nozzle[3:]) / 2
jx = max(x_lo, sheet[0] - tip[0]), min(x_hi, sheet[3] - tip[0])
jz = max(z_lo, sheet[2] - tip[2]), min(z_hi, sheet[5] - tip[2])
print(f"over the bed: X {jx[0]:.1f} .. {jx[1]:.1f}, GLB z {jz[0]:.1f} .. {jz[1]:.1f}")


def centre(names):
    b = np.array([box(n) for n in names])
    return ((b[:, :3].min(0) + b[:, 3:].max(0)) / 2).round(2).tolist()


# Printer axis conventions: +X right, +Y towards the back (GLB -z), +Z the bed dropping away
# from the nozzle (GLB -y). Home is the CAD pose.
bodies = [
    dict(id="frame", parent=None, joint=None),
    dict(id="y", parent="frame", joint=dict(type="prismatic", origin=centre(named("Gantry 8020 326mm", "y")),
         axis=[0, 0, -1], min=round(-jz[1], 1), max=round(-jz[0], 1), label="Y")),
    dict(id="x", parent="y", joint=dict(type="prismatic", origin=centre(named("X Carriage", "x")),
         axis=[1, 0, 0], min=round(jx[0], 1), max=round(jx[1], 1), label="X")),
    dict(id="z", parent="frame", joint=dict(type="prismatic", origin=centre(named("Z Axis Plate", "z")),
         axis=[0, -1, 0], min=round(-b_hi, 1), max=round(-b_lo, 1), label="Z")),
]

# ---- belts and turning parts ------------------------------------------------------------------
loops, belt_stops = drives.belts(meshes, {n.name: n.body for n in nodes}, [n.name for n in by_body["x"]])
turns, fit_error = drives.belt_turns(loops, belt_stops, bodies)
for i, loop in enumerate(loops):
    names = [next((n for n, (li, k) in belt_stops.items() if (li, k) == (i, j)), "clamp") for j in range(len(loop["path"]))]
    print(f"belt {i + 1}, {loop['width']:.0f} mm wide, plane y = {loop['path'][0]['centre'][1]:.2f}:")
    for name, stop in zip(names, loop["path"]):
        print(f"  {name:34} {stop['body']:5} r {stop['radius']:5.2f} wrap {stop['wrap']:+d}  "
              f"{turns.get(name, {}).get('by', '')}")
print(f"turns fitted to within {fit_error:.3f} mm of belt over the X/Y travel")
loops += drives.spring_bands(meshes)
z_turns, leads = drives.z_drive_turns(meshes, bodies)
turns.update(z_turns)
for screw, signed, starts in leads:
    print(f"{screw}: {abs(signed):.2f} mm lead, {starts}-start, {'right' if signed > 0 else 'left'}-handed")

# ---- explode --------------------------------------------------------------------------------
# Each body lifts clear of the one below it, and its parts spread out from the body's centre
# (scaling centres apart separates touching parts). The bed's thin layers spread vertically.
LIFT = {"frame": 0, "z": 0, "y": 200, "x": 340}
SPREAD = {"frame": (0.35, 0.35, 0.35), "z": (0.3, 3.0, 0.3), "y": (0.25, 0.8, 0.8), "x": (0.9, 0.9, 0.9)}


def explode(node):
    body_centre = np.array(centre([n.name for n in by_body[node.body]]))
    c = meshes[node.name].bounds.mean(0)
    offset = (c - body_centre) * SPREAD[node.body] + [0, LIFT[node.body], 0]
    return offset.round(1).tolist()


# ---- facts ----------------------------------------------------------------------------------
def dims(name):
    b = meshes[name].bounds
    return b[1] - b[0]


def mm(v):
    return f"{v:.0f} mm"


frame_size = hi - lo
lamination = next(p for p in parts if p.name == "Component145").size  # one stator plate of the extruder motor
overall = np.ptp(np.vstack([m.bounds for m in meshes.values()]), axis=0)
build = [jx[1] - jx[0], jz[1] - jz[0], b_hi - b_lo]  # where the nozzle reaches over the bed sheet
y_rails = named("Y Rail", "frame")
x_rail = named("X Rail", "y")
screw = named("Lead Screw", "frame")
rods = named("Linear Rod", "frame")
facts = {
    "buildVolume": f"{build[0]:.0f} × {build[1]:.0f} × {build[2]:.0f} mm",
    "travel": f"{x_hi - x_lo:.0f} × {z_hi - z_lo:.0f} × {b_hi - b_lo:.0f} mm (X × Y × Z)",
    "kinematics": "CoreXY",
    "frameSize": f"{frame_size[0]:.0f} × {frame_size[2]:.0f} × {frame_size[1]:.0f} mm (W × D × H)",
    "rails": f"MGN12H carriages on MGN12 rails: 2 × {mm(dims(y_rails[0])[2])} (Y), 1 × {mm(dims(x_rail[0])[0])} (X)",
    "zDrive": f"{len(screw)} lead screws, Ø{dims(screw[0])[0]:.0f} × {mm(dims(screw[0])[1])}, "
              f"guided by {len(rods)} Ø{dims(rods[0])[0]:.0f} mm rods",
    "extruder": "Orbiter-style direct drive",
    "hotend": "0.4 mm nozzle",
    "probe": "Eddy",
    "motors": f"{len(named('XY Motor', 'frame'))} × NEMA 17 (X/Y), {len(named('Z Motor', 'frame'))} × NEMA 17 pancake "
              f"17HM08-1204S (Z), 1 × {lamination[0]:.0f} mm round pancake (extruder)",
    "motorCount": len(named("XY Motor", "frame")) + len(named("Z Motor", "frame")) + len(named("Extruder Motor", "x")),
    "overallSize": f"{overall[0]:.0f} × {overall[2]:.0f} × {overall[1]:.0f} mm (W × D × H)",
    "frameExtrusion": "20 × 20 mm aluminium extrusion",
    "bedSheet": f"{dims(named('Bed Sheet', 'z')[0])[0]:.0f} × {dims(named('Bed Sheet', 'z')[0])[2]:.0f} mm",
    "heaterPad": f"{dims(named('Heater Pad', 'z')[0])[0]:.0f} × {dims(named('Heater Pad', 'z')[0])[2]:.0f} mm",
}

# ---- write ----------------------------------------------------------------------------------
scene = trimesh.Scene()
for n in nodes:
    scene.add_geometry(meshes[n.name], node_name=n.name, geom_name=n.name)
glb_out.parent.mkdir(parents=True, exist_ok=True)
scene.export(glb_out)

groups = [dict(id="frame", label="Frame"), dict(id="xy", label="X/Y motion"), dict(id="z", label="Z axis"),
          dict(id="bed", label="Bed"), dict(id="toolhead", label="Toolhead"),
          dict(id="electronics", label="Electronics")]
manifest = dict(units="mm", groups=groups, bodies=bodies,
                parts={n.name: dict(body=n.body, group=n.group, explode=explode(n),
                                    **({"turns": [turns[n.name]]} if n.name in turns else {})) for n in nodes},
                facts=facts, loops=loops)
json.dump(manifest, open(manifest_out, "w"), indent=1, ensure_ascii=False)
tris = sum(len(m.faces) for m in meshes.values())
print(f"{len(nodes)} nodes ({n_dropped} tiny or logo parts dropped), {tris} triangles -> {glb_out} "
      f"({glb_out.stat().st_size / 1e6:.1f} MB before compression)")
print(json.dumps(facts, indent=1, ensure_ascii=False))
