import {
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  type Material,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Plane,
  ShaderChunk,
  ShaderMaterial,
} from 'three';
import { SECTION_GLSL, type Section } from './section.ts';

export interface SurfaceFinish {
  roughness: number;
  metalness: number;
  /** A clear lacquer or coat on top (0..1), and how rough it is. */
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** Replaces the CAD colour (linear), where the CAD colour is only a stand-in. */
  colour?: Color;
  /** Colour each vertex by the mesh's own `color` attribute (linear), for parts of many colours such as boards. */
  vertexColours?: boolean;
}

/** Cut faces read as a drawing: the part's colour, flat and satin, whatever the finish. */
const CUT_FACE: SurfaceFinish = { roughness: 0.6, metalness: 0 };

/**
 * How far (mm, along the view axis) another part's surface may reach into a part before its cut
 * face gives way. Parts that touch in the CAD overlap a little once meshed: a flat facet of a hole
 * sits up to the mesh's 0.05 mm deflection inside the round pin it holds. A part's own surface gets
 * no tolerance: where the view grazes its edge, its front and back faces are closer than this, and
 * its cut face would show there as specks on whatever is cut in front of it.
 */
const TOUCH_TOLERANCE = 0.1;

/** Hatch line spacing on section faces, mm. */
const HATCH_SPACING = 1.4;

/** Turn between one part's hatch and the next: the golden angle keeps neighbours well apart. */
export const HATCH_STEP = Math.PI * (Math.sqrt(5) - 1) / 2;

/** Layer of the cut-face meshes, drawn only while the section cuts. */
export const CAP_LAYER = 1;

/**
 * Surfaces are pushed back by `OFFSET_UNITS_PER_DOUBLING` polygon offset units per doubling of
 * their part's volume. Cut faces are pulled towards the camera instead, more for smaller parts, by
 * `CAP_PULL_PER_HALVING` mm per halving below `LARGEST_LOG2_VOLUME`: everything in front of the cut
 * is clipped away, so no surface ever shows through a cut face, and overlapping parts still order.
 */
const OFFSET_UNITS_PER_DOUBLING = 4;
const CAP_PULL_PER_HALVING = 0.001;
const LARGEST_LOG2_VOLUME = 20; // 1e6 mm³, more than any part

export interface CadMaterials {
  /** Front faces, clipped by the section. */
  surface: MeshStandardMaterial;
  /** Back faces seen through the cut, drawn as the hatched cut face (see below). */
  cap: MeshStandardMaterial;
  /** The surface's shadow, dissolving with it. */
  depth: MeshDepthMaterial;
  /** Shared by all three. */
  uniforms: {
    uHighlight: { value: number };
    /** 0 whole, 1 dissolved away (see `withDissolve`). */
    uDissolve: { value: number };
    /** Noise cells per unit of the mesh's own coordinates: set so cells are about the same size in mm on every part. */
    uDissolveScale: { value: number };
    uHatch: { value: number[] };
    uDepthBias: { value: number };
    uPart: { value: number };
  };
}

/** Each part's number in Stage's front-face pre-pass; 0 is no part. */
const partIds = new WeakMap<Material, number>();
let partCount = 0;

/**
 * Standard materials for one part: its surface, clipped by the section, and its cut face.
 *
 * A back face is a cut face when the view ray reaches it straight from the cut plane, i.e. no
 * front face of anything lies in between (parts are closed solids that don't overlap). The
 * front-face depth (and which part it belongs to) comes from Stage's pre-pass. Such a fragment is moved to the plane's depth,
 * given the plane's normal and hatched; every other back face is dropped. Faces where two parts
 * touch are allowed a small tolerance (`TOUCH_TOLERANCE`), so the cut face wins there.
 *
 * Only the cap writes its own depth: writing depth turns off the GPU's early depth test, and
 * without it every hidden layer of the surfaces would be lit and shaded too.
 *
 * `hatchAngle` (radians) lets neighbouring parts hatch in different directions, as on a drawing.
 */
