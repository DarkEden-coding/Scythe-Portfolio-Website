"""Quarter-section cut: a boolean wedge removed from every part it passes through.

The cut faces take the cutter's hatched material (materials.cut_face), like the viewer's
hatched section caps.
"""
import math

import bmesh
import bpy
import numpy as np

import materials

REACH = 1.0  # m, far beyond the model


def quarter_cut(parts, facing):
    """Remove the 90° wedge around the axis that opens towards azimuth `facing` (degrees)."""
    cutter = wedge(facing)
    for obj in parts:
        if not reaches_into(obj, facing):
            continue
        modifier = obj.modifiers.new("Section", "BOOLEAN")
        modifier.operation = "DIFFERENCE"
        modifier.object = cutter
        modifier.material_mode = "TRANSFER"
        if is_closed(obj):
            modifier.solver = "MANIFOLD"
        else:
            # A few CAD meshes have gaps between faces (Stator (2) has thousands of open edges);
            # without hole tolerance the Exact solver leaves them uncut.
            modifier.solver = "EXACT"
            modifier.use_hole_tolerant = True
    return cutter


def wedge(facing):
    """A box with one vertical edge on the axis, covering azimuths facing ± 45°."""
    mesh = bpy.data.meshes.new("Section cutter")
    s, h = REACH, REACH
    verts = [(x, y, z) for z in (-h, h) for x, y in ((0, 0), (s, 0), (s, s), (0, s))]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(materials.cut_face())
    cutter = bpy.data.objects.new("Section cutter", mesh)
    bpy.context.scene.collection.objects.link(cutter)
    cutter.rotation_euler.z = math.radians(facing - 45)
    cutter.display_type = "WIRE"
    cutter.hide_render = True
    return cutter


def reaches_into(obj, facing):
    """Whether any vertex of the part lies inside the wedge."""
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3) @ np.array(obj.matrix_world.to_3x3()).T + np.array(obj.matrix_world.translation)
    angle = np.degrees(np.arctan2(co[:, 1], co[:, 0]))
    offset = (angle - facing + 180) % 360 - 180
    return bool(np.any(np.abs(offset) < 45))


def is_closed(obj):
    """Closed meshes can use the fast Manifold solver; the rest need Exact."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    closed = all(edge.is_manifold for edge in bm.edges)
    bm.free()
    return closed
