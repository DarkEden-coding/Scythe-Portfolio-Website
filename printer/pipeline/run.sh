#!/usr/bin/env bash
# Rebuild public/printer/parts.glb and machine.json (in the site) from the Onshape STEP export.
# usage: printer/pipeline/run.sh "<Full Assembly.step>"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
work="$root/.pipeline-work"
data="$(dirname "$root")/public/printer"

rm -rf "$work/mesh"
mkdir -p "$work/input" "$data"
cp "$1" "$work/input/assembly.step"

# Same dependencies as the actuator pipeline, whose meshing code tessellate.py reuses.
if [ ! -x "$work/venv/bin/python" ]; then
  uv venv -q --python 3.12 "$work/venv"
  uv pip install -q --python "$work/venv/bin/python" -r "$root/../actuator/pipeline/requirements.txt"
fi
py() { "$work/venv/bin/python" -I "$here/$1" "${@:2}"; }

py tessellate.py "$work/input/assembly.step" "$work" | grep -v "re-triangulated"
py build.py "$work" "$data/parts.glb" "$data/machine.json"
py check_belts.py "$data/machine.json"

# Quantise and meshopt-compress, as for the actuator.
npx -y @gltf-transform/cli@4 meshopt "$data/parts.glb" "$data/parts.glb" \
  --quantize-normal 16 --quantize-position 16
