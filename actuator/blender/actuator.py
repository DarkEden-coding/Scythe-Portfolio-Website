"""Load the exported actuator (build/actuator.glb) into Blender and pose it."""
import bmesh
import bpy
import numpy as np
from mathutils import Vector

import materials

#: Vertices closer than this (m) are one vertex. glTF splits a vertex wherever its normal
#: changes, and the bearings' lathe seams repeat vertices to float precision.
WELD_DISTANCE = 1e-7


def load(path):
    """Import the parts, welded so each is a closed solid, with their finishes. Returns them."""
    # The importer turns the viewer's +Y axis into Blender's +Z.
    bpy.ops.import_scene.gltf(filepath=str(path))
    parts = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for obj in parts:
        weld(obj.data)
    materials.assign(parts)
    return parts


def weld(mesh):
    """
    Join the split vertices so every part is a closed solid (the section's booleans need that),
    keeping the exact CAD normals as custom normals.
    """
    normals = np.empty(len(mesh.loops) * 3, np.float32)
    mesh.corner_normals.foreach_get("vector", normals)
    # A plain corner attribute rides through bmesh untouched; custom normals would be re-encoded.
    mesh.attributes.new("cad_normal", "FLOAT_VECTOR", "CORNER").data.foreach_set("vector", normals)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=WELD_DISTANCE)
    bm.to_mesh(mesh)
    bm.free()
    attribute = mesh.attributes["cad_normal"]
    normals = np.empty(len(mesh.loops) * 3, np.float32)
    attribute.data.foreach_get("vector", normals)
    mesh.attributes.remove(mesh.attributes["cad_normal"])
    mesh.shade_smooth()
    mesh.normals_split_custom_set(normals.reshape(-1, 3))


def explode(parts):
    """Move every part to its exploded position (the viewer's explode slider at 1)."""
    for obj in parts:
        x, y, z = obj["explode"]
        obj.location = Vector((x, -z, y))  # viewer Y-up to Blender Z-up


def lay_along(parts, direction):
    """Turn the whole assembly about the origin so its axis (+Z) points along `direction`."""
    turn = Vector((0, 0, 1)).rotation_difference(Vector(direction).normalized()).to_matrix().to_4x4()
    bpy.context.view_layer.update()  # bring matrix_world up to date with any moves
    for obj in parts:
        obj.matrix_world = turn @ obj.matrix_world


def corners(objects):
    """World-space corners of every object's bounding box: a close hull to frame the camera on."""
    return [o.matrix_world @ Vector(c) for o in objects for c in o.bound_box]


def world_bounds(objects):
    """Corners (min, max) of the box around the objects, in world space."""
    points = corners(objects)
    low = Vector(tuple(min(c[i] for c in points) for i in range(3)))
    high = Vector(tuple(max(c[i] for c in points) for i in range(3)))
    return low, high


def box_corners(low, high):
    return [Vector((x, y, z)) for x in (low.x, high.x) for y in (low.y, high.y) for z in (low.z, high.z)]
