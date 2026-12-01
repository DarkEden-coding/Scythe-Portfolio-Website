import { BufferAttribute, BufferGeometry, Color, DataTexture, FloatType, Matrix4, Mesh, RGBAFormat, Sphere, Vector3 } from 'three';
import {
  createBeadMaterial,
  POINTS_TEXTURE_WIDTH,
  VERTICES_PER_SEGMENT,
  type BeadPartUniforms,
  type BeadSharedUniforms,
} from './beadMaterial.ts';

// Toolpaths come from pipeline/gcode2bin.py: one record per G-code point, 8 bytes each.
// "shell" holds the features you can see from outside (outer walls, top and bottom skins,
// bridges); "core" holds inner walls and infill, which only show in a section cut.

const RECORD_BYTES = 8;
/** Camera layer holding the depth-only twins of every bead mesh. */
export const BEAD_DEPTH_LAYER = 1;
const XY_UNIT = 0.005;
const Z_UNIT = 0.001;

interface ToolpathFile {
  file: string;
  points: number;
}

export interface ToolpathEntry {
  slug: string;
  colour: [number, number, number];
  /** Column-major 4x4 from print coordinates to assembly coordinates. */
  matrix: number[];
  /** Printed height in mm. */
  height: number;
  shell: ToolpathFile;
  core: ToolpathFile;
}

export interface PrintedPart {
  name: string;
  height: number;
  placement: Matrix4;
  uniforms: BeadPartUniforms;
  shell: Mesh;
  core: Mesh;
  /** Toolpath segments in both meshes. */
  segments: number;
}

/** Unpack records into float4s: x, y, z (mm) and width/meta packed into one exact float. */
export function decodeRecords(buffer: ArrayBuffer): Float32Array {
  const count = buffer.byteLength / RECORD_BYTES;
  const view = new DataView(buffer);
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = i * RECORD_BYTES;
    out[i * 4] = view.getInt16(o, true) * XY_UNIT;
    out[i * 4 + 1] = view.getInt16(o + 2, true) * XY_UNIT;
    out[i * 4 + 2] = view.getUint16(o + 4, true) * Z_UNIT;
    out[i * 4 + 3] = view.getUint8(o + 6) + 256 * view.getUint8(o + 7);
  }
  return out;
}


// Bead quads are generated from gl_VertexID, so the only vertex attribute is a placeholder that
// sets the draw count. One shared buffer, sized for the largest part, serves every mesh.
let placeholder = new BufferAttribute(new Uint8Array(0), 1);
function placeholderFor(vertices: number): BufferAttribute {
  if (placeholder.count < vertices) placeholder = new BufferAttribute(new Uint8Array(vertices), 1);
  return placeholder;
}

function pointsTexture(points: Float32Array): DataTexture {
  const count = points.length / 4;
  const rows = Math.max(1, Math.ceil(count / POINTS_TEXTURE_WIDTH));
  const data = new Float32Array(POINTS_TEXTURE_WIDTH * rows * 4);
  data.set(points);
  const texture = new DataTexture(data, POINTS_TEXTURE_WIDTH, rows, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  return texture;
}

function beadMesh(
  points: Float32Array,
  colour: Color,
  shared: BeadSharedUniforms,
  part: BeadPartUniforms,
  interior: boolean,
): Mesh {
  const segments = Math.max(0, points.length / 4 - 1);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', placeholderFor(segments * VERTICES_PER_SEGMENT));
  geometry.setDrawRange(0, segments * VERTICES_PER_SEGMENT);
  geometry.boundingSphere = new Sphere(new Vector3(), 200); // real extent comes from the shader
  const texture = pointsTexture(points);
  const mesh = new Mesh(geometry, createBeadMaterial(colour, shared, part, texture, interior));
  mesh.frustumCulled = false; // the placeholder geometry has no meaningful bounds
  mesh.matrixAutoUpdate = false;
  // Twin drawn only in the depth pre-pass (layer BEAD_DEPTH_LAYER); it follows the mesh as a child.
  const depthTwin = new Mesh(geometry, createBeadMaterial(colour, shared, part, texture, interior, true));
  depthTwin.frustumCulled = false;
  depthTwin.layers.set(BEAD_DEPTH_LAYER);
  mesh.add(depthTwin);
  return mesh;
}

async function fetchBuffer(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not load ${url}: ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out.buffer;
}

export async function loadPrintedParts(
  baseUrl: string,
  shared: BeadSharedUniforms,
  onBytes: (n: number) => void,
): Promise<PrintedPart[]> {
  const index: Record<string, ToolpathEntry> = await (await fetch(`${baseUrl}/toolpaths.json`)).json();
  return Promise.all(
    Object.entries(index).map(async ([name, entry]) => {
      const [shell, core] = await Promise.all(
        [entry.shell, entry.core].map((f) => fetchBuffer(`${baseUrl}/${f.file}`, onBytes).then(decodeRecords)),
      );
      const colour = new Color(...entry.colour).convertSRGBToLinear();
      const uniforms: BeadPartUniforms = { uProgressZ: { value: 1e6 }, uHighlight: { value: 0 } };
      return {
        name,
        height: entry.height,
        placement: new Matrix4().fromArray(entry.matrix),
        uniforms,
        shell: beadMesh(shell, colour, shared, uniforms, false),
        core: beadMesh(core, colour, shared, uniforms, true),
        segments: entry.shell.points + entry.core.points,
      };
    }),
  );
}

/** Total bytes of toolpath data listed in the index, for the loading bar. */
export async function toolpathBytes(baseUrl: string): Promise<number> {
  const index: Record<string, ToolpathEntry> = await (await fetch(`${baseUrl}/toolpaths.json`)).json();
  return Object.values(index).reduce((sum, e) => sum + (e.shell.points + e.core.points) * RECORD_BYTES, 0);
}
