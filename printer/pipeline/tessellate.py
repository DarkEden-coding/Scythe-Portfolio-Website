"""Mesh every part of the printer's single-file STEP assembly into a cache: one .npz per distinct
part shape (vertices, normals, faces and a colour per triangle, in the part's own coordinates)
and parts.json, which lists every placed part with its name path, shape and 4x4 placement.

The meshing itself is the actuator pipeline's (exact B-rep normals, re-triangulating faces
OpenCascade gets wrong); this adds XCAF for the assembly tree, names and per-face colours.

usage: tessellate.py <step file> <out dir>
"""
import ast, sys, json, pathlib
import numpy as np
from OCP.XCAFDoc import XCAFDoc_ShapeTool
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp, TopExp_Explorer
from OCP.collections import IndexedMap_TopoDS_Shape_TopTools_ShapeMapHasher as TopTools_IndexedMapOfShape
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.BRep import BRep_Tool
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
sys.path.insert(0, str(pathlib.Path(__file__).parent))  # run with -I, which leaves it off
import xcaf
from parts import Part, board_box, dropped, merge_rule

GREY = (0.6, 0.6, 0.6)
# Linear deflection scales with part size: about 0.15 mm on the frame extrusions, finer on
# small parts, whose facets would otherwise show.
MIN_DEFLECTION, MAX_DEFLECTION, DEFLECTION_PER_MM = 0.02, 0.15, 1 / 300
ANGLE = 0.35
# Board components and the extruder motor's stack of laminations are meshed coarsely: they are
# small, seen from afar, and would otherwise carry half the triangles.
COARSE = {"Toolhead PCB", "Endstop PCB", "Extruder Motor"}
COARSE_DEFLECTION, COARSE_ANGLE = 0.05, 0.8


def actuator_meshing():
    """The functions of actuator/pipeline/tessellate.py, without running that script."""
    path = pathlib.Path(__file__).resolve().parents[2] / "actuator/pipeline/tessellate.py"
    tree = ast.parse(path.read_text())
    tree.body = [n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef))]
    module = {}
    exec(compile(tree, str(path), "exec"), module)
    return module


def bbox(shape):
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, False)
    lo, hi = box.CornerMin(), box.CornerMax()
    return [lo.X(), lo.Y(), lo.Z(), hi.X(), hi.Y(), hi.Z()]


def face_colours(colours, label, shape, default):
    """Colour of each face, in TopExp_Explorer order. Electronics models colour their faces
    (pads, bodies, markings) rather than the whole part."""
    faces = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, TopAbs_FACE, faces)
    by_index = {}
    subs = xcaf.TDF_LabelSequence()
    XCAFDoc_ShapeTool.GetSubShapes_s(label, subs)
    for i in range(1, subs.Length() + 1):
        rgb = xcaf.label_colour(colours, subs.Value(i))
        if rgb is not None:
            index = faces.FindIndex(XCAFDoc_ShapeTool.GetShape_s(subs.Value(i)))
            if index:
                by_index[index] = rgb
    out = []
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        out.append(by_index.get(faces.FindIndex(explorer.Current()), default))
        explorer.Next()
    return out


def meshed_faces(shape):
    """Which faces (in explorer order) came out of BRepMesh with a triangulation."""
    out, explorer = [], TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        out.append(BRep_Tool.Triangulation_s(TopoDS.Face(explorer.Current()), TopLoc_Location()) is not None)
        explorer.Next()
    return out


step, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
(out / "mesh").mkdir(parents=True, exist_ok=True)
mesh = actuator_meshing()
doc = xcaf.read(step)
_, colour_tool = xcaf.tools(doc)

leaves = list(xcaf.leaves(doc))
records = []
for leaf in leaves:
    shape = XCAFDoc_ShapeTool.GetShape_s(leaf.label)
    records.append(Part(leaf.path, str(leaf.label.Tag()),  # part labels share one parent, so the tag is unique
                        xcaf.matrix(leaf.location), np.array(bbox(shape.Moved(leaf.location)))))
board = board_box(records)

done = set()
for leaf, part in zip(leaves, records):
    if part.shape in done or dropped(part):
        continue
    done.add(part.shape)
    shape = XCAFDoc_ShapeTool.GetShape_s(leaf.label)
    if merge_rule(part, board) in COARSE:
        mesh["deflection"], mesh["ANGLE"] = COARSE_DEFLECTION, COARSE_ANGLE
    else:
        size = float(np.linalg.norm(part.size))
        mesh["deflection"] = float(np.clip(size * DEFLECTION_PER_MM, MIN_DEFLECTION, MAX_DEFLECTION))
        mesh["ANGLE"] = ANGLE
    verts, normals, faces = mesh["triangulate"](shape)
    colours = face_colours(colour_tool, leaf.label, shape, leaf.colour or GREY)
    colours = [c for c, ok in zip(colours, meshed_faces(shape)) if ok]
    if verts:
        tri_colour = np.vstack([np.tile(c, (len(f), 1)) for c, f in zip(colours, faces)])
        np.savez_compressed(out / "mesh" / f"{part.shape}.npz", v=np.vstack(verts).astype(np.float32),
                            n=np.vstack(normals).astype(np.float32), f=np.vstack(faces).astype(np.int32),
                            c=tri_colour.astype(np.float32))
json.dump([dict(path=p.path, shape=p.shape, matrix=p.matrix.tolist(), bbox=p.bbox.tolist()) for p in records],
          open(out / "parts.json", "w"), indent=0)
print(f"{len(records)} parts, {len(done)} distinct shapes meshed -> {out}")
