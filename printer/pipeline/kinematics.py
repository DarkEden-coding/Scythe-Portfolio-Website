"""Travel limits measured from the meshes: how far a body can slide along an axis before any of
its parts runs into a part that stays put.

Parts whose boxes already overlap at the home pose (a carriage on its rail, a nut on its lead
screw, a bushing on its rod) slide along each other, so they are left out of the test; the
carriages' own limits come from the rail ends instead.
"""
import numpy as np
import trimesh

CELL = 1.0  # mm; parts are compared column by column on a grid across the direction of travel


def surface_points(mesh, spacing=1.0, cap=200_000):
    count = int(min(cap, mesh.area / spacing ** 2))
    points, _ = trimesh.sample.sample_surface(mesh, count, seed=0) if count else (np.empty((0, 3)), None)
    return np.vstack([mesh.vertices, points])


def boxes_overlap(a, b, axes):
    return all(a[k] < b[k + 3] and b[k] < a[k + 3] for k in axes)


def column_extremes(points, axis, keep_max):
    """Per grid column across the axis: the furthest point along it (or nearest)."""
    across = [k for k in range(3) if k != axis]
    cells = np.floor(points[:, across] / CELL).astype(np.int64)
    keys = cells[:, 0] * 1_000_003 + cells[:, 1]
    order = np.argsort(keys)
    keys, w = keys[order], points[order, axis]
    starts = np.flatnonzero(np.r_[True, keys[1:] != keys[:-1]])
    reduce = np.maximum if keep_max else np.minimum
    return dict(zip(keys[starts], reduce.reduceat(w, starts)))


def gap(mover, obstacle, axis, forward):
    """Distance the mover travels along +axis (forward) or -axis before touching the obstacle."""
    lead = column_extremes(mover, axis, keep_max=forward)
    wall = column_extremes(obstacle, axis, keep_max=not forward)
    shared = lead.keys() & wall.keys()
    if not shared:
        return np.inf
    d = [(wall[k] - lead[k]) if forward else (lead[k] - wall[k]) for k in shared]
    return max(0.0, min(d))


def travel(moving, still, axis, points):
    """Limits (negative, positive) of a slide along a coordinate axis, and the parts that set
    them. moving/still: lists of (name, bbox, mesh)."""
    across = [k for k in range(3) if k != axis]
    limits = {True: (np.inf, None), False: (np.inf, None)}
    for name_m, box_m, mesh_m in moving:
        for name_s, box_s, mesh_s in still:
            if not boxes_overlap(box_m, box_s, across) or boxes_overlap(box_m, box_s, [axis]):
                continue
            forward = box_s[axis] >= box_m[axis + 3]
            d = gap(points(name_m, mesh_m), points(name_s, mesh_s), axis, forward)
            if d < limits[forward][0]:
                limits[forward] = (d, (name_m, name_s))
    return (-limits[False][0], limits[False][1]), (limits[True][0], limits[True][1])


def on_rail(block, rail, axis):
    """Limits that keep a carriage block on its rail."""
    return rail[axis] - block[axis], rail[axis + 3] - block[axis + 3]