export function createCadMaterials(
  colour: Color,
  finish: SurfaceFinish,
  section: Section,
  hatchAngle = Math.PI / 4,
): CadMaterials {
  const uniforms = {
    uHighlight: { value: 0 },
    uDissolve: { value: 0 },
    uDissolveScale: { value: 1 / DISSOLVE_CELL },
    uHatch: { value: [Math.cos(hatchAngle), Math.sin(hatchAngle)] },
    uDepthBias: { value: 0 },
    uPart: { value: ++partCount },
  };
  const { colour: finishColour, vertexColours, ...parameters } = finish;
  const shared = {
    color: vertexColours ? new Color(1, 1, 1) : (finishColour ?? colour),
    vertexColors: vertexColours ?? false,
    clippingPlanes: section.clippingPlanes,
    clipIntersection: true,
    clipShadows: true,
  };

  const surface = finish.clearcoat
    ? new MeshPhysicalMaterial({ ...shared, ...parameters, side: FrontSide })
    : new MeshStandardMaterial({ ...shared, ...parameters, side: FrontSide });
  surface.shadowSide = DoubleSide;
  surface.polygonOffset = true;
  surface.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uHighlight;`)
      .replace('#include <emissivemap_fragment>', HIGHLIGHT);
    withDissolve(shader);
  };
  surface.customProgramCacheKey = () => 'cad-surface';

  const cap = new MeshStandardMaterial({ ...shared, ...CUT_FACE, side: BackSide });
  cap.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, section.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${SECTION_GLSL}
        uniform float uHighlight;
        uniform vec2 uHatch;
        uniform float uDepthBias;
        uniform float uPart;
        uniform mat4 projectionMatrix;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
        vec4 capShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
        #endif

        // View-axis distance of a depth-buffer value (perspective camera).
        float viewDistance(float depth) {
          return projectionMatrix[3][2] / ((2.0 * depth - 1.0) + projectionMatrix[2][2]);
        }`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
        vec3 viewRay = normalize(-vViewPosition);
        vec3 capNormal;
        vec2 cut = sectionSpan(viewRay, capNormal);
        float nearestFront = viewDistance(texelFetch(uFrontDepth, ivec2(gl_FragCoord.xy), 0).r);
        vec2 frontPart = round(texelFetch(uFrontPart, ivec2(gl_FragCoord.xy), 0).rg * 255.0);
        float tolerance = frontPart.x + 256.0 * frontPart.y == uPart ? 0.0 : ${TOUCH_TOLERANCE.toFixed(2)};
        bool reachedThroughCut = cut.x < cut.y && cut.y < length(vViewPosition);
        vec3 capPoint = viewRay * cut.y;
        if (!reachedThroughCut || vViewPosition.z > nearestFront + tolerance) discard;
        // Hatch in the cut plane's own coordinates: up the axis and across a vertical cut, or
        // along X and Z on the horizontal one.
        vec3 capWorld = (uViewToWorld * vec4(capPoint, 1.0)).xyz;
        vec3 planeWorld = normalize((uViewToWorld * vec4(capNormal, 0.0)).xyz);
        vec3 up = abs(planeWorld.y) > 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        vec3 across = normalize(cross(planeWorld, up));
        vec3 along = cross(across, planeWorld);
        float hatch = dot(vec2(dot(capWorld, across), dot(capWorld, along)), uHatch) / ${HATCH_SPACING.toFixed(2)};
        float hatchAa = fwidth(hatch);
        // 1 on a hatch line (lines at whole numbers, 18% of the spacing wide), 0 between them.
        float hatchLine = 1.0 - smoothstep(0.09 - hatchAa, 0.09 + hatchAa, abs(fract(hatch + 0.5) - 0.5));
        vec4 depthClip = projectionMatrix * vec4(viewRay * (cut.y + uDepthBias), 1.0);
        gl_FragDepth = 0.5 * (depthClip.z / depthClip.w) + 0.5;
        // Shadows are looked up where the cut face is, not at the back face behind it, which
        // lies inside the part and would always be in its shadow.
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        for (int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i++) {
          vec3 shadowPoint = capWorld + planeWorld * directionalLightShadows[ i ].shadowNormalBias;
          capShadowCoord[ i ] = directionalShadowMatrix[ i ] * vec4(shadowPoint, 1.0);
        }
        #endif`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb * 1.06, diffuseColor.rgb * 0.32, hatchLine);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `#include <normal_fragment_begin>
        normal = capNormal;
        nonPerturbedNormal = normal;`,
      )
      .replace('#include <emissivemap_fragment>', HIGHLIGHT)
      .replace(
        '#include <lights_fragment_begin>',
        ShaderChunk.lights_fragment_begin.replaceAll('vDirectionalShadowCoord[ i ]', 'capShadowCoord[ i ]'),
      );
    withDissolve(shader);
  };
  cap.customProgramCacheKey = () => 'cad-cap';

  const depth = new MeshDepthMaterial();
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    withDissolve(shader);
  };
  depth.customProgramCacheKey = () => 'cad-depth';
  partIds.set(surface, uniforms.uPart.value);
  return { surface, cap, depth, uniforms };
}

/** Size of the dissolve's noise cells, mm. */
const DISSOLVE_CELL = 3.5;

/**
 * Let a part dissolve away (`uDissolve` 0 to 1): it breaks up in a noise pattern fixed to the part,
 * with a glowing edge where it is going. Works on the surface, cut face and shadow alike.
 */
function withDissolve(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vDissolvePosition;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDissolvePosition = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      /* glsl */ `#include <common>
      uniform float uDissolve;
      uniform float uDissolveScale;
      varying vec3 vDissolvePosition;
      float dissolveHash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1) * 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float dissolveValue(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(dissolveHash(i), dissolveHash(i + vec3(1, 0, 0)), f.x),
              mix(dissolveHash(i + vec3(0, 1, 0)), dissolveHash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(dissolveHash(i + vec3(0, 0, 1)), dissolveHash(i + vec3(1, 0, 1)), f.x),
              mix(dissolveHash(i + vec3(0, 1, 1)), dissolveHash(i + vec3(1, 1, 1)), f.x), f.y),
          f.z);
      }`,
    )
    .replace(
      '#include <clipping_planes_fragment>',
      /* glsl */ `#include <clipping_planes_fragment>
      // How close this point is to dissolving: 1 right at the edge, 0 well clear of it.
      float dissolveEdge = 0.0;
      if (uDissolve > 0.0) {
        vec3 p = vDissolvePosition * uDissolveScale;
        float n = 0.65 * dissolveValue(p) + 0.35 * dissolveValue(p * 2.3 + 7.1);
        // The noise bunches up around 0.5; spread it out evenly over 0..1, so the share of the
        // surface gone follows uDissolve instead of nearly all of it going at once mid-way.
        n = smoothstep(0.15, 0.85, n);
        float edge = uDissolve * 1.01;
        if (n < edge) discard;
        dissolveEdge = 1.0 - smoothstep(edge, edge + 0.08, n);
      }`,
    );
  if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.22, 0.16) * dissolveEdge * 4.0;',
    );
  }
}

/**
 * Override material for Stage's front-face pre-pass: draws each surface's part number (in red and
 * green, for up to 65535 parts) into the colour target, clipped by the section like the surfaces.
 */
export function createFrontPartMaterial(clippingPlanes: Plane[]): ShaderMaterial {
  const material = new ShaderMaterial({
    side: FrontSide,
    clipping: true,
    clippingPlanes,
    clipIntersection: true,
    uniforms: { uPart: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <clipping_planes_pars_vertex>
      void main() {
        #include <begin_vertex>
        #include <project_vertex>
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <clipping_planes_pars_fragment>
      uniform float uPart;
      void main() {
        #include <clipping_planes_fragment>
        gl_FragColor = vec4(mod(uPart, 256.0), floor(uPart / 256.0), 0.0, 255.0) / 255.0;
      }`,
  });
  return drawsPartNumbers(material);
}

