import { Color, DataTexture, MeshStandardMaterial, type Texture } from 'three';
import { SECTION_GLSL, type Section } from '../section.ts';

// Draws every extrusion segment of a G-code toolpath as a bead: an elliptical capsule as wide as
// the extrusion line and as tall as the layer. Each segment is a camera-facing quad built from
// gl_VertexID and the part's point texture; the fragment shader ray-casts the capsule, writes its
// true depth and normal, and fills the bead where a section plane cuts it. Lighting is three.js'
// standard PBR, so beads match the CAD meshes.

/** Points per row of the float texture the shaders read toolpath points from. */
export const POINTS_TEXTURE_WIDTH = 2048;
/** Each segment is a quad drawn as two triangles. */
export const VERTICES_PER_SEGMENT = 6;

/** Feature colours for the slicer-preview mode, indexed by feature type from gcode2bin.py. */
export const FEATURE_TYPES = [
  { label: 'Outer wall', colour: '#ff8a3d' },
  { label: 'Inner wall', colour: '#ffd166' },
  { label: 'Sparse infill', colour: '#c0392b' },
  { label: 'Solid infill', colour: '#a06cd5' },
  { label: 'Top surface', colour: '#f25f8a' },
  { label: 'Bottom surface', colour: '#4cc9f0' },
  { label: 'Bridge', colour: '#2ec4a6' },
  { label: 'Gap fill', colour: '#e8e8e8' },
];

/** Uniforms every bead material shares, so one write updates all parts. */
export function createBeadSharedUniforms(section: Section) {
  return {
    ...section.uniforms,
    uFeatureMix: { value: 0 },
    uFeaturePalette: { value: FEATURE_TYPES.map((f) => new Color(f.colour).convertSRGBToLinear()) },
    uHotGlow: { value: 0 },
    /** View angle covered by one pixel (2 tan(fov / 2) / height), for level of detail. */
    uPixelAngle: { value: 0.001 },
    /** Nearest bead depth from the depth pre-pass (see Stage), so hidden beads skip lighting. */
    uBeadDepth: { value: null as Texture | null },
  };
}
export type BeadSharedUniforms = ReturnType<typeof createBeadSharedUniforms>;

/** Bead radius multiplier at sub-pixel sizes (see the fragment shader). */
const MAX_SWELL = 1.2;

/** How far behind the cut face infill and inner walls are drawn, mm. */
export const CUT_REACH = 8;

/** Uniforms one printed part's shell and core materials share. */
export interface BeadPartUniforms {
  /** Print-frame height above which layers are hidden. */
  uProgressZ: { value: number };
  uHighlight: { value: number };
}

const BEAD_GLSL = /* glsl */ `
uniform highp sampler2D uPoints;
uniform float uProgressZ;

struct Bead { vec3 a; vec3 b; float halfW; float halfH; float type; bool live; };

// Point records: xyz in mm (print frame, z = top of the layer) and w packing width in 0.01 mm
// (low byte) with feature type << 5 | layer height in 0.01 mm. Segment i joins points i and i + 1;
// a zero width marks the first point of a path, so no bead ends there.
Bead readBead(int segment) {
  int next = segment + 1;
  vec4 p = texelFetch(uPoints, ivec2(segment % ${POINTS_TEXTURE_WIDTH}, segment / ${POINTS_TEXTURE_WIDTH}), 0);
  vec4 q = texelFetch(uPoints, ivec2(next % ${POINTS_TEXTURE_WIDTH}, next / ${POINTS_TEXTURE_WIDTH}), 0);
  float widthCode = mod(q.w, 256.0);
  float meta = floor(q.w / 256.0);
  Bead bead;
  bead.halfW = widthCode * 0.005;
  bead.halfH = mod(meta, 32.0) * 0.005;
  bead.type = floor(meta / 32.0);
  bead.a = vec3(p.xy, q.z - bead.halfH);
  bead.b = vec3(q.xy, q.z - bead.halfH);
  bead.live = widthCode > 0.5 && q.z <= uProgressZ && distance(p.xy, q.xy) > 1e-5;
  return bead;
}
`;

const VERTEX_PARS = /* glsl */ `
${BEAD_GLSL}
${SECTION_GLSL}
flat varying int vSegment;
varying vec3 vQuadView;

uniform float uCutReach;

bool deepInCut(vec3 p, float margin) {
  if (uSectionCount == 0) return false;
  for (int i = 0; i < 2; i++) {
    if (i >= uSectionCount) break;
    if (dot(uSectionPlanes[i].xyz, p) + uSectionPlanes[i].w > -margin) return false;
  }
  return true;
}

// Distance from a kept point to the cut-away region (exact for one plane or two at right angles).
float distanceToCut(vec3 p) {
  if (uSectionCount == 0) return 1e20;
  vec2 outside = vec2(0.0);
  outside.x = max(dot(uSectionPlanes[0].xyz, p) + uSectionPlanes[0].w, 0.0);
  if (uSectionCount > 1) outside.y = max(dot(uSectionPlanes[1].xyz, p) + uSectionPlanes[1].w, 0.0);
  return length(outside);
}
`;

