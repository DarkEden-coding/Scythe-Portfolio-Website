// Draws the name as voxels (see voxelName.ts): one instanced cube per voxel, grey in front, red at
// the sides, lit by the same sun as the cube. The shaders also fly the voxels in and break them up
// at each impact (nameDamage.ts), so a frame is a handful of uniforms whatever the voxel count.
//
// Each voxel knows its chunk (nameDamage.ts). An impact knocks off the chunks nearest it, which fly
// off whole, tumbling; round them the chunks stay but crack along their edges and dent in a little.

import { createProgram, type Program } from '../cube/gl.ts';
import { CHUNK_LIFE, CRACK_SPEED, MAX_IMPACTS } from './nameDamage.ts';

/** What one frame shows. Times are seconds. */
export interface NameFrame {
  yaw: number;
  pitch: number;
  built: number; // since the voxels started flying in
  impacts: Float32Array<ArrayBuffer>; // NameDamage.uniforms
  shake: number; // NameDamage.shake
  scale: [number, number]; // clip units per voxel, across and up
  shift: [number, number]; // where the name's middle is, in clip units
}

/** How long a voxel takes to fly into place, seconds. */
export const FLY_IN = 0.55;

const VS = /* glsl */ `#version 300 es
in vec3 aCorner;
in vec3 aNormal;
in vec4 aVoxel; // x, y, z, hash
in vec4 aChunk; // its chunk's middle x, y, random, and 1 on the chunk's edge
uniform mat3 uRot;
uniform vec2 uScale;
uniform vec2 uShift;
uniform float uDistance;
uniform float uBuilt;
uniform vec4 uImpacts[${MAX_IMPACTS}]; // x, y, seconds since (negative: none), radius
uniform float uShake;
uniform vec2 uSize;
out vec3 vNormal;
out vec3 vLocal;
flat out float vHash;
flat out float vFront;
flat out float vCrack; // how cracked its chunk's edge is here, 0..1
flat out float vHot; // the crack's glow, fading after the impact

vec3 spin(vec3 v, vec3 a, float t) {
  return v * cos(t) + cross(a, v) * sin(t) + a * dot(a, v) * (1.0 - cos(t));
}

void main() {
  vec3 corner = aCorner * 0.5;
  vec3 normal = aNormal;
  vec3 p = aVoxel.xyz;
  float h = aVoxel.w;
  float size = 1.0;

  vec2 centre = aChunk.xy;
  vec3 hc = vec3(aChunk.z, fract(aChunk.z * 7.31), fract(aChunk.z * 13.7));
  bool edge = aChunk.w > 0.5;

  // Which impact knocks the chunk off, if any; the others crack and dent it.
  float broken = -1.0; // seconds since it came away
  vec2 from = vec2(0.0);
  float crack = 0.0, since = 1e9, dent = 0.0;
  for (int i = 0; i < ${MAX_IMPACTS}; i++) {
    vec4 impact = uImpacts[i];
    if (impact.z < 0.0) continue;
    float d = length(centre - impact.xy);
    float wait = d * ${CRACK_SPEED.toFixed(4)};
    if (broken < 0.0 && d < impact.w * (0.75 + 0.5 * hc.x)) {
      broken = impact.z - wait;
      from = impact.xy;
      if (broken < 0.0) { crack = 1.0; since = min(since, impact.z); broken = -1.0; from = vec2(0.0); }
    } else if (impact.z > wait) {
      float near = 1.0 - d / (impact.w * 2.4);
      if (near > 0.0) {
        crack = max(crack, near);
        since = min(since, impact.z - wait);
        dent += near * 1.8;
      }
    }
  }

  // Flying in, from the left, each a little after the last, from above and in front.
  float a = clamp((uBuilt - (p.x / uSize.x + 0.5) * 0.9 - h * 0.35) / ${FLY_IN.toFixed(2)}, 0.0, 1.0);
  float e = 1.0 - pow(1.0 - a, 3.0);
  p += vec3(0.0, -(1.0 - e) * uSize.y * 0.4, -(1.0 - e) * uSize.x * 0.6);
  size *= step(0.001, a);

  if (broken >= 0.0) {
    // Off it goes, whole: out from the impact and towards the viewer, tumbling about its middle,
    // falling, and shrinking away at the end.
    vec2 away = centre - from;
    vec3 dir = normalize(vec3(away / (length(away) + 6.0), -0.8 - hc.z * 0.6) + (hc - 0.5) * 0.7);
    vec3 axis = normalize(hc - 0.5 + 1e-3);
    float angle = broken * (2.0 + 5.0 * hc.y);
    vec3 middle = vec3(centre, 0.0);
    p = middle + spin(p - middle, axis, angle) + dir * (25.0 + 45.0 * hc.y) * broken + vec3(0.0, 140.0 * broken * broken, 0.0);
    corner = spin(corner, axis, angle);
    normal = spin(normal, axis, angle);
    size *= 1.0 - smoothstep(0.7, ${CHUNK_LIFE.toFixed(2)}, broken + hc.z * 0.3);
  } else {
    p.z += dent; // pushed in round the impacts
  }
  p.z += uShake * 2.5; // the whole name knocked back

  vec3 c = uRot * (p + corner * size);
  float k = uDistance / (uDistance + c.z);
  gl_Position = vec4(uShift + vec2(c.x, -c.y) * uScale * k, c.z / (uDistance * 4.0), 1.0);
  if (size <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vNormal = uRot * normal;
  vLocal = aCorner;
  vHash = h;
  vFront = aCorner.z < -0.5 ? 1.0 : 0.0;
  vCrack = broken < 0.0 && edge ? smoothstep(0.0, 0.25, crack) : 0.0;
  vHot = exp(-since * 2.5);
}`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vLocal;
flat in float vHash;
flat in float vFront;
flat in float vCrack;
flat in float vHot;
out vec4 color;
const vec3 SUN = normalize(vec3(-0.5, -0.8, -0.6)); // upper left, in front, as the cube's
void main() {
  float light = max(dot(normalize(vNormal), SUN), 0.0);
  vec3 base = vFront > 0.5 ? vec3(0.59, 0.59, 0.61) + (vHash - 0.5) * 0.06 : vec3(0.8, 0.08, 0.09);
  vec3 rgb = base * (0.5 + 0.65 * light);
  // A thin dark seam round each face.
  vec2 uv = abs(vLocal.z) > 0.999 ? vLocal.xy : abs(vLocal.x) > 0.999 ? vLocal.yz : vLocal.xz;
  rgb *= mix(1.0, 0.82, smoothstep(0.82, 0.98, max(abs(uv.x), abs(uv.y))));
  // Cracks: dark along the chunks' edges, glowing red for a moment after the impact.
  rgb = mix(rgb, vec3(0.06, 0.05, 0.05) + vec3(1.0, 0.25, 0.1) * vHot, vCrack * vFront);
  color = vec4(rgb, 1.0);
}`;

/** A cube's 36 corners (±1) and their face normals, interleaved. */
function cube(): Float32Array {
  const out: number[] = [];
  for (const n of [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]]) {
    const axis = n.findIndex(v => v !== 0);
    const [u, v] = [0, 1, 2].filter(k => k !== axis);
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      const corner = [0, 0, 0];
      corner[axis] = n[axis];
      corner[u] = s;
      corner[v] = t;
      out.push(...corner, ...n);
    }
  }
  return new Float32Array(out);
}

export class NameRenderer {
  private readonly program: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly instances: WebGLBuffer;
  private count = 0;
  private size: [number, number] = [1, 1];

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = createProgram(gl, VS, FS);
    const { program } = this.program;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, cube(), gl.STATIC_DRAW);
    for (const [name, offset] of [['aCorner', 0], ['aNormal', 12]] as const) {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, offset);
    }
    this.instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (const [name, offset] of [['aVoxel', 0], ['aChunk', 16]] as const) {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, offset);
      gl.vertexAttribDivisor(at, 1);
    }
    gl.bindVertexArray(null);
  }

  /** The voxels to draw, 8 floats each (aVoxel then aChunk), and the name's size in voxels (width, height). */
  setVoxels(voxels: Float32Array, size: [number, number]): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, voxels, gl.STATIC_DRAW);
    this.count = voxels.length / 8;
    this.size = size;
  }

  draw(frame: NameFrame): void {
    const { gl } = this;
    const u = this.program.uniforms;
    const cy = Math.cos(frame.yaw), sy = Math.sin(frame.yaw), cp = Math.cos(frame.pitch), sp = Math.sin(frame.pitch);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program.program);
    gl.bindVertexArray(this.vao);
    // Yaw about the vertical, then pitch about the horizontal (column-major).
    gl.uniformMatrix3fv(u.uRot, false, [cy, sy * sp, -sy * cp, 0, cp, sp, sy, -cy * sp, cy * cp]);
    gl.uniform2fv(u.uScale, frame.scale);
    gl.uniform2fv(u.uShift, frame.shift);
    gl.uniform1f(u.uDistance, 9 * this.size[0]);
    gl.uniform1f(u.uBuilt, frame.built);
    gl.uniform4fv(u['uImpacts[0]'], frame.impacts);
    gl.uniform1f(u.uShake, frame.shake);
    gl.uniform2fv(u.uSize, this.size);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, this.count);
    gl.bindVertexArray(null);
  }
}
