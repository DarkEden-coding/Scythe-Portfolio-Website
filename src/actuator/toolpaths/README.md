# Toolpath renderer (parked)

Draws printed parts from their Orca Slicer G-code, one ray-cast bead per extrusion move, with
filled section cuts and a layer-by-layer print replay. The viewer currently draws the CAD meshes
instead, so nothing imports these modules.

To bring it back: run `actuator/pipeline/slice.sh public/actuator/toolpaths`, load the parts with
`loadPrintedParts`, and render the `BEAD_DEPTH_LAYER` depth pre-pass before the main pass (the
material compares against that depth to skip hidden beads).
