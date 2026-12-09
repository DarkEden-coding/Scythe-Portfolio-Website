# Robotic arm data

The arm viewer (`projects/arm/`, code in `src/machine/`) draws `public/arm/parts.glb` and moves it
with `public/arm/machine.json`: the arm's bodies and joints, joint limits, part groups, explode
offsets, how the gears and motor rotors turn, the chain and the belt, measured facts and the tool
point used for IK.

## Rebuilding the data

Both files are generated from one Onshape STEP export of the whole arm assembly, with the parts
placed (a per-part export loses the placements: every copy of a part comes out at its own origin).

```sh
arm/pipeline/run.sh "Full Arm.step"
```

It needs `uv` and Node, and keeps its working files in `arm/.pipeline-work/`. The steps:

1. `survey.py` measures every placed part: bounding box, volume, centre of mass, and each
   cylindrical face's axis, radius and extent.
2. `tessellate.py` meshes each distinct part shape once, with the printer pipeline's assembly
   walker (`printer/pipeline/xcaf.py`) for names, colours and placements and the actuator
   pipeline's meshing. Parts are meshed within 0.15 mm, coarser than the actuator since the arm is
   seen from further away; the small bought-in parts (the gearboxes' MR105 bearings, the ODrive
   boards, brake resistors and steppers) more coarsely still. The STEP export keeps every part's
   colour, so the Parasolid export isn't needed.
3. `build.py` works out the joints and bodies (below), packs the parts into `parts.glb`, one node
   per part, and writes `machine.json`, with the turning parts and the chain and belt from
   `motion.py`. The GLB is meshopt-compressed with 16-bit positions and normals, to about 7 MB.
4. `check_motion.py` checks the turning parts against the CAD (below).

The GLB is in millimetres, Y up, with the base on y = 0 and its yaw axis through x = z = 0. It is
turned about that axis so the arm reaches along +X and the shoulder and elbow axes lie along Z.

## How the joints were found

The arm has five joints. Each axis is fitted to the bearings the joint turns on: their cylindrical
faces give the direction, and their centres of mass lie on the axis.

| Joint | Bearings | Drive |
| --- | --- | --- |
| Base yaw | two 70 × 95 mm thrust rings and a 61812 round the turret shaft | Base actuator, which rides on the turret and walks a 40-tooth spur gear round the base's fixed 80-tooth ring: 25.5 × 2 = 51:1 |
| Shoulder | two 61809-size bearings either side of the shoulder | Shoulder actuator, coaxial (0.12 mm off), its end connector bolted to the upper arm: 25.5:1 |
| Elbow | two 61806-size bearings on the elbow pin | Elbow actuator, on the upper arm, by #25 chain, 15-tooth sprocket to 15-tooth: 25.5:1 |
| Wrist roll | two 6702-size bearings along the forearm | NEMA 17 on the wrist, 20-tooth pinion round an 80-tooth gear on the forearm: 4:1 |
| Wrist pitch | two 6702-size bearings across the wrist | NEMA 17 on the wrist, GT2 belt, 17-tooth pulley to 34-tooth: 2:1 |

Each actuator has two 5.05:1 planetary stages, 25.5:1: each a 19-tooth sun, three 29-tooth planets
and a fixed 77-tooth ring. Tooth counts are the number of identical tooth-tip or roller-seat faces on
each gear, sprocket and pulley.

Which body each part belongs to (`parts.py`) follows the bolts: parts that share a bolt axis are
fastened together. Each actuator goes with the link it is mounted on. The shoulder actuator is on
its joint's axis, so its output (the end connector, the carrier pair next to it and that stage's
planets) goes with the next link; the base and elbow actuators are off their joints' axes, so their
outputs stay with the housing and turn about the actuator's axis. The joints' bearings and the
gears that turn with a joint stay on one side of it.

Joint limits come from turning each joint on its own, the others at home, until its parts touch
parts it doesn't move, or its own link touches the floor (`limits.py`, a point-sample check). The
gears and bearings that turn with the joint are left out of the check. The base and wrist roll turn
all the way round; the others are capped at 150° either way.

The tool point is the far end of the wrist's pointer rod, from the wrist centre, where the roll and
pitch axes cross.

## How the gears turn

Each turning part has `turns` in `machine.json`: rotations about its axis at home, by a fixed
ratio of a joint's angle, on top of its body's pose (`motion.py`). Inside each actuator, relative to
its housing and per turn of the output:

| Parts | Turns |
| --- | --- |
| Rotor, magnet holder, motor adapter, first sun | 25.5 |
| First carrier pair, second sun | 5.05 |
| First stage's planets | orbit 5.05, and spin on their pins −77/29 × 5.05 = −13.4 |
| Second carrier pair, end connector | 1 |
| Second stage's planets | orbit 1, spin −2.66 |

Each gear's small bearings turn with it. The housing, stator, ring segments, end cap and ODrive
stay still. The two stages' axes are 0.25 mm apart in the CAD, each exact on its own, so each part
turns about the axis of the sun nearest it.

The outputs turn 2 times the base yaw (the 40-tooth spur walks round the outside of the base's
80-tooth ring, which turns backwards relative to the turret), once per shoulder turn, and once per
elbow turn (15 teeth to 15). The base motor turns 51 times per yaw turn and the shoulder and elbow
motors 25.5 times. The wrist roll pinion turns 4 times the roll and the stepper's belt pulley twice
the pitch. The steppers have no separate shaft part, so they don't turn.

The chain and the belt aren't in the CAD. `machine.json` has them as `loops` the viewer draws:
the #25 chain round the two 15-tooth sprockets (pitch radius 15.27 mm, which is where the sprockets'
roller seats are), and a 9 mm GT2 belt round the 17- and 34-tooth pulleys (5.41 and 10.82 mm).
Each is in the plane of its sprockets' or pulleys' teeth, held by the link both axes are fixed in
(the upper arm, the wrist), and runs at the driven member's pitch radius times the joint's rate.
The belt's width is a guess from the pulleys' 10 mm teeth.

`check_motion.py` places every part as the viewer does and moves each joint a little, at home and
at a random pose. It checks that at every gear mesh the pitch point moves the same on both gears
(planets against their sun and ring included), that the chain and belt move with each sprocket and
pulley where they wrap it, that the parts bolted together turn together, and the ratios above.
`build.py` writes the meshes, loop stops and ratios it checks, from the CAD's geometry alone, to
`.pipeline-work/contacts.json`.

## Known gaps

- The ring of balls in the base's 61812 bearing is left out: it is hidden between the bearing's
  rings and shields, and its spheres trip the meshing's re-triangulation fallback, which would make
  it a tenth of the model.
- The limits don't account for the chain, the belt or cables, and a joint's limits are found with
  the others at home.

## The drawing demo's cat

`src/machine/cat.json` is the pen strokes for the drawing demo, traced by
`scripts/traceDrawing.mjs` from [Art Nouveau stretching cat](https://commons.wikimedia.org/wiki/File:Art_Nouveau_stretching_cat.svg)
(Wikimedia Commons, public domain): each filled line thinned to its centre line, followed into a
stroke, simplified to within 0.25 mm and ordered to keep pen-up travel short.

    node scripts/traceDrawing.mjs "Art Nouveau stretching cat.svg" src/machine/cat.json 240
