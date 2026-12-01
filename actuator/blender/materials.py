"""Cycles materials for the actuator's finishes, and the hatched cut-face material.

Each part keeps its viewer colour (linear RGB) in `Object.color`, so the finishes that follow the
part colour (PLA, anodised aluminium, plastics) are one material each and read it through the
Object Info node. The finish of a part comes from the glTF extras written by export_scene.ts.
"""
import math

import bpy

# Part names whose finish their colour alone doesn't carry (as FINISH in src/actuator.ts).
NAMED_FINISHES = {
    "Rotar (3)": "anodised",  # rotor bell
    "Stator (2)": "anodised",
    "Stator (3)": "copper",  # windings
    "Rotar (1)": "magnet",
    "Rotar": "steel",  # motor bearings
    "Rotar (4)": "steel",
    "Stator": "coated",  # epoxy-coated stator core
    "Stator (1)": "coated",
}

# Same spacing as the viewer's hatch (HATCH_SPACING in src/cadMaterial.ts), in metres.
HATCH_SPACING = 0.0014
HATCH_STEP = math.pi * (math.sqrt(5) - 1) / 2
PLA_LAYER_HEIGHT = 0.0002


def finish_for(obj):
    kind = obj["kind"]
    if kind == "screw":
        return "stainless"
    if kind == "insert":
        return "insert_brass"
    if kind == "bearing":
        # The viewer gives the 61812's cage a brass colour; every other bearing piece is steel.
        r, _, b = obj["colour"]
        return "brass" if r > 1.3 * b else "steel"
    if obj["printed"]:
        return "pla"
    return NAMED_FINISHES.get(obj["part"], "plastic")


def assign(objects):
    """Give every part its finish material, its colour in Object.color and a hatch angle."""
    finishes = {}
    for i, obj in enumerate(sorted(objects, key=lambda o: o.name)):
        obj.color = (*obj["colour"], 1)
        # Golden-angle steps keep neighbouring parts' hatches apart, as in the viewer.
        obj["hatch"] = math.pi / 4 + i * HATCH_STEP
        finish = finish_for(obj)
        obj["finish"] = finish
        if finish not in finishes:
            finishes[finish] = BUILDERS[finish]()
        obj.data.materials.clear()
        obj.data.materials.append(finishes[finish])


class Nodes:
    """Small helper for building a node tree by hand."""

    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.tree = self.material.node_tree
        self.tree.nodes.clear()
        self.output = self.add("ShaderNodeOutputMaterial", location=(600, 0))

    def add(self, kind, location=(0, 0), **inputs):
        node = self.tree.nodes.new(kind)
        node.location = location
        for name, value in inputs.items():
            self.set(node, name, value)
        return node

    def set(self, node, name, value):
        socket = node.inputs[name]
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(self, operation, a, b=None, location=(0, 0)):
        node = self.add("ShaderNodeMath", location)
        node.operation = operation
        self.set(node, 0, a)
        if b is not None:
            self.set(node, 1, b)
        return node.outputs[0]

    def principled(self, **inputs):
        bsdf = self.add("ShaderNodeBsdfPrincipled", location=(300, 0), **inputs)
        self.tree.links.new(bsdf.outputs[0], self.output.inputs["Surface"])
        return bsdf

    def part_colour(self):
        return self.add("ShaderNodeObjectInfo", location=(-400, 200)).outputs["Color"]

    def object_coords(self):
        return self.add("ShaderNodeTexCoord", location=(-800, 0)).outputs["Object"]

    def circumferential_tangent(self):
        """Tangents around the actuator axis, for the anisotropic highlights of turned parts."""
        tangent = self.add("ShaderNodeTangent", location=(-200, -400))
        tangent.direction_type = "RADIAL"
        tangent.axis = "Z"
        return tangent.outputs[0]


def pla():
    """Matte printed PLA with faint 0.2 mm layer lines along the axis (parts print upright)."""
    n = Nodes("PLA")
    z = n.add("ShaderNodeSeparateXYZ", location=(-600, -200))
    n.set(z, 0, n.object_coords())
    phase = n.math("MULTIPLY", z.outputs["Z"], 2 * math.pi / PLA_LAYER_HEIGHT, location=(-400, -200))
    ridges = n.math("SINE", phase, location=(-200, -200))
    bump = n.add("ShaderNodeBump", location=(0, -300), Strength=0.08, Distance=0.00002, Height=ridges)
    n.principled(
        **{"Base Color": n.part_colour(), "Roughness": 0.48, "Specular IOR Level": 0.45, "Normal": bump.outputs[0]}
    )
    return n.material


def plastic():
    n = Nodes("Plastic")
    n.principled(**{"Base Color": n.part_colour(), "Roughness": 0.45})
    return n.material


def coated():
    """Epoxy-coated stator core: the part colour under a satin clear coat."""
    n = Nodes("Coated")
    n.principled(**{"Base Color": n.part_colour(), "Roughness": 0.5, "Coat Weight": 0.6, "Coat Roughness": 0.25})
    return n.material


