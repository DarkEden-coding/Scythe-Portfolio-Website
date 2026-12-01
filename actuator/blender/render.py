"""Build the Blender scene for one or more shots and render them with Cycles.

usage: blender -b -P blender/render.py -- [shot ...] [--samples N] [--scale PERCENT]

Shots are defined in shots.py (all of them by default). Each is rendered from a fresh scene to
blender/renders/<shot>.png, and its scene is saved to blender/build/<shot>.blend for tweaking.
Run blender/export.sh first to write blender/build/actuator.glb.
"""
import argparse
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402

import actuator  # noqa: E402
import shots  # noqa: E402
import studio  # noqa: E402

BUILD = HERE / "build"
RENDERS = HERE / "renders"


def render(name, samples, scale):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    studio.render_settings(scene, samples)
    scene.render.resolution_percentage = scale
    studio.world(scene)
    parts = actuator.load(BUILD / "actuator.glb")
    shots.setup(scene, shots.SHOTS[name], parts)

    bpy.ops.wm.save_as_mainfile(filepath=str(BUILD / f"{name}.blend"))
    scene.render.filepath = str(RENDERS / f"{name}.png")
    start = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {name}: {scene.render.filepath} in {time.time() - start:.1f} s")


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="render.py")
    parser.add_argument("shots", nargs="*", help=f"any of {', '.join(shots.SHOTS)} (default: all)")
    parser.add_argument("--samples", type=int, default=512)
    parser.add_argument("--scale", type=int, default=100, help="resolution percentage (for quick previews)")
    args = parser.parse_args(argv)
    unknown = set(args.shots) - set(shots.SHOTS)
    if unknown:
        parser.error(f"unknown shot: {', '.join(sorted(unknown))}")
    RENDERS.mkdir(exist_ok=True)
    for name in args.shots or shots.SHOTS:
        render(name, args.samples, args.scale)


main()
