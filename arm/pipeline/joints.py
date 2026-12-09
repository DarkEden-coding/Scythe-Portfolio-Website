"""Measure the arm's joint axes and drive ratios from the surveyed CAD (see survey.py).

Each joint's axis is fitted to the bearings it turns on: their cylindrical faces give the
direction exactly, and their centres of mass lie on the axis. Tooth counts are read off the
gears, sprockets and pulleys as the number of identical tooth-tip (or roller-seat) faces.
"""
import numpy as np

# Each actuator stage: a 19-tooth sun, three 29-tooth planets and a fixed 77-tooth ring (counted
# on the CAD's tooth tips; the planets and ring have two faces per tooth). With the ring fixed, the
# carrier turns once per (S + R) / S turns of the sun.
SUN, PLANET, RING = 19, 29, 77
PLANETARY_STAGE = (SUN + RING) / SUN  # 5.05:1


def main_axis(record):
    """Direction of a part's largest cylindrical surface."""
    c = max(record["cylinders"], key=lambda c: c["area"])
    return np.array(c["dir"])


def fit_axis(records):
    """A line through bearings (or any parts turning about one axis): a point and a unit direction,
    and how far the furthest part's centre lies off it (mm)."""
    dirs = [main_axis(r) for r in records if r["cylinders"]]  # a ring of balls has none
    ref = dirs[0]
    d = sum(v * np.sign(v @ ref) for v in dirs)
    d /= np.linalg.norm(d)
    vol = np.array([r["volume"] for r in records])
    coms = np.array([r["com"] for r in records])
    point = (coms * vol[:, None]).sum(0) / vol.sum()
    off = coms - point
    residual = np.linalg.norm(off - np.outer(off @ d, d), axis=1).max()
    return point, d, residual


def line_gap(p1, d1, p2, d2):
    """Angle (degrees) between two axes and the distance between them at the first one's point."""
    angle = np.degrees(np.arccos(min(1.0, abs(d1 @ d2))))
    off = p1 - p2
    return angle, np.linalg.norm(off - (off @ d2) * d2)


def tooth_faces(record, tip_radius):
    """The cylindrical faces of the given radius: one per tooth tip or roller seat."""
    return [c for c in record["cylinders"] if abs(c["radius"] - tip_radius) < 0.01]


def teeth(record, tip_radius):
    return len(tooth_faces(record, tip_radius))


def tooth_centre(record, tip_radius):
    """The middle of a gear's, sprocket's or pulley's teeth, on its axis: the mean of its tooth faces'
    midpoints on their own axes (a sprocket's roller seats are centred on its pitch circle, a
    pulley's tooth tips on its axis), and the axis direction."""
    faces = tooth_faces(record, tip_radius)
    mids = [np.array(c["point"]) + np.array(c["dir"]) * sum(c["v"]) / 2 for c in faces]
    return np.mean(mids, axis=0), np.array(faces[0]["dir"])