def anodised():
    """Dyed anodised aluminium, turned: metallic part colour with circumferential highlights."""
    n = Nodes("Anodised aluminium")
    n.principled(
        **{
            "Base Color": n.part_colour(),
            "Metallic": 1.0,
            "Roughness": 0.3,
            "Anisotropic": 0.45,
            "Tangent": n.circumferential_tangent(),
            "Coat Weight": 0.25,
            "Coat Roughness": 0.1,
        }
    )
    return n.material


def copper():
    """Enamelled copper wire: bare copper under a glossy, amber-tinted varnish."""
    n = Nodes("Enamelled copper")
    n.principled(
        **{
            "Base Color": (0.93, 0.52, 0.32, 1),
            "Metallic": 1.0,
            "Roughness": 0.22,
            "Coat Weight": 1.0,
            "Coat Roughness": 0.05,
            "Coat Tint": (1.0, 0.62, 0.42, 1),
        }
    )
    return n.material


def magnet():
    """Black epoxy-coated neodymium magnets."""
    n = Nodes("Magnet")
    n.principled(**{"Base Color": (0.02, 0.02, 0.022, 1), "Roughness": 0.3, "Coat Weight": 0.5, "Coat Roughness": 0.15})
    return n.material


def metal(name, colour, roughness, anisotropic=0.0):
    def build():
        n = Nodes(name)
        inputs = {"Base Color": colour, "Metallic": 1.0, "Roughness": roughness}
        if anisotropic:
            inputs |= {"Anisotropic": anisotropic, "Tangent": n.circumferential_tangent()}
        n.principled(**inputs)
        return n.material

    return build


BUILDERS = {
    "pla": pla,
    "plastic": plastic,
    "coated": coated,
    "anodised": anodised,
    "copper": copper,
    "magnet": magnet,
    "steel": metal("Bearing steel", (0.62, 0.63, 0.65, 1), 0.12, anisotropic=0.3),
    "stainless": metal("Stainless steel", (0.56, 0.57, 0.58, 1), 0.22),
    "brass": metal("Brass", (0.72, 0.5, 0.2, 1), 0.28),
    "insert_brass": metal("Insert brass", (0.78, 0.56, 0.24, 1), 0.34),
}


def cut_face():
    """
    Cut faces: the part's colour, flat and satin, hatched with darker lines at the part's own
    angle (its `hatch` property) so touching parts read apart, as in the viewer. The section is
    through the axis, so (distance from the axis, height) are coordinates in either cut plane.
    """
    n = Nodes("Cut face")
    position = n.object_coords()
    coords = n.add("ShaderNodeSeparateXYZ", location=(-1000, -200))
    n.set(coords, 0, position)
    flat = n.add("ShaderNodeVectorMath", location=(-1000, 0))
    flat.operation = "MULTIPLY"
    n.set(flat, 0, position)
    n.set(flat, 1, (1, 1, 0))
    radius_node = n.add("ShaderNodeVectorMath", location=(-800, -100))
    radius_node.operation = "LENGTH"
    n.set(radius_node, 0, flat.outputs["Vector"])
    radius = radius_node.outputs["Value"]
    angle = n.add("ShaderNodeAttribute", location=(-1000, -500))
    angle.attribute_type = "OBJECT"
    angle.attribute_name = "hatch"
    across = n.math(
        "ADD",
        n.math("MULTIPLY", radius, n.math("COSINE", angle.outputs["Fac"], location=(-800, -450)), location=(-600, -250)),
        n.math(
            "MULTIPLY", coords.outputs["Z"], n.math("SINE", angle.outputs["Fac"], location=(-800, -600)), location=(-600, -400)
        ),
        location=(-400, -300),
    )
    stripe = n.math("FRACT", n.math("DIVIDE", across, HATCH_SPACING, location=(-200, -300)), location=(0, -300))
    line = n.math("LESS_THAN", stripe, 0.18, location=(150, -300))

    colour = n.part_colour()
    hatched = n.add("ShaderNodeMix", location=(300, 200))
    hatched.data_type = "RGBA"
    n.set(hatched, "Factor", line)
    n.tree.links.new(colour, hatched.inputs["A"])
    dark = n.add("ShaderNodeMix", location=(150, 300))
    dark.data_type = "RGBA"
    dark.blend_type = "MULTIPLY"
    n.set(dark, "Factor", 1.0)
    n.tree.links.new(colour, dark.inputs["A"])
    n.set(dark, "B", (0.25, 0.25, 0.25, 1))
    n.tree.links.new(dark.outputs["Result"], hatched.inputs["B"])
    bsdf = n.principled(**{"Base Color": hatched.outputs["Result"], "Roughness": 0.6, "Specular IOR Level": 0.4})
    bsdf.location = (500, 0)
    n.output.location = (800, 0)
    return n.material
