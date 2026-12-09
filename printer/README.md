# 3D printer data

`public/printer/parts.glb` and `public/printer/machine.json` are generated from the Onshape STEP export of
the whole printer (one AP242 file, "Full Assembly.step").

```sh
printer/pipeline/run.sh "Full Assembly.step"
```

It needs `uv` and Node, and keeps its working files in `printer/.pipeline-work/`. The steps:

1. `tessellate.py` reads the STEP with OpenCascade's XCAF reader (`xcaf.py`), walks the assembly tree for
   part names, colours and placements, and meshes each distinct part shape once. The meshing is the
   actuator pipeline's (`actuator/pipeline/tessellate.py`, loaded without running that script): exact
   surface normals, and faces OpenCascade meshes wrongly are triangulated again. Linear deflection scales
   with part size, up to 0.15 mm on the frame extrusions. Electronics models colour individual faces, so
   colours are kept per face.
2. `build.py` turns the parts into viewer nodes (`parts.py`), measures how far each axis can travel
   (`kinematics.py`), describes the belts and the turning parts (`drives.py`), and writes the GLB and
   `machine.json`. The GLB is in millimetres with Y up, the
   bottom of the frame at y = 0, the frame centred on x and z, and the front facing +z. It is then
   meshopt-compressed like the actuator's.
3. `check_belts.py` checks the belts in `machine.json` over the whole X/Y travel (see Belts) and fails
   the run if they don't hold.

## Parts

The export has 2,646 placed solids, most of them on the toolhead PCB. `parts.py` merges the PCB and its
components into one node, and does the same for each endstop board, each MGN12H carriage, each Z motor,
the extruder motor's laminations, the blower fans, the MR148ZZ bearing, the Bowden coupler, and the GT2
pulleys with their grub screws. Silkscreen logo solids and electronic components shorter than 1.2 mm are
dropped. That leaves 160 nodes. Repeated parts get a suffix saying where they are, such as
"Linear Rod (front left)".

## Motion

The printer is CoreXY: both X/Y motors are fixed at the back corners, and the gantry ends and front
corners carry belt rollers. The gantry (body `y`) slides along Y on two MGN12 rails on the frame, and the
toolhead (body `x`) slides along X on a rail on the gantry. The bed (body `z`) rides on four rods and is
lifted by two lead screws, each driven by a pancake motor at the bottom of the frame.

Home is the pose in the CAD. Travel limits come from sliding each body's meshes along its axis until
they touch a part that doesn't move with it, from the carriages reaching their rail ends, and for X from
the toolhead's stop arm reaching the X endstop. The joints are then limited to where the nozzle stays
over the bed sheet. The script prints which parts set each limit.

Two things in the CAD don't line up with this. The lead screws are modelled 250 mm long and end inside the
nuts at the home pose, but the bed has to rise another 55 mm to reach the nozzle, so at the top of Z the
nuts sit above the screws. And the tops of the Z rods stand above the bed. At some Y positions they meet
the fan ducts near the left and right ends of X. The X limits don't account for that.

## Belts

The two GT2 belts aren't in the CAD. `machine.json` describes each by its path (`loops`): the
pulleys and rollers it wraps, which body each rides on, its pitch radius and which way the belt goes
round it, from a clamp on the toolhead to a clamp on its other side. The viewer works out the
straight runs and arcs from the bodies' poses every frame (`src/machine/loops.ts`).

`drives.py` finds them from the parts. The GT2 pulleys have 20 teeth (counted round the toothed
band's end face), so a 6.37 mm pitch radius. The belt rollers are all one part: a 12 mm running
surface between 18 mm flanges, 6.5 mm apart, so the belts are 6 mm wide. Belt teeth on a roller put
the pitch line 0.254 mm out from its surface (6.25 mm), as on a pulley's tips. The belt's back on a
roller puts it 0.38 mm out (6.38 mm): a GT2 belt is 1.38 mm thick with 0.75 mm teeth, and its pitch
line is 0.254 mm out from the tooth lands.

The rollers sit on two planes, 8.5 mm apart, with one belt on each. Each plane is through the middle
of its rollers. The right motor's pulley is 8.5 mm lower than the left's, so it drives the lower belt
(y = 423.05) and the left motor drives the upper belt (y = 431.55). Each belt leaves its motor along
the outside of the frame to the front corner rollers (stacked two to a corner, one per plane). It
crosses the front and comes back along the other side to the gantry's front roller there, which
turns it in to the toolhead. From the other side of its motor, it goes forward to the gantry's back
roller on the motor's side, which turns it in to the toolhead from the other side. So the belts are
mirror images that cross in plan. The belt's teeth run on the motor pulleys, the corner rollers and
the gantry's front rollers. Its back runs on the gantry's back rollers. Each clamp is where the run
from its roller, along X, first meets the toolhead's outline. The CAD has no belt clamps.

The pulleys (with their grub screws), the rollers and the lead screws with their couplers get
`turns`: angles about their vertical axes, linear in the joint values. For a pulley or roller, a
point of belt stays the same distance from the first clamp. Holding that where the belt meets the
pulley gives its turn as the belt moves past it, over the pitch radius. That is fitted over the X/Y
travel. It is linear to within 0.003 mm of belt, from the slight slant of the runs from the motors
to the gantry's back rollers. The motors come out as (−ΔX − ΔY)/r for the right one and
(−ΔX + ΔY)/r for the left. The lead screws are 4-start and right-handed with a 10 mm lead. That's
measured from the thread: its cross-section turns 36° per mm of height. They turn 2π per 10 mm of the
bed's travel.

`check_belts.py` computes each belt's path the way the viewer does over a 25 × 25 grid of X/Y
positions. It checks that each belt's length stays the same (both ends are clamped to the toolhead).
It currently varies by under 0.006 mm on a 1418 mm belt. It checks that no run passes through a
circle on its own plane that it doesn't wrap (the closest is 13 mm). And it checks that each turning
part's surface keeps pace with the belt where they meet (slip under 0.0002 mm per mm of travel).
The Z motors' rotors are part of the merged Z motor nodes and don't turn. The X/Y motors are single
solids (shaft included), so they don't either.

## The demo print

`public/printer/benchy.json` is the toolpath the viewer's demo prints: [#3DBenchy](https://www.3dbenchy.com/license/)
by Creative Tools (CC0 1.0), `Single-part/3DBenchy.stl` from its [repository](https://github.com/CreativeTools/3DBenchy),
sliced by `scripts/sliceModel.mjs` into 0.75 mm layers of 0.9 mm lines (perimeters, two layers of
solid skin at floors and roofs, 6 mm diagonal infill elsewhere). Coarse, so the whole boat prints
in about three and a half minutes at the demo's speeds.

    node scripts/sliceModel.mjs 3DBenchy.stl public/printer/benchy.json 0.75

The lead screws in the CAD stop short of the bearings at the top of the frame that carry them;
the viewer draws them stretched up to 380 mm (see `stretchedUp` in `src/machine/looks.ts`).
