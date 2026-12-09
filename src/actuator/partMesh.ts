import { Box3, type BufferGeometry, Color, InstancedMesh, type Material, type Matrix4, Mesh, type MeshStandardMaterial, Vector3 } from 'three';
import { CAP_LAYER, setDepthOrder, type CadMaterials } from './cadMaterial.ts';

// Setting up a CAD part's mesh for the viewers: its shadow, dissolve, depth order and cut face.
// Shared by the actuator and the machine viewer (src/machine).

/**
 * Readies `mesh` (drawn with `materials.surface`, placed by `placement` inside its body) to cast
 * and catch shadows, dissolve with even-sized noise and order its depth by its volume, and adds its
 * cut-face twin, which it returns.
 */
export function dressPart(mesh: Mesh, materials: CadMaterials, placement: Matrix4): Mesh {
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.customDepthMaterial = materials.depth;
  // The dissolve's noise runs in the mesh's own units; quantised meshes are scaled up to mm.
  materials.uniforms.uDissolveScale.value *= placement.getMaxScaleOnAxis() * mesh.matrix.getMaxScaleOnAxis();
  setDepthOrder(materials, Math.log2(Math.max(1, meshVolume(mesh.geometry) * Math.abs(placement.determinant()))));
  const cap = cutFace(mesh, materials.cap);
  mesh.add(cap);
  return cap;
}

/** Bounds of a mesh in its own space (all instances, for an instanced one). */
export function localBounds(mesh: Mesh): Box3 {
  if (mesh instanceof InstancedMesh) {
    if (!mesh.boundingBox) mesh.computeBoundingBox();
    return mesh.boundingBox!;
  }
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
}

/** A part's cut face: its back faces again, with the cap material, on the cap layer (see Stage). */
function cutFace(mesh: Mesh, material: Material): Mesh {
  let cap: Mesh;
  if (mesh instanceof InstancedMesh) {
    const instanced = new InstancedMesh(mesh.geometry, material, mesh.count);
    instanced.instanceMatrix = mesh.instanceMatrix;
    cap = instanced;
  } else {
    cap = new Mesh(mesh.geometry, material);
  }
  cap.receiveShadow = true;
  cap.layers.set(CAP_LAYER);
  return cap;
}

const volumes = new WeakMap<BufferGeometry, number>();

/** Volume enclosed by a closed mesh (in its own units), from the signed volumes of its triangles. */
function meshVolume(geometry: BufferGeometry): number {
  let volume = volumes.get(geometry);
  if (volume !== undefined) return volume;
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const vertex = (i: number) => (index ? index.getX(i) : i);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  volume = 0;
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, vertex(i));
    b.fromBufferAttribute(position, vertex(i + 1));
    c.fromBufferAttribute(position, vertex(i + 2));
    volume += a.dot(b.cross(c)) / 6;
  }
  volume = Math.abs(volume);
  volumes.set(geometry, volume);
  return volume;
}

/** parts.glb carries each part's Onshape colour (sRGB) as a uniform vertex colour. */
export function readPartColour(mesh: Mesh): Color {
  const c = mesh.geometry.getAttribute('color');
  if (!c) return (mesh.material as MeshStandardMaterial).color.clone();
  return new Color(c.getX(0), c.getY(0), c.getZ(0)).convertSRGBToLinear();
}
