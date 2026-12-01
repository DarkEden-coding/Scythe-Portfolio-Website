// Export the viewer's composed actuator (CAD parts plus the procedural bearings, screws and
// inserts) as a plain glTF for Blender. Runs in Node: blender/export.sh bundles it with rolldown.
//
// usage: node export_scene.mjs <parts.glb> <out.glb>
//
// Every mesh is baked into world space in metres (Blender's unit), assembled, with float
// positions and normals and no instancing, so Blender's importer needs no extensions. Each
// node's glTF extras carry what the Blender scripts need to pick its finish and explode it:
// part name, kind, subsystem, the viewer's colour/roughness/metalness and the exploded offset.

import { readFile, writeFile } from 'node:fs/promises';
import {
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Scene,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Actuator } from '../../src/actuator/actuator.ts';
import type { Placement } from '../../src/actuator/assembly.ts';
import { trainAngles } from '../../src/actuator/kinematics.ts';
import { Section } from '../../src/actuator/section.ts';
import { MAX_STAGES, STAGE_TURN, capTurn, outputTurn } from '../../src/actuator/stacking.ts';
import './node_file_reader.ts';

const MM_TO_M = 0.001;
/** Motor angle of the exported pose (radians); any angle gives a valid mesh of the gears. */
const MOTOR_ANGLE = 0.35;
const STAGES = 1;

/** What the Actuator keeps per placed object. It is private there; read it, don't change it. */
interface PlacedView {
  part: Placement & { name?: string; printed?: boolean; type?: string; inner?: string; kind?: string; length?: number };
  object: Object3D;
  /** Set on bearing cages (balls and cage). */
  cage?: unknown;
}

const materials = new Map<string, MeshStandardMaterial>();

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: export_scene.mjs <parts.glb> <out.glb>');

const file = await readFile(input);
const cad = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
const actuator = new Actuator(cad, new Section());

const assembled = pose(0);
const exploded = pose(1);

const scene = new Scene();
const counts = new Map<string, number>();
for (const [mesh, matrix] of assembled) {
  const placed = owner(mesh);
  const extras = describe(placed, mesh);
  const n = (counts.get(extras.label) ?? 0) + 1;
  counts.set(extras.label, n);
  // The explode only slides parts along the axis, so it is stored as an offset.
  const offset = new Vector3().setFromMatrixPosition(exploded.get(mesh)!).sub(new Vector3().setFromMatrixPosition(matrix));
  const out = new Mesh(bake(mesh, matrix), standard(mesh.material as MeshStandardMaterial));
  out.name = n === 1 ? extras.label : `${extras.label} ${n}`;
  out.userData = { ...extras, explode: offset.multiplyScalar(MM_TO_M).toArray() };
  scene.add(out);
}

const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
await writeFile(output, Buffer.from(glb));
console.log(`${scene.children.length} meshes -> ${output} (${(glb.byteLength / 1e6).toFixed(1)} MB)`);

/** World matrix of every visible surface mesh (not the cut-face twins) at an explode amount. */
function pose(explode: number): Map<Mesh, Matrix4> {
  const angles = trainAngles({ motor: MOTOR_ANGLE, stageCount: MAX_STAGES, ringTurn: STAGE_TURN, cap: capTurn(STAGES) });
  angles.output = outputTurn(angles.stages.map((s) => s.carrier), STAGES);
  actuator.update(angles, explode, STAGES, new Vector3(1, 0, 0));
  actuator.root.updateMatrixWorld(true);
  const meshes = new Map<Mesh, Matrix4>();
  actuator.root.traverseVisible((o) => {
    // Cut-face twins live only on the cap layer.
    if (o instanceof Mesh && o.layers.isEnabled(0)) meshes.set(o, o.matrixWorld.clone());
  });
  return meshes;
}

function owner(mesh: Mesh): PlacedView {
  const placed = (actuator as unknown as { placed: PlacedView[] }).placed;
  for (let o: Object3D | null = mesh; o; o = o.parent) {
    const found = placed.find((p) => p.object === o);
    if (found) return found;
  }
  throw new Error('Mesh without a placed part');
}

function describe({ part, cage }: PlacedView, mesh: Mesh) {
  const material = mesh.material as MeshStandardMaterial;
  const kind = part.name ? 'cad' : part.type ? 'bearing' : (part.kind ?? 'unknown');
  const bearingPiece = cage ? 'cage' : part.body === part.inner ? 'inner' : 'outer';
  const label =
    kind === 'cad' ? part.name! : kind === 'bearing' ? `Bearing ${part.type} ${bearingPiece}` : `M3 ${kind} ${part.length} mm`;
  return {
    label,
    kind,
    part: part.name ?? part.type ?? kind,
    printed: part.printed ?? false,
    subsystem: part.subsystem,
    body: part.body,
    // The viewer's look, for reference and as the fallback finish (colour is linear RGB).
    colour: material.color.toArray(),
    roughness: material.roughness,
    metalness: material.metalness,
  };
}

/** The mesh in world space, in metres: float positions and normals, instances merged. */
function bake(mesh: Mesh, world: Matrix4): BufferGeometry {
  const instances: Matrix4[] = [];
  if (mesh instanceof InstancedMesh) {
    for (let i = 0; i < mesh.count; i++) {
      const m = new Matrix4();
      mesh.getMatrixAt(i, m);
      instances.push(m.premultiply(world));
    }
  } else {
    instances.push(world);
  }
  const scale = new Matrix4().makeScale(MM_TO_M, MM_TO_M, MM_TO_M);
  const parts = instances.map((m) => transformed(mesh.geometry, m.clone().premultiply(scale)));
  return parts.length === 1 ? parts[0] : mergeGeometries(parts)!;
}

function transformed(source: BufferGeometry, matrix: Matrix4): BufferGeometry {
  const geometry = new BufferGeometry();
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const normalMatrix = new Matrix3().getNormalMatrix(matrix);
  const p = new Float32Array(position.count * 3);
  const n = new Float32Array(position.count * 3);
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    // getX/Y/Z dequantise normalised integer attributes.
    v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(p, i * 3);
    if (normal) v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize().toArray(n, i * 3);
  }
  geometry.setAttribute('position', new BufferAttribute(p, 3));
  if (normal) geometry.setAttribute('normal', new BufferAttribute(n, 3));
  const index = source.getIndex();
  if (index) geometry.setIndex(new BufferAttribute(Uint32Array.from(index.array), 1));
  if (!normal) geometry.computeVertexNormals();
  return geometry;
}

/** A plain standard material with the viewer's values, shared between parts that match. */
function standard(source: MeshStandardMaterial): MeshStandardMaterial {
  const key = `${source.color.getHexString()}-${source.roughness}-${source.metalness}`;
  let material = materials.get(key);
  if (!material) {
    material = new MeshStandardMaterial({ color: source.color, roughness: source.roughness, metalness: source.metalness });
    material.name = key;
    materials.set(key, material);
  }
  return material;
}