const VERTEX_MAIN = /* glsl */ `
  int segment = gl_VertexID / ${VERTICES_PER_SEGMENT};
  int corner = gl_VertexID - segment * ${VERTICES_PER_SEGMENT};
  // Two counter-clockwise triangles (0,1,2) and (1,3,2) over corners
  // 0 = start/left, 1 = start/right, 2 = end/left, 3 = end/right.
  int q = corner < 3 ? corner : (corner == 3 ? 1 : (corner == 4 ? 3 : 2));
  vec2 quad = vec2(q >= 2 ? 1.0 : 0.0, (q == 1 || q == 3) ? 1.0 : -1.0);

  Bead bead = readBead(segment);
  vec3 av = (modelViewMatrix * vec4(bead.a, 1.0)).xyz;
  vec3 bv = (modelViewMatrix * vec4(bead.b, 1.0)).xyz;
  float r = bead.halfW * ${(MAX_SWELL * 1.1).toFixed(3)} + 0.01;
  // Infill and inner walls are drawn only near the cut face; further in they are hidden anyway.
  bool hidden = deepInCut(av, r) && deepInCut(bv, r)
    || distanceToCut(av) > uCutReach && distanceToCut(bv) > uCutReach;
  if (!bead.live || hidden) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // nothing to draw: drop the triangle
    return;
  }
  // Camera-facing quad covering the capsule's silhouette.
  vec3 dir = normalize(bv - av);
  vec3 toQuad = normalize(0.5 * (av + bv));
  vec3 e1 = dir - toQuad * dot(dir, toQuad);
  float e1Len = length(e1);
  e1 = e1Len > 1e-4 ? e1 / e1Len : normalize(cross(toQuad, abs(toQuad.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0)));
  vec3 e2 = normalize(cross(toQuad, e1));
  vec3 corner3 = (quad.x < 0.5 ? av - e1 * r : bv + e1 * r) + e2 * (r * quad.y);
  vec4 mvPosition = vec4(corner3, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vSegment = segment;
  vQuadView = corner3;
`;

const FRAGMENT_PARS = /* glsl */ `
${BEAD_GLSL}
${SECTION_GLSL}
flat varying int vSegment;
varying vec3 vQuadView;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uFeatureMix;
uniform vec3 uFeaturePalette[8];
uniform float uHotGlow;
uniform float uHighlight;
uniform float uPixelAngle;
uniform highp sampler2D uBeadDepth;

// Ray against a capsule from x = 0 to x = len with radius r (ray direction normalised).
// The capsule is convex, so its span is the union of the finite cylinder and both end spheres.
vec2 capsuleSpan(vec3 ro, vec3 rd, float len, float r) {
  float tNear = 1e20;
  float tFar = -1e20;
  float a = dot(rd.yz, rd.yz);
  float b = dot(ro.yz, rd.yz);
  float c = dot(ro.yz, ro.yz) - r * r;
  float h = b * b - a * c;
  if (a > 1e-10 && h >= 0.0) {
    h = sqrt(h);
    float t0 = (-b - h) / a;
    float t1 = (-b + h) / a;
    float s0 = -1e20;
    float s1 = 1e20;
    if (abs(rd.x) > 1e-10) {
      s0 = -ro.x / rd.x;
      s1 = (len - ro.x) / rd.x;
      if (s0 > s1) { float tmp = s0; s0 = s1; s1 = tmp; }
    } else if (ro.x < 0.0 || ro.x > len) {
      s0 = 1.0; s1 = -1.0;
    }
    float c0 = max(t0, s0);
    float c1 = min(t1, s1);
    if (c0 <= c1) { tNear = c0; tFar = c1; }
  }
  for (int i = 0; i < 2; i++) {
    vec3 oc = ro - vec3(i == 0 ? 0.0 : len, 0.0, 0.0);
    float bb = dot(oc, rd);
    float hh = bb * bb - (dot(oc, oc) - r * r);
    if (hh >= 0.0) {
      hh = sqrt(hh);
      tNear = min(tNear, -bb - hh);
      tFar = max(tFar, -bb + hh);
    }
  }
  return vec2(tNear, tFar);
}

vec3 vViewPosition; // set from the ray hit; three's lighting reads it

float viewDistance(float depth) {
  return projectionMatrix[3][2] / ((2.0 * depth - 1.0) + projectionMatrix[2][2]);
}
`;

