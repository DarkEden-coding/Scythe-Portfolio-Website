import {
  BackSide,
  BufferAttribute,
  Color,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShaderChunk,
  SphereGeometry,
  type Texture,
  Vector3,
  type WebGLRenderer,
} from 'three';

// The Blender studio (blender/studio.py) rebuilt as an environment map: near-black surroundings
// with a faint cool sky, and the same four softboxes around the model. The metals then reflect the
// same softboxes as the Cycles renders, and image-based lighting gives the same soft key, fill and
// rim. Directions are in degrees as in studio.py: azimuth around the axis from Blender's +X
// (three.js +X) towards Blender's +Y (three.js -Z), elevation above the horizon.

/** The viewer's default camera, at three.js (230, 170, 230), is at azimuth -45°. */
const FACING = -45;

interface Softbox {
  azimuth: number;
  elevation: number;
  /** Width and height as seen from the model, in degrees. */
  size: [number, number];
  /** Linear radiance. */
  colour: Color;
}

// Sizes and brightness follow studio.py's lights (size over distance, watts over area), except the
// key: image-based light casts no shadows, so most of the key comes from Stage's shadow-casting
// light along the same direction, and the softbox here is dimmed to what the metals reflect.
const SOFTBOXES: Softbox[] = [
  { azimuth: FACING + 28, elevation: 52, size: [28, 28], colour: new Color(1, 0.86, 0.74).multiplyScalar(2.5) }, // key, 5200 K
  { azimuth: FACING - 75, elevation: 25, size: [33, 33], colour: new Color(0.98, 0.98, 1).multiplyScalar(1.6) }, // fill, 6500 K
  { azimuth: FACING - 150, elevation: 28, size: [7, 49], colour: new Color(0.62, 0.76, 1).multiplyScalar(18) }, // rim strip
  { azimuth: FACING + 180, elevation: 80, size: [49, 12], colour: new Color(1, 0.9, 0.8).multiplyScalar(4.2) }, // top strip
];

const SKY_LOW = new Color(0.004, 0.004, 0.005);
const SKY_HIGH = new Color(0.05, 0.055, 0.065);

/** Unit vector for a studio.py direction. */
export function studioDirection(azimuth: number, elevation: number, out = new Vector3()): Vector3 {
  const a = (azimuth * Math.PI) / 180;
  const e = (elevation * Math.PI) / 180;
  return out.set(Math.cos(e) * Math.cos(a), Math.sin(e), -Math.cos(e) * Math.sin(a));
}

/** Direction the key softbox lights the model from, for the shadow-casting light. */
export const KEY_DIRECTION = studioDirection(SOFTBOXES[0].azimuth, SOFTBOXES[0].elevation);

export function studioEnvironment(renderer: WebGLRenderer): Texture {
  const scene = new Scene();
  const sky = new SphereGeometry(100, 32, 16);
  const position = sky.getAttribute('position');
  const colours = new Float32Array(position.count * 3);
  const c = new Color();
  for (let i = 0; i < position.count; i++) {
    // As studio.py's world: dark up to just below the horizon, rising to a faint sky overhead.
    const t = Math.max(0, (position.getY(i) / 100 + 1) / 2 - 0.45) / 0.55;
    c.lerpColors(SKY_LOW, SKY_HIGH, t).toArray(colours, i * 3);
  }
  sky.setAttribute('color', new BufferAttribute(colours, 3));
  scene.add(new Mesh(sky, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));

  const distance = 50;
  for (const box of SOFTBOXES) {
    const [w, h] = box.size.map((deg) => 2 * distance * Math.tan((deg * Math.PI) / 360));
    const panel = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: box.colour }));
    panel.position.copy(studioDirection(box.azimuth, box.elevation)).multiplyScalar(distance);
    panel.lookAt(0, 0, 0);
    scene.add(panel);
  }

  const pmrem = new PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.01).texture;
  pmrem.dispose();
  return texture;
}

/**
 * Blender's "AgX - Punchy" look on top of three.js' AgX tone mapping (more contrast and colour),
 * as the renders use. Call before anything compiles.
 */
export function usePunchyAgX(): void {
  // The look goes between AgX's sigmoid and its outset matrix (three.js leaves it out).
  const outset = 'color = AgXOutsetMatrix * color;';
  const chunk = ShaderChunk.tonemapping_pars_fragment;
  if (!chunk.includes(outset)) throw new Error('three.js AgX tone mapping changed; update usePunchyAgX');
  ShaderChunk.tonemapping_pars_fragment = chunk.replace(
    outset,
    /* glsl */ `{
      float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
      color = pow( color, vec3( 1.35 ) );
      color = luma + 1.4 * ( color - luma );
    }
    ${outset}`,
  );
}
