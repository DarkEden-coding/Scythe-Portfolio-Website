"""List the small cylindrical holes (M3 clearance, insert and counterbore sizes) in every placed
STEP part, in viewer coordinates. Holes that share an axis across parts are where screws go.

usage: holes.py <step dir> <out.json>
"""
import sys, json, pathlib
import numpy as np
from OCP.STEPControl import STEPControl_Reader
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE
from OCP.TopoDS import TopoDS
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.BRepGProp import BRepGProp_Face
from OCP.gp import gp_Pnt, gp_Vec
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from common import AXIS, DUPLICATES, BEARING_PLACEHOLDER, unplaced

MAX_RADIUS = 3.6


def read_step(path):
    reader = STEPControl_Reader()
    reader.ReadFile(str(path))
    reader.TransferRoots()
    return reader.OneShape()


def holes(shape):
    found = []
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        explorer.Next()
        surface = BRepAdaptor_Surface(face)
        if surface.GetType() != GeomAbs_Cylinder:
            continue
        cylinder = surface.Cylinder()
        r = cylinder.Radius()
        if r > MAX_RADIUS:
            continue
        ax = cylinder.Axis()
        origin = np.array([ax.Location().X(), ax.Location().Y(), ax.Location().Z()])
        direction = np.array([ax.Direction().X(), ax.Direction().Y(), ax.Direction().Z()])
        # Concave (a hole) when the outward normal points at the axis.
        u = (surface.FirstUParameter() + surface.LastUParameter()) / 2
        v = (surface.FirstVParameter() + surface.LastVParameter()) / 2
        p, n = gp_Pnt(), gp_Vec()
        BRepGProp_Face(face).Normal(u, v, p, n)
        point = np.array([p.X(), p.Y(), p.Z()])
        radial = point - origin - direction * np.dot(point - origin, direction)
        if np.dot([n.X(), n.Y(), n.Z()], radial) >= 0:
            continue
        # Extent along the axis, and how much of the circle the face covers.
        box = Bnd_Box()
        BRepBndLib.Add_s(face, box)
        lo, hi = np.array(box.CornerMin().Coord()), np.array(box.CornerMax().Coord())
        corners = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
        t = (corners - origin) @ direction
        sweep = surface.LastUParameter() - surface.FirstUParameter()
        found.append({"r": round(r, 3), "origin": (origin - AXIS).round(4).tolist(), "dir": direction.round(5).tolist(),
                      "t": [round(t.min(), 3), round(t.max(), 3)], "sweep": round(sweep, 3)})
    return found


src = pathlib.Path(sys.argv[1])
result = {}
for path in sorted(src.glob("*.step")):
    name = path.stem.removeprefix("Robotic Actuator - ")
    if unplaced(name) or name in DUPLICATES or name == BEARING_PLACEHOLDER:
        continue
    h = holes(read_step(path))
    if h:
        result[name] = h
json.dump(result, open(sys.argv[2], "w"), indent=1)
print({k: len(v) for k, v in result.items()})
