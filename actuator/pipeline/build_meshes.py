"""Pack every part of the actuator into one GLB.

Node names are the Onshape part names; the viewer groups them into moving bodies.
Coordinates are millimetres with the actuator axis on +Y through the origin.

usage: build_meshes.py <mesh dir> <out .glb>
"""
import sys, pathlib
import numpy as np, trimesh
from common import AXIS, DUPLICATES, BEARING_PLACEHOLDER, unplaced

mesh_dir, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
skip = set(DUPLICATES) | {BEARING_PLACEHOLDER}
scene = trimesh.Scene()
for path in sorted(mesh_dir.glob("*.npz")):
    name = path.stem
    if name in skip or unplaced(name):
        continue
    d = np.load(path)
    mesh = trimesh.Trimesh(d["v"] - AXIS, d["f"], vertex_normals=d["n"], process=False)
    rgba = (np.append(d["colour"], 1) * 255).astype(np.uint8)
    mesh.visual = trimesh.visual.ColorVisuals(mesh, face_colors=np.tile(rgba, (len(mesh.faces), 1)))
    scene.add_geometry(mesh, node_name=name, geom_name=name)
out.parent.mkdir(parents=True, exist_ok=True)
scene.export(out)
print(f"{len(scene.geometry)} parts -> {out} ({out.stat().st_size / 1e6:.1f} MB)")
