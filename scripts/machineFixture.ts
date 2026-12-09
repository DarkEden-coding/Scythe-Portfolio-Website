// Writes a box model of a fixture machine (src/machine/fixtures.ts) for trying the machine viewer
// without the real data: a parts.gltf, one box per body, and its machine.json.
// Usage: node scripts/machineFixture.ts <arm|printer> <out dir>, then open the page with
// ?data=/<out dir> in development, e.g. /projects/arm/?data=/node_modules/.cache/machine-fixtures/arm
// for out dir node_modules/.cache/machine-fixtures/arm.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { armManifest, printerManifest } from '../src/machine/fixtures.ts';

type Box = { min: [number, number, number]; max: [number, number, number]; colour: [number, number, number] };

const ARM: Record<string, Box> = {
  base: { min: [-80, 0, -80], max: [80, 20, 80], colour: [0.15, 0.15, 0.16] },
  turret: { min: [-40, 20, -40], max: [40, 100, 40], colour: [0.8, 0.1, 0.1] },
  upper: { min: [-22, 100, -22], max: [22, 300, 22], colour: [0.85, 0.85, 0.83] },
  fore: { min: [-18, 300, -18], max: [18, 500, 18], colour: [0.85, 0.85, 0.83] },
  wrist: { min: [-16, 500, -16], max: [16, 550, 16], colour: [0.8, 0.1, 0.1] },
  tool: { min: [-25, 550, -10], max: [25, 600, 10], colour: [0.2, 0.2, 0.22] },
};

const PRINTER: Record<string, Box> = {
  frame: { min: [-160, 0, -160], max: [160, 20, 160], colour: [0.6, 0.62, 0.65] },
  bed: { min: [-110, 20, -110], max: [110, 30, 110], colour: [0.1, 0.1, 0.1] },
  gantry: { min: [-150, 110, -15], max: [150, 140, 15], colour: [0.6, 0.62, 0.65] },
  carriage: { min: [-25, 80, -20], max: [25, 150, 20], colour: [0.8, 0.1, 0.1] },
};

const [kind, out] = process.argv.slice(2);
if (!(kind === 'arm' || kind === 'printer') || !out) throw new Error('usage: node scripts/machineFixture.ts <arm|printer> <out dir>');
const manifest = kind === 'arm' ? armManifest(5) : printerManifest();
const boxes = kind === 'arm' ? ARM : PRINTER;

// One box mesh per part, with flat normals: 24 vertices, 36 indices.
const positions: number[] = [];
const normals: number[] = [];
const indices: number[] = [];
const meshes: object[] = [];
const nodes: object[] = [];
const materials: object[] = [];
const accessors: object[] = [];
const parts = Object.keys(manifest.parts);
for (const name of parts) {
  const { min, max, colour } = boxes[name];
  const firstVertex = positions.length / 3;
  const firstIndex = indices.length;
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [-1, 1]) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      // Indices count from the part's own first vertex (its accessors start there).
      const base = positions.length / 3 - firstVertex;
      for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const p = [0, 0, 0];
        p[axis] = side > 0 ? max[axis] : min[axis];
        p[u] = a ? max[u] : min[u];
        p[v] = b ? max[v] : min[v];
        positions.push(...p);
        const n = [0, 0, 0];
        n[axis] = side;
        normals.push(...n);
      }
      // Counter-clockwise seen from outside.
      if (side > 0) indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  const vertexCount = positions.length / 3 - firstVertex;
  const k = accessors.length;
  accessors.push(
    { bufferView: 0, byteOffset: firstVertex * 12, componentType: 5126, count: vertexCount, type: 'VEC3', min, max },
    { bufferView: 1, byteOffset: firstVertex * 12, componentType: 5126, count: vertexCount, type: 'VEC3' },
    { bufferView: 2, byteOffset: firstIndex * 4, componentType: 5125, count: 36, type: 'SCALAR' },
  );
  materials.push({ pbrMetallicRoughness: { baseColorFactor: [...colour, 1], metallicFactor: 0, roughnessFactor: 0.5 } });
  meshes.push({ primitives: [{ attributes: { POSITION: k, NORMAL: k + 1 }, indices: k + 2, material: materials.length - 1 }] });
  nodes.push({ name, mesh: meshes.length - 1 });
}

const buffer = Buffer.concat([
  Buffer.from(new Float32Array(positions).buffer),
  Buffer.from(new Float32Array(normals).buffer),
  Buffer.from(new Uint32Array(indices).buffer),
]);
const gltf = {
  asset: { version: '2.0', generator: 'scripts/machineFixture.ts' },
  scene: 0,
  scenes: [{ nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes,
  materials,
  accessors,
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positions.length * 4, target: 34962 },
    { buffer: 0, byteOffset: positions.length * 4, byteLength: normals.length * 4, target: 34962 },
    { buffer: 0, byteOffset: positions.length * 8, byteLength: indices.length * 4, target: 34963 },
  ],
  buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }],
};
mkdirSync(out, { recursive: true });
// The viewer loads parts.glb; GLTFLoader takes JSON glTF under that name just the same.
writeFileSync(join(out, 'parts.glb'), JSON.stringify(gltf));
writeFileSync(join(out, 'machine.json'), JSON.stringify(manifest, null, 2));
console.log(`${kind} fixture: ${parts.length} parts -> ${out}`);
