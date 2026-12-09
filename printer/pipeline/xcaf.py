"""Read a single-file STEP assembly with XCAF and walk its tree: every leaf part with its name path,
colour and placement in assembly coordinates."""
from dataclasses import dataclass
import numpy as np
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool, XCAFDoc_ColorTool, XCAFDoc_ColorType
from OCP.TDF import TDF_Label
from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
from OCP.TDataStd import TDataStd_Name
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.TopLoc import TopLoc_Location
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer


@dataclass
class Leaf:
    path: list            # names from the root assembly down to the part, instance names included
    label: TDF_Label      # the part's shape label; instances of one part share it
    location: TopLoc_Location
    colour: tuple | None  # sRGB 0..1, from the part or the nearest coloured instance above it


def read(path):
    doc = TDocStd_Document(TCollection_ExtendedString("printer"))
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    if reader.ReadFile(str(path)) != 1:  # IFSelect_RetDone
        raise RuntimeError(f"could not read {path}")
    reader.Transfer(doc)
    return doc


def tools(doc):
    main = doc.Main()
    return XCAFDoc_DocumentTool.ShapeTool_s(main), XCAFDoc_DocumentTool.ColorTool_s(main)


def name(label):
    attr = TDataStd_Name()
    return attr.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), attr) else ""


def label_colour(colours, label):
    c = Quantity_Color()
    for kind in (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen):
        if XCAFDoc_ColorTool.GetColor_s(label, kind, c):
            return c.Values(Quantity_TOC_sRGB)
    return None


def face_colours(shapes, colours, label):
    """Colours set on individual faces of a part, keyed by the face's TShape."""
    subs = TDF_LabelSequence()
    XCAFDoc_ShapeTool.GetSubShapes_s(label, subs)
    out = {}
    for i in range(1, subs.Length() + 1):
        sub = subs.Value(i)
        rgb = label_colour(colours, sub)
        if rgb is None:
            continue
        shape = XCAFDoc_ShapeTool.GetShape_s(sub)
        if shape.ShapeType() == TopAbs_FACE:
            out[shape.TShape().__hash__()] = rgb
        else:
            ex = TopExp_Explorer(shape, TopAbs_FACE)
            while ex.More():
                out[ex.Current().TShape().__hash__()] = rgb
                ex.Next()
    return out


def leaves(doc):
    shapes, colours = tools(doc)
    roots = TDF_LabelSequence()
    shapes.GetFreeShapes(roots)

    def walk(label, path, location, colour):
        colour = label_colour(colours, label) or colour
        if not XCAFDoc_ShapeTool.IsAssembly_s(label):
            yield Leaf(path, label, location, colour)
            return
        comps = TDF_LabelSequence()
        XCAFDoc_ShapeTool.GetComponents_s(label, comps)
        for i in range(1, comps.Length() + 1):
            comp = comps.Value(i)
            ref = TDF_Label()
            XCAFDoc_ShapeTool.GetReferredShape_s(comp, ref)
            yield from walk(ref, path + [name(comp) or name(ref)],
                            location.Multiplied(XCAFDoc_ShapeTool.GetLocation_s(comp)),
                            label_colour(colours, comp) or colour)

    for i in range(1, roots.Length() + 1):
        root = roots.Value(i)
        yield from walk(root, [name(root)], TopLoc_Location(), None)


def matrix(location):
    """4x4 matrix of a TopLoc_Location."""
    t = location.Transformation()
    m = np.eye(4)
    for r in range(3):
        for c in range(4):
            m[r, c] = t.Value(r + 1, c + 1)
    return m
