#!/usr/bin/env bash
# Rebuild public/actuator/parts.glb (in the site) from the two Onshape exports.
# usage: actuator/pipeline/run.sh "<STEP zip>" "<Parasolid zip>"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
work="$root/.pipeline-work"
data="$(dirname "$root")/public/actuator"

mkdir -p "$work"/{step,xt,mesh} "$data"
unzip -oq "$1" -d "$work/step"
unzip -oq "$2" -d "$work/xt"

if [ ! -x "$work/venv/bin/python" ]; then
  uv venv -q --python 3.12 "$work/venv"
  uv pip install -q --python "$work/venv/bin/python" -r "$here/requirements.txt"
fi
py() { "$work/venv/bin/python" "$here/$1" "${@:2}"; }

py xt_colors.py "$work/xt" "$work/colours.json"
py tessellate.py "$work/step" "$work/mesh" "$work/colours.json" 0.05
py build_meshes.py "$work/mesh" "$data/parts.glb"

# Quantise and meshopt-compress; 16-bit normals and positions keep curved faces and
# touching parts free of banding. The viewer decodes it with MeshoptDecoder.
npx -y @gltf-transform/cli@4 meshopt "$data/parts.glb" "$data/parts.glb" \
  --quantize-normal 16 --quantize-position 16
