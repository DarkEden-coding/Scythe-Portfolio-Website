"""Mesh every part of the arm's single-file STEP assembly into a cache: one .npz per distinct part
shape (vertices, normals, faces and a colour per triangle, in the part's own coordinates) and
parts.json, which lists every placed part with its name path, shape, 4x4 placement and box.

The assembly walk (names, colours, placements) is the printer pipeline's xcaf.py, and the meshing
and per-face colours are its tessellate.py helpers, which in turn use the actuator pipeline's
meshing (exact B-rep normals, re-triangulating faces OpenCascade gets wrong).

usage: tessellate.py <step file> <out dir> <linear deflection mm>
"""
import ast, re, sys, json, pathlib
import numpy as np
from OCP.XCAFDoc import XCAFDoc_ShapeTool

PRINTER = pathlib.Path(__file__).resolve().parents[2] / "printer/pipeline"
sys.path.insert(0, str(PRINTER))  # run with -I, which leaves it off
import xcaf

GREY = (0.6, 0.6, 0.6)
ANGLE = 0.9  # radians; the normals come from the exact surfaces, so this only shows on silhouettes
# Bought-in parts that are small or hidden at the arm's scale, meshed coarsely: the gearboxes'
# MR105 bearings ("1"), the ODrive boards and brake resistors, and the steppers. They would
# otherwise carry most of the triangles.
COARSE = re.compile(r"^(1|ODrive_S1|Document|Step - Nema 17 - 17HS4401S - Usongshine)( \(\d+\))?$")
COARSE_DEFLECTION, COARSE_ANGLE = 0.1, 0.9  # coarser deflection trips the re-triangulation fallback on the balls


def script_functions(path):
    """The imports and functions of a pipeline script, without running the script itself."""
    tree = ast.parse(path.read_text())
    tree.body = [n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef))]
    module = {"__file__": str(path)}
    exec(compile(tree, str(path), "exec"), module)
    return module


step, out, deflection = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), float(sys.argv[3])
(out / "mesh").mkdir(parents=True, exist_ok=True)
helpers = script_functions(PRINTER / "tessellate.py")
mesh = helpers["actuator_meshing"]()

doc = xcaf.read(step)
_, colour_tool = xcaf.tools(doc)
records, done = [], set()
for leaf in xcaf.leaves(doc):
    shape = XCAFDoc_ShapeTool.GetShape_s(leaf.label)
    key = str(leaf.label.Tag())  # part labels share one parent, so the tag is unique
    records.append(dict(path=leaf.path, shape=key, matrix=xcaf.matrix(leaf.location).tolist(),
                        bbox=helpers["bbox"](shape.Moved(leaf.location))))
    if key in done:
        continue
    done.add(key)
    coarse = COARSE.match(leaf.path[-1])
    mesh["deflection"], mesh["ANGLE"] = (COARSE_DEFLECTION, COARSE_ANGLE) if coarse else (deflection, ANGLE)
    verts, normals, faces = mesh["triangulate"](shape)
    if not verts:
        print("no faces:", " / ".join(leaf.path))
        continue
    colours = helpers["face_colours"](colour_tool, leaf.label, shape, leaf.colour or GREY)
    colours = [c for c, ok in zip(colours, helpers["meshed_faces"](shape)) if ok]
    tri_colour = np.vstack([np.tile(c, (len(f), 1)) for c, f in zip(colours, faces)])
    np.savez_compressed(out / "mesh" / f"{key}.npz", v=np.vstack(verts).astype(np.float32),
                        n=np.vstack(normals).astype(np.float32), f=np.vstack(faces).astype(np.int32),
                        c=tri_colour.astype(np.float32))
json.dump(records, open(out / "parts.json", "w"), indent=0)
print(f"{len(records)} parts, {len(done)} distinct shapes meshed -> {out}")
