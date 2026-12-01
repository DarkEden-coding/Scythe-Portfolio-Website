#!/usr/bin/env bash
# Export the actuator from the viewer's code and render every shot with Cycles.
# usage: actuator/blender/render.sh [shot ...] [--samples N] [--scale PERCENT]   (see render.py)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
"$here/export.sh"
"${BLENDER:-blender}" -b -P "$here/render.py" -- "$@"
