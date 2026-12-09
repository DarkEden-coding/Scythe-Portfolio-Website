"""What each placed part of the printer CAD is: which rigid body carries it, which subsystem it
belongs to, which parts merge into one viewer node, and which are dropped.

Coordinates here are the CAD's (Onshape: millimetres, Z up, +Y towards the back).
"""
import itertools, re
from dataclasses import dataclass, field
import numpy as np

TOOLHEAD = "Extruder v3 <1>"
GANTRY = "X/Y Gantry <1>"
BED = "Bed Gantry <1>"
BOARD = "Open CASCADE STEP translator 6.8 2.1.1"  # the toolhead PCB's bare board

# Bed Gantry parts that ride up and down with the bed; the rest of it (rods, lead screws,
# Z motors) is fixed to the frame.
BED_MOVING = {"Z Axis Plate", "Hot Plate", "Hot Plate Spacer", "Heater Pad", "Bed Sheet", "Magnet Sticker",
              "Lead Screw Nut", "Slider1", "Slider2", "Main", "Linear Rod Slip Holder", "Linear Rod Slip Ring"}
Z_MOTOR = {"Back body", "Front body", "Middle body", "Shaft", "Bearings", "Wires", "Wire guard",
           "M3 - 12mm 92095A183"}
BOWDEN = {"4mm Bowden Coupler v1", "Bowden Clip 1,75 v1", "BrassCouplerRing"}
FAN = {"bottom", "top", "turbine"}
# Silkscreen logos and the smallest SMD parts vanish at any sensible viewing distance but carry
# a third of the CAD's triangles.
LOGO = re.compile(r"^LOGO")
SMALLEST_KEPT = 1.2  # mm, longest side of an electronic component


@dataclass
class Part:
    path: list
    shape: str
    matrix: np.ndarray
    bbox: np.ndarray  # [xmin, ymin, zmin, xmax, ymax, zmax]

    @property
    def name(self):
        return self.path[-1]

    @property
    def centre(self):
        return (self.bbox[:3] + self.bbox[3:]) / 2

    @property
    def size(self):
        return self.bbox[3:] - self.bbox[:3]


@dataclass
class Node:
    """One mesh in the GLB: a single part or several merged."""
    name: str
    body: str
    group: str
    parts: list = field(default_factory=list)

    @property
    def bbox(self):
        boxes = np.array([p.bbox for p in self.parts])
        return np.concatenate([boxes[:, :3].min(0), boxes[:, 3:].max(0)])


def inside(box, outer, margin):
    margin = np.asarray(margin, float)
    return np.all(box[:3] >= outer[:3] - margin) and np.all(box[3:] <= outer[3:] + margin)


def body_of(p):
    if TOOLHEAD in p.path or p.name == "Stop Arm":  # the stop arm rides on the toolhead and trips the X endstop
        return "x"
    if p.path[1] == GANTRY:
        if p.name == "Rail" and p.size[1] > p.size[0]:  # the two Y rails are bolted to the frame
            return "frame"
        if p.name.startswith("MGN12H") and 470 < p.centre[0] < 540:  # X carriage on the gantry rail
            return "x"
        return "y"
    if p.name == "X Limit Bracket" or (p.name == "PCB Endstop" and p.centre[0] > 600):
        return "y"  # the X endstop sits on the gantry beam
    if p.path[1] == BED and p.name in BED_MOVING:
        return "z"
    return "frame"


def group_of(p, body):
    n = p.name
    if n.startswith("MGN12H") or n == "Rail":
        return "xy"
    if body == "x":
        return "electronics" if n == "Toolhead PCB" else "toolhead"
    if n in ("PCB Endstop", "Endstop Spacer", "Electrical Enclosure") or "Endstop PCB" in n:
        return "electronics"
    if body == "z":
        return "bed"
    if body == "y" or n in ("Rail", "PJP42T40D16-h", "GT2 Timing Pulley", "Belt Roller", "Front Roller Mount",
                            "Roller Spacer Front", "Mount Left", "Mount Right", "M4 grub Screw", "M4 grub Screw_1"):
        return "xy"
    if p.path[1] == BED or n in ("9293K263_Constant-Force Spring", "Top Spring Holder", "Roller Inner Piece"):
        return "z"
    return "frame"


def clusters(parts, gap=1.0):
    """Split parts into groups whose bounding boxes touch (within gap), single-linkage."""
    boxes = np.array([p.bbox for p in parts])
    label = list(range(len(parts)))

    def root(i):
        while label[i] != i:
            label[i] = label[label[i]]
            i = label[i]
        return i
    for i in range(len(parts)):
        near = np.all((boxes[:, :3] <= boxes[i, 3:] + gap) & (boxes[:, 3:] >= boxes[i, :3] - gap), axis=1)
        for j in np.flatnonzero(near):
            label[root(j)] = root(i)
    out = {}
    for i, p in enumerate(parts):
        out.setdefault(root(i), []).append(p)
    return list(out.values())


