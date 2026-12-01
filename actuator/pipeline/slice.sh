#!/usr/bin/env bash
# Slice every printed part with Orca Slicer and pack the toolpaths (not used by the viewer for now;
# see src/toolpaths/). Run pipeline/run.sh first: this reuses its meshes.
# usage: actuator/pipeline/slice.sh [output dir, default .pipeline-work/toolpaths]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(dirname "$here")/.pipeline-work"
out="${1:-$work/toolpaths}"
orca="${ORCA:-/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer}"
py() { "$work/venv/bin/python" "$here/$1" "${@:2}"; }

mkdir -p "$work"/{print,gcode,orca-data}
py prepare.py "$work/mesh" "$work/print"

# Orca's CLI needs its system profile folder to start; the profiles themselves are in pipeline/orca.
cp -R "$HOME/Library/Application Support/OrcaSlicer/system" "$work/orca-data/" 2>/dev/null || true
for stl in "$work"/print/*.stl; do
  name="$(basename "$stl" .stl)"
  mkdir -p "$work/gcode/$name"
  (cd "$here/orca" && "$orca" --datadir "$work/orca-data" \
      --load-settings "machine.json;process.json" --load-filaments "filament.json" \
      --slice 0 --outputdir "$work/gcode/$name" "$stl" > "$work/gcode/$name/orca.log" 2>&1) &
done
wait
for dir in "$work"/gcode/*/; do mv "$dir/plate_1.gcode" "$work/gcode/$(basename "$dir").gcode"; done

py gcode2bin.py "$work/gcode" "$out" "$work/print/manifest.json"
