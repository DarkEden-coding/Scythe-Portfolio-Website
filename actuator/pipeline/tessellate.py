"""Tessellate every STEP part into a cached .npz (vertices, normals, faces, colour) in assembly
coordinates. Normals come from the exact B-rep surfaces, so curved faces shade smoothly.

usage: tessellate.py <step dir> <out dir> <colours.json> [linear deflection mm]
"""
import sys, json, pathlib
import numpy as np
import shapely
from OCP.STEPControl import STEPControl_Reader
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_WIRE
from OCP.TopoDS import TopoDS
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve2d, BRepAdaptor_Surface
from OCP.BRepGProp import BRepGProp
from OCP.BRepLib import BRepLib_ToolTriangulatedShape
from OCP.BRepTools import BRepTools, BRepTools_WireExplorer
from OCP.GProp import GProp_GProps
from OCP.gp import gp_Pnt, gp_Vec
from OCP.TopLoc import TopLoc_Location

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
colours = json.load(open(sys.argv[3]))
deflection = float(sys.argv[4]) if len(sys.argv) > 4 else 0.05
# Angular deflection (radians). Normals come from the exact surfaces, so matte parts shade
# smoothly; these bound how far edges and silhouettes stray from the true curve.
ANGLE = 0.3
# The glossy bought-in motor parts show facets in their highlights, so they're meshed finer.
# They're small; the printed parts (gear teeth above all) carry most of the triangles.
FINE = ("Rotar", "Stator")
FINE_DEFLECTION, FINE_ANGLE = 0.02, 0.2
out.mkdir(parents=True, exist_ok=True)


def read_step(path):
    reader = STEPControl_Reader()
    reader.ReadFile(str(path))
    reader.TransferRoots()
    return reader.OneShape()


def area(pts, idx):
    a, b, c = (pts[idx[:, k]] for k in range(3))
    return 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()


def exact_area(face):
    props = GProp_GProps()
    BRepGProp.SurfaceProperties_s(face, props)
    return props.Mass()


def uv_region(face):
    """The face's domain in (u, v), from its boundary loops combined even-odd, so loops oriented
    the wrong way round still come out as holes."""
    region = shapely.Polygon()
    wires = TopExp_Explorer(face, TopAbs_WIRE)
    while wires.More():
        loop = []
        edges = BRepTools_WireExplorer(TopoDS.Wire(wires.Current()), face)
        while edges.More():
            curve = BRepAdaptor_Curve2d(edges.Current(), face)
            ts = np.linspace(curve.FirstParameter(), curve.LastParameter(), 65)
            if edges.Current().Orientation() == TopAbs_REVERSED:
                ts = ts[::-1]
            loop += [(p.X(), p.Y()) for p in map(curve.Value, ts)]
            edges.Next()
        region = region.symmetric_difference(shapely.make_valid(shapely.Polygon(loop)))
        wires.Next()
    return region


def retriangulate(face, cells=(180, 8)):
    """Fallback for a face BRepMesh gets wrong: triangulate its (u, v) domain cut into a grid of
    cells, so the triangles follow the curved surface, and lift each vertex onto the surface."""
    region = uv_region(face)
    u0, u1, v0, v1 = BRepTools.UVBounds_s(face)
    us, vs = np.linspace(u0, u1, cells[0] + 1), np.linspace(v0, v1, cells[1] + 1)
    triangles = []
    for i in range(cells[0]):
        for j in range(cells[1]):
            piece = region.intersection(shapely.box(us[i], vs[j], us[i + 1], vs[j + 1]))
            if not piece.is_empty:
                triangles += shapely.get_parts(shapely.constrained_delaunay_triangles(piece)).tolist()
    surface = BRepAdaptor_Surface(face)
    flip = face.Orientation() == TopAbs_REVERSED
    index, pts, nrm, idx = {}, [], [], []
    for triangle in triangles:
        corners = shapely.orient_polygons(triangle).exterior.coords[:3]  # counter-clockwise
        tri = []
        for uv in corners:
            if uv not in index:
                p, du, dv = gp_Pnt(), gp_Vec(), gp_Vec()
                surface.D1(*uv, p, du, dv)
                n = du.Crossed(dv)
                n.Normalize()
                index[uv] = len(pts)
                pts.append((p.X(), p.Y(), p.Z()))
                nrm.append((-n.X(), -n.Y(), -n.Z()) if flip else (n.X(), n.Y(), n.Z()))
            tri.append(index[uv])
        idx.append(tri[::-1] if flip else tri)
    return np.array(pts), np.array(nrm), np.array(idx)


def triangulate(shape, fine=False):
    """Mesh each B-rep face separately so face boundaries stay sharp edges."""
    if fine:
        BRepMesh_IncrementalMesh(shape, FINE_DEFLECTION, False, FINE_ANGLE, True)
    else:
        BRepMesh_IncrementalMesh(shape, deflection, False, ANGLE, True)
    verts, normals, faces, offset = [], [], [], 0
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            BRepLib_ToolTriangulatedShape.ComputeNormals_s(face, tri)
            flip = -1.0 if face.Orientation() == TopAbs_REVERSED else 1.0
            pts, nrm = [], []
            for i in range(1, tri.NbNodes() + 1):
                p = tri.Node(i).Transformed(trsf)
                n = tri.Normal(i).Transformed(trsf)
                pts.append((p.X(), p.Y(), p.Z()))
                nrm.append((flip * n.X(), flip * n.Y(), flip * n.Z()))
            idx = np.array([tri.Triangle(i).Get() for i in range(1, tri.NbTriangles() + 1)]) - 1
            if flip < 0:
                idx = idx[:, ::-1]
            pts, nrm = np.array(pts), np.array(nrm)
            # Some exports (Stator (2)) have a face with its hole loops oriented like its outer
            # loop, which BRepMesh fills in wrongly; the B-rep area is off for it too.
            meshed, exact = area(pts, idx), exact_area(face)
            if abs(meshed - exact) > max(0.1 * exact, 1.0):
                pts, nrm, idx = retriangulate(face)
                print(f"  re-triangulated a face BRepMesh got wrong: {meshed:.0f} -> {area(pts, idx):.0f} mm²")
            verts.append(pts)
            normals.append(nrm)
            faces.append(idx + offset)
            offset += len(pts)
        explorer.Next()
    return verts, normals, faces


for path in sorted(src.glob("*.step")):
    name = path.stem.replace("Robotic Actuator - ", "")
    verts, normals, faces = triangulate(read_step(path), name.startswith(FINE))
    if not verts:
        print("no faces:", name)
        continue
    np.savez_compressed(out / f"{name}.npz", v=np.vstack(verts).astype(np.float32),
                        n=np.vstack(normals).astype(np.float32),
                        f=np.vstack(faces).astype(np.int32),
                        colour=np.array(colours.get(name) or (0.6, 0.6, 0.6), np.float32))
    print(f"{name:24s} {sum(len(f) for f in faces):7d} triangles")
