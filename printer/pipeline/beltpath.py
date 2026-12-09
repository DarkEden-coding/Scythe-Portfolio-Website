"""A belt's path as the viewer draws it (src/machine/loops.ts): straight runs tangent to each stop's
circle on the side its wrap puts it, and arcs round them.

In the loop's plane, with in-plane axes u and v = normal × u, a run with direction t touches each
circle at centre − s·n, where s = wrap × radius and n = normal × t (the run's left). Angles are
anticlockwise about the normal.
"""
import numpy as np


def plane_basis(normal):
    n = np.asarray(normal, float)
    helper = [0.0, 0.0, 1.0] if abs(n[2]) < 0.9 else [1.0, 0.0, 0.0]
    u = np.cross(helper, n)
    u /= np.linalg.norm(u)
    return u, np.cross(n, u)


def circles(loop, offsets):
    """Each stop's centre in the plane (u, v) at a pose (body offsets from home), and its signed radius."""
    u, v = plane_basis(loop["normal"])
    out = []
    for stop in loop["path"]:
        c = np.array(stop["centre"]) + offsets[stop["body"]]
        out.append((np.array([c @ u, c @ v]), stop["wrap"] * stop["radius"]))
    return out


def run(a, b):
    """The run from circle a to circle b: its direction angle and its two touch points."""
    (ca, sa), (cb, sb) = a, b
    d = cb - ca
    beta = np.arctan2(d[1], d[0]) - np.arcsin((sb - sa) / np.linalg.norm(d))
    t = np.array([np.cos(beta), np.sin(beta)])
    n = np.array([-t[1], t[0]])
    return beta, ca - sa * n, cb - sb * n


def arc(s, beta_in, beta_out):
    """Angle swept round a circle from the run arriving at beta_in to the one leaving at beta_out."""
    return ((beta_out - beta_in) if s > 0 else (beta_in - beta_out)) % (2 * np.pi)


def walk(loop, offsets):
    """Runs and arcs of an open loop: per stop k (not the clamps), the distance along the belt from
    the first clamp to where it meets the stop, and the angle of that contact point; plus the length."""
    cs = circles(loop, offsets)
    runs = [run(cs[i], cs[i + 1]) for i in range(len(cs) - 1)]
    s, meets = 0.0, {}
    for k in range(1, len(cs)):
        beta_in, p, q = runs[k - 1]
        s += np.linalg.norm(q - p)
        if k == len(cs) - 1:
            break
        centre, signed = cs[k]
        meets[k] = (s, np.arctan2(*(q - centre)[::-1]))
        s += abs(signed) * arc(signed, beta_in, runs[k][0])
    return s, meets, runs, cs


def length(loop, offsets):
    return walk(loop, offsets)[0]


def turn(loop, home, offsets, k):
    """Turn of stop k's pulley from the home pose to a pose (radians anticlockwise about the
    normal), for a belt that doesn't slip on it.

    A point of belt at distance m from the first clamp stays at m (the clamps hold its ends). Where
    the belt meets the pulley, m = s_in, at the contact angle φ_in on the pulley's body; the belt
    point at angle φ round the wrap is m = s_in + wrap·r·(φ − φ_in). Holding m for a point fixed to
    the pulley as it turns by θ (so φ grows by θ) gives Δθ = Δφ_in − Δs_in / (wrap·r).
    """
    s0, phi0 = walk(loop, home)[1][k]
    s1, phi1 = walk(loop, offsets)[1][k]
    stop = loop["path"][k]
    dphi = (phi1 - phi0 + np.pi) % (2 * np.pi) - np.pi  # the contact moves far less than half a turn
    return dphi - (s1 - s0) / (stop["wrap"] * stop["radius"])