const FRAGMENT_RAYCAST = /* glsl */ `
  Bead bead = readBead(vSegment);
  vec3 av = (modelViewMatrix * vec4(bead.a, 1.0)).xyz;
  vec3 bv = (modelViewMatrix * vec4(bead.b, 1.0)).xyz;
  vec3 rd = normalize(vQuadView);
  vec3 ex = bv - av;
  float len = length(ex);
  ex /= len;
  vec3 up = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, 1.0));
  vec3 ez = normalize(up - ex * dot(up, ex));
  vec3 ey = cross(ez, ex);
  // Stretch the bead's height so its cross-section becomes a circle of radius halfW.
  float squash = bead.halfW / bead.halfH;
  vec3 ro = -av;
  vec3 roL = vec3(dot(ro, ex), dot(ro, ey), dot(ro, ez) * squash);
  vec3 rdL = vec3(dot(rd, ex), dot(rd, ey), dot(rd, ez) * squash);
  float rdScale = length(rdL);
  rdL /= rdScale;
  // Where beads shrink below a few pixels, swell them slightly so the tiny voids between them
  // (real, but sub-pixel) close up instead of shimmering.
  float detail = smoothstep(1.0, 3.5, 2.0 * bead.halfH / max(length(av) * uPixelAngle, 1e-6));
  float swell = mix(${MAX_SWELL.toFixed(3)}, 1.0, detail);
  vec2 span = capsuleSpan(roL, rdL, len, bead.halfW * swell);
  if (span.y < span.x || span.y <= 0.0) discard;
  span /= rdScale;
  float tHit = max(span.x, 0.0);
  vec3 hit = rd * tHit;
  vec3 beadNormal;
  bool isCap = false;
  if (sectionRemoves(hit)) {
    vec4 exit = sectionExit(rd);
    if (exit.x >= span.y) discard;
    hit = rd * exit.x;
    beadNormal = exit.yzw;
    isCap = true;
  } else {
    vec3 pL = roL + rdL * (tHit * rdScale);
    vec3 nL = pL - vec3(clamp(pL.x, 0.0, len), 0.0, 0.0);
    vec3 exact = normalize(ex * nL.x + ey * nL.y + ez * (nL.z * squash));
    // Far away, layer lines are smaller than a pixel and would only add noise: fade towards the
    // flat face the bead is part of, facing the camera: sideways for walls and gap fill, up or down
    // for skins and infill.
    bool wall = bead.type < 1.5 || bead.type > 6.5;
    vec3 faceAxis = wall ? ey : ez;
    vec3 faceNormal = faceAxis * (dot(faceAxis, rd) < 0.0 ? 1.0 : -1.0);
    beadNormal = normalize(mix(faceNormal, exact, detail));
  }
  vViewPosition = -hit;
  vec4 clipHit = projectionMatrix * vec4(hit, 1.0);
  float beadDepth = 0.5 * (clipHit.z / clipHit.w) + 0.5;
  gl_FragDepth = beadDepth;
#ifdef BEAD_DEPTH_ONLY
  gl_FragColor = vec4(0.0);
  return;
#else
  // Only the bead nearest the camera survives the depth test, so stop here for the rest.
  // Compared as view distance with a 0.02 mm allowance for the two programs' rounding.
  float nearest = texelFetch(uBeadDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (viewDistance(beadDepth) > viewDistance(nearest) + 0.02) discard;
#endif
  int typeIndex = int(bead.type + 0.5);
`;

/**
 * Material for one toolpath mesh; `colour` is the filament colour. With `depthOnly` it only
 * writes bead depth, for the pre-pass that fills `uBeadDepth`.
 */
export function createBeadMaterial(
  colour: Color,
  shared: BeadSharedUniforms,
  part: BeadPartUniforms,
  points: DataTexture,
  interior: boolean,
  depthOnly = false,
): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: colour, roughness: 0.52, metalness: 0.0, colorWrite: !depthOnly });
  if (depthOnly) material.defines = { BEAD_DEPTH_ONLY: '' };
  material.userData.uniforms = part;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, part, {
      uPoints: { value: points },
      uCutReach: { value: interior ? CUT_REACH : 1e20 },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('varying vec3 vViewPosition;', '')
      .replace('#include <project_vertex>', VERTEX_MAIN)
      .replace('vViewPosition = - mvPosition.xyz;', '');
    shader.fragmentShader = shader.fragmentShader
      .replace('varying vec3 vViewPosition;', '')
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <clipping_planes_fragment>', FRAGMENT_RAYCAST)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        diffuseColor.rgb = mix(diffuseColor.rgb, uFeaturePalette[typeIndex], uFeatureMix);
        if (isCap) diffuseColor.rgb *= 1.08;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `
        float faceDirection = 1.0;
        vec3 normal = beadNormal;
        vec3 nonPerturbedNormal = normal;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        // The newest layer glows like freshly extruded plastic while the print plays.
        float fresh = uHotGlow * smoothstep(uProgressZ - 0.6, uProgressZ, bead.a.z + bead.halfH);
        totalEmissiveRadiance += vec3(1.0, 0.36, 0.08) * fresh * 1.6;
        totalEmissiveRadiance += diffuseColor.rgb * uHighlight * 0.45;`,
      );
  };
  material.customProgramCacheKey = () => (depthOnly ? 'toolpath-bead-depth' : 'toolpath-bead');
  return material;
}
