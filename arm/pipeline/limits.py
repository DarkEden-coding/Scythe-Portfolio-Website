"""Coarse joint limits: turn each joint on its own (the others at home) until the parts it moves
touch a part it doesn't, or the joint's own link dips below the floor. (Further links reaching
the floor depends on the other joints, so it doesn't limit this one.)

Both sides are point samples of the part surfaces. Points that already touch at home are the
joint itself (bearings, the actuator's output turning in its housing) and are left out, so only
new contacts count.
"""
import numpy as np, trimesh
from scipy.spatial import cKDTree

DENSITY = 0.3   # sample points per mm²
TOUCHING = 2.0  # mm: closer than this at home counts as the joint itself
HIT = 0.5       # mm: closer than this after turning is a collision
STEP = np.radians(1)
MARGIN = np.radians(3)


def samples(mesh, density=DENSITY):
    n = int(np.clip(mesh.area * density, 50, 40000))
    pts, _ = trimesh.sample.sample_surface(mesh, n, seed=0)
    return pts


def rotate(points, origin, axis, angle):
    return trimesh.transformations.rotation_matrix(angle, axis, origin)[:3, :3] @ (points - origin).T + origin[:, None]


def sweep(moving, static, link, origin, axis, cap):
    """The joint's travel (min, max) in radians, and what stops it at each end, from moving and
    static point sets at home, (points, label of each point), and which moving points are on the
    joint's own link."""
    (moving, moving_label), (static, static_label) = moving, static
    origin, axis = np.asarray(origin, float), np.asarray(axis, float)
    near, _ = cKDTree(static).query(moving, distance_upper_bound=TOUCHING)
    keep = np.isinf(near)
    moving, moving_label, link = moving[keep], moving_label[keep], link[keep]
    near, _ = cKDTree(moving).query(static, distance_upper_bound=TOUCHING)
    static, static_label = static[np.isinf(near)], static_label[np.isinf(near)]
    tree = cKDTree(static)
    limits, stops = [], []
    for sign in (-1, 1):
        angle, stop = 0.0, None
        while angle + STEP <= cap:
            pts = rotate(moving, origin, axis, sign * (angle + STEP)).T
            dist, index = tree.query(pts, distance_upper_bound=HIT)
            hit, below = np.isfinite(dist), link & (pts[:, 1] < 0)
            if hit.sum() > 3 or below.sum() > 3:
                if hit.sum() > 3:
                    first = np.flatnonzero(hit)[0]
                    stop = f"{moving_label[first]} hits {static_label[index[first]]}"
                else:
                    stop = f"{moving_label[np.flatnonzero(below)[0]]} reaches the floor"
                angle = max(0.0, angle - MARGIN)
                break
            angle += STEP
        limits.append(sign * angle)
        stops.append(stop)
    return limits, stops
