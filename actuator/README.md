# Robotic actuator visualization

An interactive 3D cutaway of my planetary robotic actuator. An outer-rotor BLDC motor
drives a 3D-printed 5.05:1 planetary gearbox (19-tooth sun, three 29-tooth planets, 77-tooth fixed
ring), controlled by an ODrive S1. The output is the planet carrier, on a 61812 bearing. The
gearbox is stackable: each 20 mm stage's carrier drives the next stage's sun, multiplying the
reduction by 5.05.

Controls:

- **Motion**: the motor turns the sun gear. The planets orbit and spin, and the carrier and end
  connector turn 5.05 times slower. The bearing cage turns at just under half the output speed.
- **Gearbox stages**: add or remove stages (1 to 4). The top of the stack lifts clear, the new
  stage slides in from the side part by part, and everything settles back down. A ring segment's
  screw holes and its inserts are 45° apart, so each stage sits turned 45° from the one below
  (its carrier takes the matching offset, so the gears still mesh) and the end cap turns with the
  last ring.
- **Section**: half or quarter cut through the axis, always opening towards the camera, or a
  top-down cut at an adjustable height. Cuts animate: the half and quarter cuts open out from the
  axis as a widening wedge, the top-down cut slides in from the top, and changing cut closes the
  old one first. Cut faces are filled and hatched, each part at its own
  angle so touching parts read apart. The shaders for the other cuts are built in the background
  after the first frame (`src/actuator/preload.ts`), so switching cut doesn't stall.
- **Explode**: spreads the parts along the axis, in the order they come apart, so none pass
  through another. The motor moves out as one unit and the ODrive in its cover.
- **Parts**: show, hide or highlight each group (electronics, housing, motor, gearbox, output).
  Hiding a group dissolves it: each part burns away in patches with a glowing edge, highest part
  first, and showing it builds the parts back up from the bottom. Its shadows dissolve with it.
  Moving the parts out of the way instead would pass them through the parts around or inside them.
- **Explain how this all works**: a guided tour. The actuator lies on its side, output end to the
  right, and eleven chapters walk from the controller through the motor, a planetary stage and its
  ratio, stacking stages up to four and back, to the output bearing. Each chapter hides, explodes
  and cuts the parts to match (`src/actuator/tour.ts`; the text is in `src/actuator/tourCopy.ts`), and the camera
  fits whatever is shown beside the card (`src/actuator/director.ts`). Parts explode one after another,
  outermost first, and close up innermost first, so none pass through each other
  (`src/actuator/explodeMotion.ts`). The camera, parts, highlights and labels all move on critically damped
  springs (`src/actuator/spring.ts`), so each move eases in as well as out and carries its speed into the
  next one. Callouts point at the parts the text names, with a leader line to each,
  and light them up; hovering a callout lights its parts brighter (`src/actuator/callouts.ts`). A coarse
  pick pass, read back a few times a second, shows where each part can be seen: each line ends
  on its part as far in from the part's visible edges as it goes, and stays on it as it moves and
  turns (`src/actuator/calloutAnchors.ts`); each label sits just clear of the model, the other labels and
  the card, with short lines that cross nothing, and swings round gradually as its part moves.
  Drag to look around; the next
  chapter takes the camera back. Arrow keys step through it, Escape closes it and returns the view
  as it was.

## Running it

The viewer is part of the portfolio site: its page is `projects/actuator/index.html`, its code is in
`src/actuator/` and its model is `public/actuator/parts.glb`. From the site's root:

```sh
npm install
npm run dev      # then open /projects/actuator/
npm test         # the site's tests, with the viewer's kinematics, stacking, section, fastener,
                 # camera-fit, explode-order, spring and callout-anchor tests
npm run build    # type-check and build the whole site to dist/
```

The URL takes the starting view, for example
`/projects/actuator/?section=top&cut=0.6&stages=2&explode=1&rpm=30&play=0`.

