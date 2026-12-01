"""Studio: render settings, a dark environment, softbox lights, a floor sweep and the camera.

The mood follows the web viewer (src/stage.ts): a charcoal backdrop, a warm key from the front
right, a cool rim from behind left and a soft fill, so renders and viewer read as one set.
Scene units are metres; the actuator is about 0.12 m across.
"""
import math

import bpy
from mathutils import Vector

BACKDROP = (0.012, 0.012, 0.014, 1)


def render_settings(scene, samples):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.refresh_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.adaptive_threshold = 0.008
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 16
    scene.cycles.glossy_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.blur_glossy = 0.5
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1200
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Punchy"
    scene.view_settings.exposure = 0.2
    scene.unit_settings.length_unit = "MILLIMETERS"


def world(scene):
    """Near-black surroundings with a faint cool sky, so metals have something to reflect."""
    w = bpy.data.worlds.new("Studio")
    scene.world = w
    nodes, links = w.node_tree.nodes, w.node_tree.links
    nodes.clear()
    coords = nodes.new("ShaderNodeTexCoord")
    gradient = nodes.new("ShaderNodeSeparateXYZ")
    links.new(coords.outputs["Generated"], gradient.inputs[0])
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.45
    ramp.color_ramp.elements[0].color = (0.004, 0.004, 0.005, 1)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (0.05, 0.055, 0.065, 1)
    links.new(gradient.outputs["Z"], ramp.inputs[0])
    background = nodes.new("ShaderNodeBackground")
    links.new(ramp.outputs[0], background.inputs["Color"])
    output = nodes.new("ShaderNodeOutputWorld")
    links.new(background.outputs[0], output.inputs["Surface"])


def area_light(name, location, target, size, energy, temperature=None, colour=(1, 1, 1), spread=180, shape="RECTANGLE"):
    data = bpy.data.lights.new(name, "AREA")
    data.shape = shape
    if shape == "RECTANGLE":
        data.size, data.size_y = size
    else:
        data.size = size
    data.energy = energy
    # A narrower spread works like a softbox grid, keeping more of the light off the floor.
    data.spread = math.radians(spread)
    if temperature:
        data.use_temperature = True
        data.temperature = temperature
    else:
        data.color = colour
    light = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(light)
    light.location = location
    aim(light, Vector(target))
    return light


def around(centre, azimuth, elevation, distance):
    """A point `distance` (m) from `centre` in a direction given in degrees."""
    az, el = math.radians(azimuth), math.radians(elevation)
    return Vector(centre) + distance * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))


def lights(centre, facing):
    """
    Softboxes around `centre` (m), placed relative to a camera at azimuth `facing` (degrees):
    key front right, fill front left, a cool rim strip behind left and a strip overhead.
    Energies are watts, for the 0.1 m model.
    """
    c = Vector(centre)
    area_light("Key", around(c, facing + 28, 52, 0.6), c, (0.3, 0.3), 2.8, temperature=5200, spread=90)
    area_light("Fill", around(c, facing - 75, 25, 0.7), c, (0.4, 0.4), 0.8, temperature=6500)
    area_light("Rim", around(c, facing - 150, 28, 0.55), c, (0.07, 0.5), 2, colour=(0.62, 0.76, 1.0), spread=45)
    area_light("Top", around(c, facing + 180, 80, 0.55), c, (0.5, 0.12), 0.8, temperature=5600)


def floor(height, facing):
    """
    A dark seamless sweep: a floor at `height` (m) curving up into a backdrop on the far side
    from a camera at azimuth `facing` (degrees).
    """
    mesh = bpy.data.meshes.new("Floor")
    verts, faces = [], []
    width, depth, rise, radius, steps = 5.0, 1.5, 2.0, 0.5, 16
    back = 1.6  # m behind the model, far enough that the lights barely reach it
    profile = [(-depth, 0.0)]
    for i in range(steps + 1):
        a = -math.pi / 2 + (math.pi / 2) * i / steps
        profile.append((back - radius + radius * math.cos(a), radius + radius * math.sin(a)))
    profile.append((back, rise))
    for x in (-width / 2, width / 2):
        verts += [(x, y, z) for y, z in profile]
    n = len(profile)
    faces = [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)]
    mesh.from_pydata(verts, [], faces)
    mesh.shade_smooth()
    obj = bpy.data.objects.new("Floor", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location.z = height
    obj.rotation_euler.z = math.radians(facing + 90)

    material = bpy.data.materials.new("Floor")
    tree = material.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.012, 0.012, 0.014, 1)
    bsdf.inputs["Roughness"].default_value = 0.75
    bsdf.inputs["Specular IOR Level"].default_value = 0.12
    mesh.materials.append(material)
    return obj


def camera(scene, lens, aperture=None):
    data = bpy.data.cameras.new("Camera")
    data.lens = lens
    data.sensor_width = 36
    data.clip_start = 0.01
    data.clip_end = 20
    if aperture:
        data.dof.use_dof = True
        data.dof.aperture_fstop = aperture
    obj = bpy.data.objects.new("Camera", data)
    scene.collection.objects.link(obj)
    scene.camera = obj
    return obj


def aim(obj, target):
    direction = target - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def frame(cam, points, azimuth, elevation, margin=1.1, focus=None):
    """
    Look from a direction (degrees around and above the model) and move the camera to where
    `points` (world space) fill the frame, then back off by `margin`. Focus on `focus` (world
    space) when the camera has depth of field.
    """
    az, el = math.radians(azimuth), math.radians(elevation)
    direction = Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
    centre = sum((Vector(p) for p in points), Vector()) / len(points)
    cam.location = centre + direction
    aim(cam, centre)
    bpy.context.view_layer.update()
    fitted, _ = cam.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), [c for p in points for c in p])
    cam.location = fitted + direction * (fitted - centre).dot(direction) * (margin - 1)
    if cam.data.dof.use_dof:
        cam.data.dof.focus_distance = (cam.location - Vector(focus or centre)).dot(direction)
