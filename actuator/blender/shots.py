"""The still frames: how each one poses, cuts, lights and frames the actuator."""
import math
from dataclasses import dataclass

from mathutils import Vector

import actuator
import section
import studio

# The viewer's default camera sits at three.js (230, 170, 230) mm: azimuth -45° in Blender.
VIEWER_AZIMUTH = -45
FLOOR_GAP = 0.0  # m between the lowest part and the floor (assembled shots rest on it)
MM = 0.001


@dataclass
class Shot:
    azimuth: float
    elevation: float
    lens: float
    explode: bool = False
    cut: bool = False
    #: Lay the axis horizontal, this many degrees round from the frame's left-right direction
    #: towards the camera (exploded shot), instead of standing it upright.
    lying: float | None = None
    #: Box to frame, as (min, max) corners in mm; the whole model when not given.
    region: tuple[tuple[float, float, float], tuple[float, float, float]] | None = None
    margin: float = 1.12
    #: f-stop and focus point (mm) for depth of field; none when not given.
    aperture: float | None = None
    focus: tuple[float, float, float] | None = None
    floor_gap: float = FLOOR_GAP


SHOTS = {
    "hero": Shot(azimuth=VIEWER_AZIMUTH, elevation=22, lens=85, margin=1.3),
    "exploded": Shot(azimuth=VIEWER_AZIMUTH, elevation=16, lens=70, explode=True, lying=28, floor_gap=0.03, margin=1.12),
    "section": Shot(azimuth=VIEWER_AZIMUTH, elevation=26, lens=85, cut=True, margin=1.3),
    # The gearbox, cut so the left plane runs through a planet's pin (planets sit at 60°, 180°
    # and 300°): sun, planet and ring teeth in section, with the planet's bearings.
    "closeup": Shot(
        azimuth=-15,
        elevation=28,
        lens=100,
        cut=True,
        region=((-40, -40, 22), (40, 40, 56)),
        margin=1.0,
        aperture=8,
        focus=(14.4, -24.9, 35),
    ),
}


def setup(scene, shot, parts):
    """Pose and cut the parts, then build floor, lights and camera around them."""
    if shot.explode:
        actuator.explode(parts)
    if shot.lying is not None:
        az = math.radians(shot.azimuth + 90 - shot.lying)
        actuator.lay_along(parts, (math.cos(az), math.sin(az), 0))
    if shot.cut:
        section.quarter_cut(parts, shot.azimuth)

    low, high = actuator.world_bounds(parts)
    centre = (low + high) / 2
    studio.floor(low.z - shot.floor_gap, shot.azimuth)
    studio.lights(centre, shot.azimuth)
    cam = studio.camera(scene, shot.lens, shot.aperture)
    if shot.region:
        corners = actuator.box_corners(*(Vector(corner) * MM for corner in shot.region))
    else:
        corners = actuator.corners(parts)
    focus = Vector(shot.focus) * MM if shot.focus else centre
    studio.frame(cam, corners, shot.azimuth, shot.elevation, shot.margin, focus=focus)