With `?embed` the page draws only the model and its shadow over a transparent background, for the
site's cube to show behind it, and takes its framing and the explainer from the page around it.
It reports its camera every frame, relative to the floor, which the site makes the top face of a
voxel, so the cube is drawn from the same camera; the camera stays above the floor
(`src/actuator/embed.ts`; the site's side is `src/projects/liveView.ts`).

## Rebuilding the data

`public/actuator/parts.glb` is generated from the two Onshape exports of the assembly: STEP for the
geometry and Parasolid for the colours, because the STEP export drops the colour of some parts.

```sh
actuator/pipeline/run.sh "Robotic Actuator.zip" "Robotic Actuator (1).zip"
```

It needs `uv` and Node, and keeps its working files in `actuator/.pipeline-work/`. The steps:

1. `xt_colors.py` reads each part's colour from the Parasolid files.
2. `tessellate.py` meshes every STEP part with OpenCascade, keeping the exact surface normals: printed parts within 0.05 mm, and the glossy motor parts finer (0.02 mm), since facets show in their highlights. A face whose mesh area is well off its B-rep area is triangulated again from its boundary loops (one face of `Stator (2)` has its hole loops oriented like its outer loop, which OpenCascade fills in wrongly).
3. `build_meshes.py` packs the parts into `parts.glb`, which is then meshopt-compressed with 16-bit
   positions and normals (lower precision shows up as banding on curved and touching faces).

`actuator/pipeline/holes.py` lists every M3-sized hole in the STEP parts (5.05 mm insert holes, 3.5 mm
clearance holes, 6 mm counterbores) and which holes in other parts share its axis. The screw and
insert positions in `src/actuator/assembly.ts` (`FASTENERS`) come from that list. The screws are stainless
button heads, 5.2 mm across so they fit the 5.65 mm counterbores (a standard ISO 7380 M3 head is
5.7 mm). Their low domed heads also let the carrier and motor adapter screws, which share a 3 mm
gap and turn past each other, clear each other; `src/actuator/fasteners.test.ts` checks this.

## Rendering

- `src/actuator/cadMaterial.ts` extends three.js' standard material. Each part's front faces are clipped by
  the section planes. Its back faces are drawn again by a twin mesh with a cut-face material: a
  back face seen straight through the cut, with no front face in front of it, is inside a solid,
  so it is moved to the cut plane, given the plane's normal and hatched. A front-face pre-pass in
  `src/actuator/stage.ts` supplies the "no front face in front" test: the depth and the part of the nearest
  front face. Another part's face may reach 0.1 mm in, since touching parts overlap slightly once
  meshed, but a part's own face may not, or its cut face would show as specks where the view
  grazes its edges. The twins are drawn only
  while a section is on, and only for parts the cut planes pass through. Only the cut face writes
  its own depth, which keeps the GPU's early depth test working for everything else.
- Some bought-in parts overlap or share surfaces in the CAD (the magnets and the rotor bell, the
  windings and the stator core). Each part's depth is ordered by its volume, so the smaller part
  always wins instead of the two flickering: surfaces get a polygon offset, and cut faces are
  pulled a hair towards the camera, so no surface behind the cut can show through them.
- The lighting copies the Blender studio (`actuator/blender/studio.py`), so the viewer and the Cycles renders
  match. `src/actuator/studio.ts` rebuilds its four softboxes and dark surroundings as an environment map,
  which lights the parts and shows in the metals' reflections. A key light from the key softbox's
  direction carries most of the key (the environment's key softbox is dimmed, since image-based
  light casts no shadows), so parts shadow each other as in the renders. It casts PCF shadows onto
  the parts and a shadow-catcher floor, with its shadow camera
  fitted to the model every frame so exploding doesn't cut the shadows off. Finishes follow
  `actuator/blender/materials.py` (clear-coated copper, magnets, stator core and anodised rotor). N8AO adds
  ambient occlusion at half resolution, then SMAA and AgX tone mapping with Blender's "Punchy" look.
- Cut faces look up their shadows on the cut plane, not at the back face they are drawn from.
- The render resolution drops below about 40 fps and comes back above about 55 fps, so a display
  that keeps up gets full resolution. One-off stalls, such as shaders compiling, are ignored.

## Sliced toolpaths (parked)

The first version drew every printed part from the G-code Orca Slicer made for it, with each
extrusion as a bead. It is off for now; the renderer is kept in `src/actuator/toolpaths/` (see its README),
and `actuator/pipeline/slice.sh` regenerates the toolpaths after `run.sh`. It needs Orca Slicer in
`/Applications` and uses the profiles in `actuator/pipeline/orca` (Custom Core XY 0.4 nozzle, 0.20mm
Standard, Vzbot Generic PLA, with supports, brim and skirt off).

## Known gaps

- The Odrive Cover's two angled 3.5 mm holes don't line up with any hole in another part, so they
  have no screws.

- The ~69 small sleeves, washers and spacers (Onshape parts named `1 (n)`) and the HS50 brake
  resistor were exported at their own origin rather than their place in the assembly, so they are
  left out. A single-file STEP export of the whole assembly would keep their positions.
- The bearings are drawn procedurally (`src/actuator/bearing.ts`) from their catalogue sizes: the 61812
  output bearing replaces the plain ring that stood in for it in the CAD, and the seven MR105ZZ
  (5 × 10 × 4) per stage, which were among the unplaced parts, sit where the bores and pins say:
  two in each planet, flush with its faces, and one in the sun gear on the carrier's centre pin.

## Blender renders

`actuator/blender/` renders Cycles stills of the actuator (assembled, exploded, quarter section and
a gearbox close-up) from the viewer's own composed scene. `actuator/blender/render.sh` regenerates
them; see `actuator/blender/README.md`.