def merge_rule(p, board):
    """Name of the merged node a part goes into, or None to keep it as its own node."""
    n = p.name
    if TOOLHEAD in p.path:
        if board is not None and inside(p.bbox, board, (2, 12, 2)):
            return "Toolhead PCB"
        if re.match(r"Component1(4[3-9]|5\d)", n):
            return "Extruder Motor"
        if n.startswith("_MR148ZZ"):
            return "MR148ZZ Bearing"
        if n in FAN:
            return "Blower Fan"
        if n in BOWDEN:
            return "Bowden Coupler"
        return None
    if n.startswith("MGN12H"):
        return "MGN12H Carriage"
    if n == "PCB Endstop":
        return "Endstop PCB"
    if p.path[1] == BED and n in Z_MOTOR:
        return "Z Motor"
    if n.startswith(("GT2 Timing Pulley", "M4 grub Screw")):  # the grub screws hold the pulleys on
        return "GT2 Timing Pulley"
    return None


# Names that say little on their own.
RENAME = {"Component1:1__Body1": "Hotend Fan", "PJP42T40D16-h": "XY Motor", "Main": "Lead Screw Nut Flange",
          "Slider1": "Lead Screw Nut Slider", "Slider2": "Lead Screw Nut Slider Top",
          "9293K263_Constant-Force Spring": "Constant-Force Spring",
          "2391N24_Fast-Travel Ultra-Precision Lead Screw": "Lead Screw",
          "Heat Block Flat 4.18720": "Heat Block", "0.4 nozzle": "Nozzle", "Latch (1)": "Latch",
          "91239A118_1": "91239A118", "97763A813_1": "97763A813"}
# Names that depend on which body carries the part.
ROLE = {("Rail", "frame"): "Y Rail", ("Rail", "y"): "X Rail",
        ("MGN12H Carriage", "y"): "Y Carriage", ("MGN12H Carriage", "x"): "X Carriage",
        ("Endstop PCB", "frame"): "Y Endstop PCB", ("Endstop PCB", "y"): "X Endstop PCB",
        ("Endstop Spacer", "frame"): "Y Endstop Spacer",
        ("Belt Roller", "y"): "Gantry Belt Roller", ("Roller Spacer", "y"): "Gantry Roller Spacer"}


def clean(name, body):
    name = re.sub(r"\s*<\d+>$", "", RENAME.get(name, name))
    return ROLE.get((name, body), name)


def dropped(p):
    if LOGO.match(p.name):
        return True
    electronic = TOOLHEAD in p.path and p.name != BOARD or p.name == "PCB Endstop"
    return electronic and p.size.max() < SMALLEST_KEPT


def board_box(parts):
    return next((p.bbox for p in parts if p.name == BOARD), None)


def build_nodes(parts):
    """Group the placed parts into viewer nodes, each with a body and a group."""
    board = board_box(parts)
    keep = [p for p in parts if not dropped(p)]
    merged, nodes = {}, []
    for p in keep:
        rule = merge_rule(p, board)
        if rule:
            merged.setdefault((rule, body_of(p)), []).append(p)
        else:
            body = body_of(p)
            nodes.append(Node(clean(p.name, body), body, group_of(p, body), [p]))
    for (rule, body), members in merged.items():
        # The toolhead PCB is one board even where its parts don't touch.
        for cluster in ([members] if rule == "Toolhead PCB" else clusters(members)):
            probe = Part([*cluster[0].path[:-1], rule], "", None, cluster[0].bbox)
            nodes.append(Node(clean(rule, body), body, group_of(probe, body), cluster))
    return nodes, len(parts) - len(keep)


SIDES = [("left", "right"), ("front", "back"), ("lower", "upper")]


def unique_names(nodes):
    """Give nodes that share a name a suffix saying where they are, e.g. "Linear Rod (front left)"."""
    by_name = {}
    for n in nodes:
        by_name.setdefault(n.name, []).append(n)
    for name, same in by_name.items():
        if len(same) == 1:
            continue
        centres = np.array([(n.bbox[:3] + n.bbox[3:]) / 2 for n in same])
        mid = (centres.min(0) + centres.max(0)) / 2
        spread = centres.max(0) - centres.min(0)
        # The fewest words that tell them apart, preferring front/back, then left/right.
        axes = [a for a in (1, 0, 2) if spread[a] > 5]
        choices = [c for k in range(1, len(axes) + 1) for c in itertools.combinations(axes, k)] or [()]
        for chosen in choices:
            labels = [" ".join(SIDES[a][int(c[a] > mid[a])] for a in chosen) for c in centres]
            if len(set(labels)) == len(labels):
                break
        if len(set(labels)) < len(labels):  # still ambiguous: number them in order along x, y, z
            order = np.lexsort(centres.T[::-1])
            labels = [f"{labels[i]} {k + 1}".strip() for k, i in enumerate(order)]
            same = [same[i] for i in order]
        for n, label in zip(same, labels):
            n.name = f"{name} ({label})" if label else name
    return nodes
