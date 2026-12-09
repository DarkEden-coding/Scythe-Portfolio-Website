#!/usr/bin/env bash
# Rebuild public/arm/parts.glb and machine.json (in the site) from the Onshape STEP export of the
# whole arm assembly (one file, with the parts placed).
# usage: arm/pipeline/run.sh "<Full Arm.step>"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
work="$root/.pipeline-work"
data="$(dirname "$root")/public/arm"

rm -rf "$work/mesh" "$work/input"
mkdir -p "$work/input" "$data"
cp "$1" "$work/input/assembly.step"

# Same dependencies as the actuator pipeline, whose meshing code tessellate.py reuses.
if [ ! -x "$work/venv/bin/python" ]; then
  uv venv -q --python 3.12 "$work/venv"
  uv pip install -q --python "$work/venv/bin/python" -r "$root/../actuator/pipeline/requirements.txt"
fi
py() { "$work/venv/bin/python" -I "$here/$1" "${@:2}"; }

py survey.py "$work/input/assembly.step" "$work/survey.json"
py tessellate.py "$work/input/assembly.step" "$work" 0.15 | grep -v "re-triangulated"
py build.py "$work" "$data/parts.glb" "$data/machine.json"
py check_motion.py "$data/machine.json" "$work/contacts.json"

# Quantise and meshopt-compress, as for the actuator.
npx -y @gltf-transform/cli@4 meshopt "$data/parts.glb" "$data/parts.glb" \
  --quantize-normal 16 --quantize-position 16
