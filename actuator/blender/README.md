# Blender renders

Cycles stills of the actuator, built from the same code as the web viewer so the two can be
compared: `renders/hero.png`, `exploded.png`, `section.png` (quarter cut) and `closeup.png`
(the gearbox through the cut).

## Regenerating

```sh
actuator/blender/render.sh                          # export, then render all four shots (about 4 min)
actuator/blender/render.sh section closeup          # only some shots
actuator/blender/render.sh hero --samples 64 --scale 50   # quick preview
```

It needs the pipeline's meshes and venv (`actuator/.pipeline-work/`, from `actuator/pipeline/run.sh`), Node,
`npm install` at the site's root, and Blender 5.2 on the `PATH` (or set `BLENDER`). Renders use the Metal GPU.
Each shot is rendered from a fresh scene, and that scene is saved to `build/<shot>.blend`, so
it can be opened to tweak and re-render by hand.

## How it works

1. **`export.sh`** rebuilds the parts at full precision with `actuator/pipeline/build_meshes.py` (the
   viewer's `parts.glb` is quantised to 16 bits, which bands in close-up highlights), then runs
   `export_scene.ts` in Node, bundled with the project's rolldown. That script builds the
   viewer's own `Actuator` (`src/actuator/actuator.ts`), so the procedural bearings, screws and inserts
   and the posing come from the app, and writes `build/actuator.glb`: every visible mesh baked
   in world space, in metres, at one stage and a fixed motor angle. Each node's glTF extras
   hold the part name, kind (CAD part, bearing, screw, insert), subsystem, the viewer's
   colour, roughness and metalness, and how far the part moves at full explode.
   `node_file_reader.ts` is a small FileReader stand-in that three's GLTFExporter needs in Node.
2. **`render.py`** (run by Blender) sets up a shot and renders it:
   - `actuator.py` imports the glTF and welds each part into a closed solid, keeping the CAD
     normals as custom normals. It also explodes and turns the assembly.
   - `materials.py` picks each part's finish from the extras and builds the Cycles materials:
     matte PLA with faint 0.2 mm layer lines, anodised gold rotor (with circular brushing),
     enamelled copper windings, epoxy-coated stator and magnets, bearing steel, stainless
     screws, brass inserts, plain plastic for the electronics, and the hatched cut-face
     material.
   - `section.py` removes a 90° wedge from every part it reaches with a boolean modifier. The
     cut faces take the cutter's material: the part's colour hatched at the part's own angle,
     as in the viewer.
   - `studio.py` holds the render settings (Cycles on Metal, 1920 × 1200, 512 adaptive samples,
     denoised, AgX), a dark world, four softboxes placed relative to the camera, a dark floor
     sweep and the camera framing.
   - `shots.py` defines the four shots: camera direction, lens, explode, cut, framing and
     depth of field. Add a shot there to render a new view.

## Known limits

- Only one gearbox stage is exported; the viewer can stack up to four.
- `Stator (2)` is not a closed mesh (thousands of open edges), so its cut uses the slower
  hole-tolerant Exact boolean solver; every other part uses the Manifold solver.
- The 69 small sleeves, washers and spacers missing from the viewer are missing here too (see
  the main README's known gaps).