/**
 * Override material for Stage's pick pass, which shows the callouts where each part can be seen,
 * clipped by the section. Packed into 8-bit RGBA, which reads back quickly: the part's number in
 * red and green (up to 32767), green's top bit set for a back face (seen through the section,
 * where the part's cut face is), and the view depth as a fraction of `uFar` in blue and alpha.
 */
export function createPickMaterial(clippingPlanes: Plane[]): ShaderMaterial {
  const material = new ShaderMaterial({
    side: DoubleSide,
    clipping: true,
    clippingPlanes,
    clipIntersection: true,
    uniforms: { uPart: { value: 0 }, uFar: { value: 1 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <clipping_planes_pars_vertex>
      varying float vDepth;
      void main() {
        #include <begin_vertex>
        #include <project_vertex>
        #include <clipping_planes_vertex>
        vDepth = -mvPosition.z;
      }`,
    fragmentShader: /* glsl */ `
      #include <clipping_planes_pars_fragment>
      uniform float uPart;
      uniform float uFar;
      varying float vDepth;
      void main() {
        #include <clipping_planes_fragment>
        float depth = floor(clamp(vDepth / uFar, 0.0, 1.0) * 65535.0);
        float back = gl_FrontFacing ? 0.0 : 128.0;
        gl_FragColor = vec4(mod(uPart, 256.0), floor(uPart / 256.0) + back, floor(depth / 256.0), mod(depth, 256.0)) / 255.0;
      }`,
  });
  return drawsPartNumbers(material);
}

/** One override material draws every part, so set the part's number (`uPart`) before each draw. */
function drawsPartNumbers(material: ShaderMaterial): ShaderMaterial {
  material.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
    material.uniforms.uPart.value = partIds.get((object as { material?: Material }).material as Material) ?? 0;
    material.uniformsNeedUpdate = true;
  };
  return material;
}

/** The part number (see `createPickMaterial`) a part's surface material draws with. */
export function partIdOf(surface: Material): number {
  return partIds.get(surface) ?? 0;
}

const HIGHLIGHT = `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uHighlight * 0.45;`;

/**
 * Some bought-in CAD parts overlap or share surfaces (magnets in the rotor bell, windings on the
 * stator core), which would z-fight. Ordering every part's depth by its volume (log2 of mm³, see
 * the constants above) makes the smaller part win wherever two overlap.
 */
export function setDepthOrder(materials: CadMaterials, log2Volume: number): void {
  materials.uniforms.uDepthBias.value = -CAP_PULL_PER_HALVING * Math.max(0, LARGEST_LOG2_VOLUME - log2Volume);
  materials.surface.polygonOffsetUnits = OFFSET_UNITS_PER_DOUBLING * log2Volume;
}
