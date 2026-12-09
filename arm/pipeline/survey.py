"""Measure every placed part of the arm's STEP assembly, for working out its kinematics: name
path, bounding box, volume, centre of mass, and cylindrical faces (a point on the axis, its
direction, radius, area, and the face's extent along the axis from that point), all in Onshape
assembly coordinates (mm, Z up).

usage: survey.py <assembly .step> <out survey.json>
"""
import sys, json, pathlib
import numpy as np
from OCP.XCAFDoc import XCAFDoc_ShapeTool
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE
from OCP.TopoDS import TopoDS
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepTools import BRepTools
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "printer/pipeline"))  # -I leaves it off
import xcaf


def measure(shape):
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, True)
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, props)
    com = props.CentreOfMass()
    cylinders = []
    faces = TopExp_Explorer(shape, TopAbs_FACE)
    while faces.More():
        face = TopoDS.Face(faces.Current())
        surface = BRepAdaptor_Surface(face)
        if surface.GetType() == GeomAbs_Cylinder:
            axis = surface.Cylinder().Axis()
            area = GProp_GProps()
            BRepGProp.SurfaceProperties_s(face, area)
            p, d = axis.Location(), axis.Direction()
            _, _, v0, v1 = BRepTools.UVBounds_s(face)  # v runs along the axis from p
            cylinders.append({"point": [p.X(), p.Y(), p.Z()], "dir": [d.X(), d.Y(), d.Z()],
                              "radius": surface.Cylinder().Radius(), "area": area.Mass(), "v": [v0, v1]})
        faces.Next()
    return {"bounds": [list(box.CornerMin().Coord()), list(box.CornerMax().Coord())],
            "volume": props.Mass(), "com": [com.X(), com.Y(), com.Z()], "cylinders": cylinders}


step, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
result = []
for leaf in xcaf.leaves(xcaf.read(step)):
    shape = XCAFDoc_ShapeTool.GetShape_s(leaf.label).Moved(leaf.location)
    result.append({"path": leaf.path, "shape": str(leaf.label.Tag()), "matrix": xcaf.matrix(leaf.location).tolist(),
                   **measure(shape)})
json.dump(result, open(out, "w"))
print(f"{len(result)} parts -> {out}")
