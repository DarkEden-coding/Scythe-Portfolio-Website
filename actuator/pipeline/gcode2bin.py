"""Convert Orca Slicer G-code into packed toolpath buffers for the viewer.

Point record (8 bytes, little endian):
  int16  x, y   print-frame XY relative to the object centre, 0.005 mm units
  uint16 z      bead top Z, 0.001 mm units
  uint8  width  0.01 mm units; 0 marks the first point of a path (no segment ends here)
  uint8  meta   feature type << 5 | bead height in 0.01 mm units
Segment i joins point i-1 to point i and uses point i's width/meta.
"""
import sys, re, math, json, pathlib
import numpy as np

TYPES = {"Outer wall": 0, "Overhang wall": 0, "Inner wall": 1, "Sparse infill": 2,
         "Internal solid infill": 3, "Internal Bridge": 3, "Top surface": 4,
         "Bottom surface": 5, "Bridge": 6, "Gap infill": 7}
SHELL = {0, 4, 5, 6, 7}          # features visible from outside the part
XY_Q, Z_Q = 0.005, 0.001
ARC_TOL = 0.01                   # max chord error when flattening G2/G3
SIMPLIFY_TOL = 0.004             # collinearity tolerance for straight runs

word = re.compile(r"([XYZEIJF])(-?\d*\.?\d+)")


def arc_points(x0, y0, x1, y1, i, j, cw):
    cx, cy = x0 + i, y0 + j
    r = math.hypot(i, j)
    a0, a1 = math.atan2(y0 - cy, x0 - cx), math.atan2(y1 - cy, x1 - cx)
    sweep = a1 - a0
    if cw and sweep >= 0: sweep -= 2 * math.pi
    if not cw and sweep <= 0: sweep += 2 * math.pi
    step = 2 * math.acos(max(-1.0, 1 - ARC_TOL / max(r, 1e-6))) if r > ARC_TOL else math.pi
    n = max(1, math.ceil(abs(sweep) / max(step, 1e-3)))
    return [(cx + r * math.cos(a0 + sweep * k / n), cy + r * math.sin(a0 + sweep * k / n)) for k in range(1, n + 1)]


def simplify(path):
    """Drop interior points that lie on the straight line between their neighbours (same width)."""
    if len(path) < 3: return path
    out = [path[0]]
    for k in range(1, len(path) - 1):
        a, b, c = out[-1], path[k], path[k + 1]
        if b[2] == c[2] and b[3] == c[3]:
            dx, dy = c[0] - a[0], c[1] - a[1]
            L = math.hypot(dx, dy)
            if L > 0 and abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / L < SIMPLIFY_TOL \
                    and (b[0] - a[0]) * dx + (b[1] - a[1]) * dy > 0 and L < 30:
                continue
        out.append(b)
    out.append(path[-1])
    return out


def parse(path):
    x = y = z = 0.0
    width, height, ftype = 0.45, 0.2, 7
    in_object = False
    paths, cur = [], None
    centre = None

    def flush():
        nonlocal cur, path_type, path_z
        if cur and len(cur) > 1:
            paths.append((path_type, path_z, cur))
        cur = None

    path_type, path_z = ftype, z
    for line in open(path):
        if line.startswith(";"):
            if line.startswith(";TYPE:"):
                flush(); t = line[6:].strip(); ftype = TYPES.get(t, 7)
                in_object = t != "Custom"
            elif line.startswith(";WIDTH:"): width = float(line[7:])
            elif line.startswith(";HEIGHT:"): height = float(line[8:])
            elif line.startswith(";Z:"): flush(); z = float(line[3:])
            continue
        if line.startswith("EXCLUDE_OBJECT_DEFINE"):
            m = re.search(r"CENTER=([-\d.]+),([-\d.]+)", line); centre = (float(m[1]), float(m[2])); continue
        if not line.startswith(("G1 ", "G0 ", "G2 ", "G3 ")): continue
        code = line[:2]
        args = dict((k, float(v)) for k, v in word.findall(line.split(";", 1)[0]))
        nx, ny = args.get("X", x), args.get("Y", y)
        if "Z" in args: z = args["Z"]
        e = args.get("E", 0.0)
        moved = (nx != x or ny != y)
        if e > 0 and moved and in_object:
            if cur is None or path_type != ftype:
                flush(); cur = [(x, y, width, height)]; path_type, path_z = ftype, z
            if code in ("G2", "G3"):
                for px, py in arc_points(x, y, nx, ny, args.get("I", 0), args.get("J", 0), code == "G2"):
                    cur.append((px, py, width, height))
            else:
                cur.append((nx, ny, width, height))
        elif moved:
            flush()
        x, y = nx, ny
    flush()
    return paths, centre


def main():
    gdir, outdir, manifest_path = map(pathlib.Path, sys.argv[1:4])
    outdir.mkdir(parents=True, exist_ok=True)
    manifest = json.load(open(manifest_path))
    by_slug = {v["slug"]: (k, v) for k, v in manifest.items()}
    summary = {}
    for g in sorted(gdir.glob("*.gcode")):
        name, info = by_slug[g.stem]
        paths, centre = parse(g)
        # Orca centres the object's bounding box on CENTER; the outer walls must agree.
        outer = np.array([(p[0], p[1]) for t, _, pts in paths if t == 0 for p in pts])
        wall_centre = (outer.min(0) + outer.max(0)) / 2
        assert np.allclose(wall_centre, centre, atol=0.05), (g.stem, wall_centre, centre)
        lo, hi = np.array(info["print_bbox"][0]), np.array(info["print_bbox"][1])
        stl_c = (lo[:2] + hi[:2]) / 2
        recs = {"shell": [], "core": []}
        for t, zz, pts in paths:
            pts = simplify(pts)
            group = "shell" if t in SHELL else "core"
            for k, (px, py, w, h) in enumerate(pts):
                recs[group].append((round((px - centre[0]) / XY_Q), round((py - centre[1]) / XY_Q), round(zz / Z_Q),
                                    0 if k == 0 else max(1, min(255, round(w * 100))),
                                    (t << 5) | max(1, min(31, round(h * 100)))))
        dt = np.dtype([("x", "<i2"), ("y", "<i2"), ("z", "<u2"), ("w", "u1"), ("m", "u1")])
        files = {}
        for group, rows in recs.items():
            arr = np.array(rows, dtype=dt)
            fn = f"{g.stem}.{group}.bin"; arr.tofile(outdir / fn); files[group] = dict(file=fn, points=len(arr))
        R = np.array(info["R"])
        # print-local p (relative to object centre) -> assembly: R^T (p + [stl_cx, stl_cy, zmin])
        t = R.T @ np.array([stl_c[0], stl_c[1], info["zmin"]])
        mat = np.eye(4); mat[:3, :3] = R.T; mat[:3, 3] = t
        summary[name] = dict(slug=g.stem, colour=info["colour"], matrix=mat.T.flatten().round(6).tolist(),
                             height=float(hi[2]), **files)
        print(f"{name:16s} paths={len(paths):6d} shell={files['shell']['points']:8d} core={files['core']['points']:8d}")
    json.dump(summary, open(outdir / "toolpaths.json", "w"), indent=1)


main()
