#!/usr/bin/env bash
# Export the viewer's composed actuator to blender/build/actuator.glb (see export_scene.ts).
# Rebuilds the full-precision parts GLB from the pipeline's meshes rather than reading the
# 16-bit quantised public/actuator/parts.glb, whose normals band in close-up highlights.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
build="$here/build"
mkdir -p "$build"

"$root/.pipeline-work/venv/bin/python" "$root/pipeline/build_meshes.py" "$root/.pipeline-work/mesh" "$build/parts-full.glb"
"$(dirname "$root")/node_modules/.bin/rolldown" "$here/export_scene.ts" --platform node --format esm --file "$build/export_scene.mjs" --log-level warn
node "$build/export_scene.mjs" "$build/parts-full.glb" "$build/actuator.glb"
