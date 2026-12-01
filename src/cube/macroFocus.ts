/** Focus distance along the camera axis, in box units, and the aperture as the camera moves in. */
export interface MacroFocus {
  distance: number;
  strength: number;
}

const TAPS = 24;
const disk = Array.from({ length: TAPS }, (_, i) => {
  const radius = Math.sqrt((i + 0.5) / TAPS);
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  return `vec2(${(radius * Math.cos(angle)).toFixed(6)}, ${(radius * Math.sin(angle)).toFixed(6)})`;
}).join(',\n  ');

// Aggregate a 4×4 footprint so a wide aperture doesn't repeat sharp, widely spaced taps.
export const MACRO_PREFILTER_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec2 uSize;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 px = 1.0 / vec2(textureSize(uImage, 0));
  fragColor = 0.25 * (
    texture(uImage, uv + vec2(-px.x, -px.y)) + texture(uImage, uv + vec2(px.x, -px.y)) +
    texture(uImage, uv + vec2(-px.x, px.y)) + texture(uImage, uv + vec2(px.x, px.y))
  );
}`;

// Gather each pixel's aperture disk from the resolved colour and the ray-cast's surface distances.
export const MACRO_FOCUS_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uSoft;
uniform sampler2D uDepth;
uniform vec2 uResolution;
uniform vec2 uShift;
uniform float uFocal;
uniform float uRayScale;
uniform float uFocus;
uniform float uStrength;
out vec4 fragColor;

const vec2 DISK[${TAPS}] = vec2[](
  ${disk}
);

vec2 onScreen(vec2 p) { return clamp(p, vec2(0.5), uResolution - 0.5); }

vec4 sampleColor(vec2 uv, float softness) {
  if (softness >= 1.0) return texture(uSoft, uv);
  vec4 detail = texture(uImage, uv);
  if (softness <= 0.0) return detail;
  return mix(detail, texture(uSoft, uv), softness);
}

float blurRadius(vec2 p) {
  float radialDepth = texelFetch(uDepth, ivec2(p * uRayScale), 0).r;
  // Convert the ray length to distance along the optical axis so the focal plane stays flat.
  vec2 uv = (2.0 * p - uResolution) / uResolution.y - uShift;
  float depth = radialDepth * uFocal / length(vec3(uv, uFocal));
  // Thin-lens circle of confusion. Empty rays focus at infinity. Cap the near disk at the
  // same size as the far disk so a voxel right against the lens stays within the gather.
  float defocus = depth > 0.0 ? clamp(1.0 - uFocus / depth, -1.0, 1.0) : 1.0;
  return defocus * (0.024 * uResolution.y * uStrength);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec4 color = texelFetch(uImage, ivec2(p), 0);
  float blur = blurRadius(p);
  float radius = abs(blur);
  // Resolve the sharp side of a depth discontinuity over a ray pixel so it keeps a smooth
  // silhouette even when the rays are drawn below output resolution.
  float edge = smoothstep(0.5, 4.0, fwidth(blur)) * (1.0 - smoothstep(2.0, 9.0, radius));
  if (radius > 0.75) {
    vec4 sum = sampleColor(p / uResolution, smoothstep(4.0, 12.0, radius));
    float weight = 1.0;
    for (int i = 0; i < ${TAPS}; i++) {
      vec2 offset = DISK[i] * radius;
      vec2 sampleAt = onScreen(p + offset);
      float sampleBlur = blurRadius(sampleAt);
      // A sharp surface doesn't spread into its neighbours. Far samples also shouldn't
      // wash over a nearer surface at a depth edge.
      float spread = smoothstep(-1.0, 0.5, abs(sampleBlur) - length(offset));
      float occlusion = 1.0 - smoothstep(1.0, 4.0, sampleBlur - blur);
      float w = spread * occlusion;
      float softness = smoothstep(4.0, 12.0, abs(sampleBlur));
      sum += sampleColor(sampleAt / uResolution, softness) * w;
      weight += w;
    }
    color = mix(color, sum / weight, smoothstep(0.75, 2.5, radius));
  }
  if (edge > 0.0) {
    vec2 px = vec2(0.65 / uRayScale) / uResolution;
    vec2 uv = p / uResolution;
    vec4 coverage = 0.25 * (texture(uImage, uv - px) + texture(uImage, uv + px) +
      texture(uImage, uv + vec2(-px.x, px.y)) + texture(uImage, uv + vec2(px.x, -px.y)));
    color = mix(color, coverage, 0.7 * edge);
  }
  fragColor = vec4(min(color.rgb * (1.0 + 0.25 * uStrength), vec3(color.a)), color.a);
}`;
