"""Read part colours from Onshape Parasolid text (.x_t) exports.

Onshape's STEP export drops the colour of some parts; the Parasolid export keeps it as a
TYSA_COLOUR attribute. Each attribute node (type 81) points at a 3-value real node (type 83)
holding RGB in 0..1. A part's colour is the most common RGB among its attributes.

usage: xt_colors.py <x_t dir> <out colours.json>
"""
import re, sys, json, pathlib, collections

ATTRIBUTE = re.compile(r"81 1 (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) ")


def part_colour(text):
    body = text.replace("\n", "").split("**END_OF_HEADER", 1)[1]
    if "SDL/TYSA_COLOUR" not in body:
        return None
    counts = collections.Counter()
    for attribute in ATTRIBUTE.finditer(body):
        values = re.search(rf"83 3 {attribute.group(9)} (\S+) (\S+) (\S+) ", body)
        if not values:
            continue
        try:
            rgb = tuple(round(float(v), 3) for v in values.groups())
        except ValueError:
            continue
        if all(0 <= c <= 1 for c in rgb):
            counts[rgb] += 1
    return counts.most_common(1)[0][0] if counts else None


result = {}
for path in sorted(pathlib.Path(sys.argv[1]).glob("*.x_t")):
    result[path.stem.replace("Robotic Actuator - ", "")] = part_colour(path.read_text(errors="ignore"))
json.dump(result, open(sys.argv[2], "w"), indent=1)
