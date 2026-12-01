"""Write a print-oriented STL for every printed part, plus the transforms to get back.

Each part is printed with the actuator axis vertical, on whichever end has the larger flat
area touching the bed.

usage: prepare.py <mesh dir> <out dir>
"""
import sys, json, pathlib
import numpy as np, trimesh
from common import AXIS, PRINTED, slug

R_UP = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)    # assembly +Y -> print +Z
R_DOWN = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)  # assembly -Y -> print +Z


def bed_contact_area(mesh, R):
    v = mesh.vertices @ R.T
    tri = v[mesh.faces]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    on_bed = np.all(tri[:, :, 2] < v[:, 2].min() + 0.05, axis=1) & (n[:, 2] < 0)
    return np.linalg.norm(n[on_bed], axis=1).sum() / 2


mesh_dir, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
manifest = {}
for name in PRINTED:
    d = np.load(mesh_dir / f"{name}.npz")
    mesh = trimesh.Trimesh(d["v"] - AXIS, d["f"])
    R = max((R_UP, R_DOWN), key=lambda r: bed_contact_area(mesh, r))
    printed = trimesh.Trimesh(mesh.vertices @ R.T, mesh.faces)
    zmin = printed.vertices[:, 2].min()
    printed.vertices[:, 2] -= zmin
    printed.export(out / f"{slug(name)}.stl")
    manifest[name] = dict(slug=slug(name), R=R.tolist(), zmin=float(zmin), colour=d["colour"].tolist(),
                          print_bbox=[b.tolist() for b in printed.bounds])
    print(f"{name:16s} {'output side up' if R is R_UP else 'motor side up':15s} height {printed.bounds[1][2]:.1f} mm")
json.dump(manifest, open(out / "manifest.json", "w"), indent=1)
