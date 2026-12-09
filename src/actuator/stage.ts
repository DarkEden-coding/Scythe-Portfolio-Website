import {
  AgXToneMapping,
  BackSide,
  CanvasTexture,
  Color,
  Box3,
  DepthTexture,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  type Material,
  FloatType,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  NearestFilter,
  NoToneMapping,
  PCFShadowMap,
  Plane,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  ShadowMaterial,
  type Side,
  Sphere,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { N8AOPass } from 'n8ao';
import { CAP_LAYER, createFrontPartMaterial, createPickMaterial } from './cadMaterial.ts';
import { KEY_DIRECTION, studioEnvironment, usePunchyAgX } from './studio.ts';

/**
 * What the pick pass saw (see `Stage.pick`), per pixel, bottom row first: the part's number (0 for
 * none), its view depth, and 1 for a back face seen through the section; and the camera it was
 * seen from.
 */
export interface PickImage {
  width: number;
  height: number;
  /** CSS pixels per pick pixel. */
  scale: number;
  part: Uint16Array;
  depth: Float32Array;
  back: Uint8Array;
  camera: PerspectiveCamera;
}

/** CSS pixels per pick pixel: fine enough for a screw head, small enough to read back often. */
const PICK_SCALE = 2;

/** The parts of three.js' per-material state `programsReady` needs (not in its public types). */
interface MaterialState {
  programs?: Map<string, { isReady(): boolean }>;
}

/** The faces the shadow pass draws for each side, as WebGLShadowMap picks them. */
const SHADOW_SIDE: Record<Side, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Tone mapping as on the Blender renders; patches three.js' shader source before anything compiles.
usePunchyAgX();

/** Vertical field of view, degrees. */
const STANDALONE_FOV = 32;
const EMBEDDED_FOV = 50;
const ORBIT_DAMPING = 0.08; // fraction of the pending input applied in 1/60 s

/**
 * Sizes below are in mm for the actuator; other models scale them by their size (Stage's `scale`).
 *
 * Embedded, the passes draw only the part of the canvas the model and its shadows can reach (see
 * `contentRect`): this far around the model, mm, for the AO's reach (`aoRadius`, twice over)...
 */
const CONTENT_REACH = 8;

/** Samples per pixel for a `sharp` stage's scene pass. */
const MSAA_SAMPLES = 4;
/** ...and this many drawing-buffer pixels further, for the filters that read around each pixel (AO denoise, SMAA's edge search). */
const CONTENT_MARGIN = 64;
/** Width of the floor that catches the key light's shadow, mm, at most (see `fitFloor`). */
const FLOOR_SIZE = 900;
/** Half the contact shadow's width, mm: its blob is a disc this wide (see `contactShadow`). */
const CONTACT_HALF = 130;
/** Corners of an octagon around a contact shadow's disc `half` wide, x and z, mm. */
function contactOutline(half: number): number[][] {
  return Array.from({ length: 8 }, (_, i) => {
    const angle = ((i + 0.5) * Math.PI) / 4;
    const reach = half / Math.cos(Math.PI / 8);
    return [reach * Math.cos(angle), reach * Math.sin(angle)];
  });
}

/** Renderer, camera, lights and post-processing. Scene content is added by the caller. */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  /** Drawn over the finished frame, without its effects or tone mapping: e.g. a gizmo. */
  readonly overlay = new Scene();
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  /**
   * Nearest front face per pixel: its depth, and its part's number in the colour target, so section
   * caps can tell cut faces from hidden back faces.
   */
  readonly frontDepth = new WebGLRenderTarget(1, 1, { depthTexture: new DepthTexture(1, 1, FloatType) });
  private readonly frontMaterial: ShaderMaterial;
  private readonly pickTarget = new WebGLRenderTarget(1, 1, { format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter });
  private readonly pickMaterial: ShaderMaterial;
  private picking = false;
  private readonly composer: EffectComposer;
  private readonly ao: N8AOPass;

  /**
   * Key light, from the studio's key softbox: the only one casting shadows. The rest of the light
   * comes from the studio environment (studio.ts).
   */
  private readonly key = new DirectionalLight(0xffe4cc, 5);
  /** Unit vector towards the key light. The site's cube sets it to its sun's (see embed.ts). */
  readonly keyDirection = KEY_DIRECTION.clone();
  /** Floor under the actuator: the key light's shadow plus a soft contact shadow. */
  private readonly floor = new Group();
  /** The part of the floor that catches the key light's shadow. */
  private readonly shadowCatcher: Mesh;
  private readonly baseFov: number;
  private readonly fitSphere = new Sphere();
  private readonly maxPixelRatio: number;
  private readonly minPixelRatio: number;
  /** Embedded, the page's frame time includes its own cube, so the resolution stays put. */
  private readonly adaptive: boolean;
  /** Bound while compiling (see `compile`). */
  private readonly compileTarget = new WebGLRenderTarget(1, 1);
  /** Stand-ins for the shadow pass' depth materials (see `shadowDepth`). */
  private readonly plainDepth = new MeshDepthMaterial();
  private readonly shadowDepths = new WeakMap<Material, Material>();
  private readonly clippingPlanes: Plane[];
  /** Smoothed time between frames, ms. */
  private frameTime = 16.7;
  private clock = 0;
  private nextAdapt = 2000;
  /** A resolution that couldn't keep up isn't tried again until `retryAt`. */
  private ceiling = Infinity;
  private retryAt = 0;
  /** Where the view's centre sits, in CSS pixels from the canvas centre (see `setViewShift`). */
  private shiftX = 0;
  private shiftY = 0;
  /** Embedded: everything but the model and its shadows is see-through, so only their part of the canvas is drawn. */
  private readonly clipToContent: boolean;
  private readonly contentBox = new Box3();
  /** The sizes above, scaled to the model (see the constructor). */
  private readonly floorSize: number;
  private readonly contentReach: number;
  private readonly contactOutline: number[][];
  private readonly contentPoints: Vector3[];
  private readonly contentRectangle = new Vector4();
  private readonly projected = new Vector3();
  private readonly bufferSize = new Vector2();

  /**
   * `transparent`: no backdrop, so the page shows behind the model and its shadow (the site's cube).
   * `scale`: the model's size relative to the actuator's, which the camera's range, the floor, the
   * shadows' bias and the AO's reach follow, so a bigger model looks the same.
   * `sharp`: for big models whose thin parts (rods, rails, chains) are only a pixel or two wide.
   * Renders at 2× even on a 1× display, embedded too, and multisamples the scene pass (4× MSAA, then SMAA).
   */
  constructor(canvas: HTMLCanvasElement, clippingPlanes: Plane[], transparent = false, scale = 1, sharp = false) {
    this.floorSize = FLOOR_SIZE * scale;
    this.contentReach = CONTENT_REACH * scale;
    this.contactOutline = contactOutline(CONTACT_HALF * scale);
    this.contentPoints = Array.from({ length: 16 + this.contactOutline.length }, () => new Vector3());
    this.baseFov = transparent ? EMBEDDED_FOV : STANDALONE_FOV;
    this.adaptive = !transparent;
    this.clipToContent = transparent;
    this.maxPixelRatio = sharp ? 2 : Math.min(window.devicePixelRatio, transparent ? 1.5 : 2);
    this.minPixelRatio = Math.min(this.maxPixelRatio, 0.6);
    this.camera = new PerspectiveCamera(this.baseFov, 1, 10 * scale, 2500 * scale);
    this.clippingPlanes = clippingPlanes;
    this.frontMaterial = createFrontPartMaterial(clippingPlanes);
    this.pickMaterial = createPickMaterial(clippingPlanes);
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: transparent, powerPreference: 'high-performance' });
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.toneMapping = AgXToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    if (!transparent) this.scene.background = backdrop();
    this.scene.environment = studioEnvironment(this.renderer);
    this.scene.environmentIntensity = 1.25;

    this.key.castShadow = true;
    // Embedded the model is smaller on screen, and the shadow pass runs every frame alongside the cube's.
    const shadowSize = transparent ? 2048 : 4096;
    this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0002;
    this.key.shadow.normalBias = 0.15 * scale;
    this.key.shadow.radius = 4;
    this.scene.add(this.key, this.key.target);

    const plane = new PlaneGeometry(this.floorSize, this.floorSize).rotateX(-Math.PI / 2);
    const cast = new Mesh(plane, new ShadowMaterial({ color: 0x000000, opacity: 0.42 }));
    cast.receiveShadow = true;
    this.shadowCatcher = cast;
    const contact = new Mesh(
      new PlaneGeometry(2 * CONTACT_HALF * scale, 2 * CONTACT_HALF * scale).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, toneMapped: false }),
    );
    contact.position.y = 0.05;
    this.floor.add(cast, contact);
    this.scene.add(this.floor);

    this.camera.position.set(230, 170, 230).multiplyScalar(scale);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 8 * scale, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0;
    this.controls.minDistance = 60 * scale;
    this.controls.maxDistance = 1200 * scale;
    this.controls.autoRotateSpeed = 0.6;

    this.composer = new EffectComposer(this.renderer);
    this.ao = new N8AOPass(this.scene, this.camera, 1, 1);
    this.ao.configuration.aoRadius = 4 * scale;
    this.ao.configuration.distanceFalloff = 1;
    this.ao.configuration.intensity = 0.9;
    this.ao.configuration.gammaCorrection = false;
    this.ao.setQualityMode('Medium');
    // Ambient occlusion is soft, so a quarter of the pixels (upsampled along depth edges) is plenty.
    this.ao.configuration.halfRes = true;
    // The AO pass draws the scene into its own target; three.js resolves its colour and depth after.
    if (sharp) this.ao.beautyRenderTarget.samples = MSAA_SAMPLES;
    this.composer.addPass(this.ao);
    this.composer.addPass(new SMAAPass());
    this.composer.addPass(new OutputPass());

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** Apply the queued orbit input once per rendered frame, at any refresh or pointer event rate. */
  updateControls(dt: number): void {
    this.controls.dampingFactor = 1 - (1 - ORBIT_DAMPING) ** (dt * 60);
    this.controls.update(dt);
    // OrbitControls also calls update() from input handlers. Leave their rotation and pan queued.
    this.controls.dampingFactor = 0;
  }

  /**
   * Keep the frame rate up on weaker GPUs: drop the render resolution below about 40 fps and
   * raise it again above about 55 fps, so a 60 Hz display that keeps up gets full resolution. A
   * resolution that was too slow isn't retried for a while, so the picture doesn't keep switching.
   */
  adaptResolution(frameMs: number): void {
    // A single long frame is a stall (shaders compiling, the tab in the background), not the load.
    if (!this.adaptive || frameMs > 100) return;
    this.clock += frameMs;
    this.frameTime += (frameMs - this.frameTime) * 0.1;
    if (this.clock < this.nextAdapt) return;
    this.nextAdapt = this.clock + 1000;
    if (this.clock > this.retryAt) this.ceiling = Infinity;
    const ratio = this.renderer.getPixelRatio();
    let next = ratio;
    if (this.frameTime > 25) {
      next = Math.max(this.minPixelRatio, ratio * 0.85);
      this.ceiling = ratio;
      this.retryAt = this.clock + 15000;
    } else if (this.frameTime < 18) {
      next = Math.min(this.maxPixelRatio, ratio * 1.1);
      if (next >= this.ceiling) next = ratio;
    }
    if (Math.abs(next - ratio) < 0.01) return;
    this.renderer.setPixelRatio(next);
    this.composer.setPixelRatio(next);
    this.resize();
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    const ratio = this.renderer.getPixelRatio();
    this.frontDepth.setSize(Math.floor(w * ratio), Math.floor(h * ratio));
    this.applyView();
  }

  /** Focal length in CSS pixels: how far from the view's centre a point at unit depth lands, per unit. */
  get focalLength(): number {
    return this.renderer.domElement.clientHeight / 2 / Math.tan((this.baseFov * Math.PI) / 360);
  }

  /**
   * Move the centre of the view (the point the camera looks at) by `x`, `y` CSS pixels from the
   * canvas centre, right and down, e.g. to make room for a card. The scale stays the same.
   */
  setViewShift(x: number, y: number): void {
    if (this.shiftX === x && this.shiftY === y) return;
    this.shiftX = x;
    this.shiftY = y;
    this.applyView();
  }

  private applyView(): void {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    const [x, y] = [this.shiftX, this.shiftY];
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) {
      this.camera.clearViewOffset();
      this.camera.fov = this.baseFov;
      this.camera.aspect = w / h;
    } else {
      // Render the canvas as a window onto a larger view centred on the shifted point, with the
      // field of view widened to cover it at the same scale.
      const [fullW, fullH] = [w + 2 * Math.abs(x), h + 2 * Math.abs(y)];
      this.camera.fov = (2 * Math.atan(fullH / 2 / this.focalLength) * 180) / Math.PI;
      this.camera.aspect = fullW / fullH;
      this.camera.setViewOffset(fullW, fullH, Math.abs(x) - x, Math.abs(y) - y, w, h);
    }
    this.camera.updateProjectionMatrix();
  }

  setFloor(y: number): void {
    this.floor.position.y = y - 0.5;
  }

  /** Aim the key light's shadow camera at the model so its shadow map covers exactly the model. */
  fitShadow(bounds: Box3): void {
    bounds.getBoundingSphere(this.fitSphere);
    const { center, radius } = this.fitSphere;
    const r = radius * 1.05;
    this.key.target.position.copy(center);
    this.key.position.copy(center).addScaledVector(this.keyDirection, r * 3);
    const camera = this.key.shadow.camera;
    camera.left = camera.bottom = -r;
    camera.right = camera.top = r;
    camera.near = r;
    camera.far = r * 5;
    camera.updateProjectionMatrix();
  }

  /**
   * Start building every program a frame can draw with, for the current section planes, on the
   * driver's own threads (parallel shader compile): the parts' materials, the front-depth and pick
   * passes that override them, and the key light's shadow pass. Wait on the result with
   * `programsReady`.
   *
   * three.js' own `compile` covers only the first. Every pass here draws into a render target (the
   * composer's, the shadow map, the front-depth and pick targets), which leaves tone mapping out of
   * the program, so compile with one bound too, or the programs built aren't the ones drawn with.
   */
  compile(): Material[] {
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.compileTarget);
    try {
      const overrides = (override: Material) => (mesh: Mesh) =>
        mesh.layers.isEnabled(0) && (mesh.material as Material).allowOverride ? override : null;
      return [
        ...this.renderer.compile(this.scene, this.camera),
        ...this.compileWith(overrides(this.frontMaterial)),
        ...this.compileWith(overrides(this.pickMaterial)),
        ...this.compileWith((mesh) => (mesh.castShadow ? this.shadowDepth(mesh) : null)),
      ];
    } finally {
      this.renderer.setRenderTarget(target);
    }
  }

  /** Resolves once every program of `materials` (each variant, not just the last used) has linked. */
  async programsReady(materials: Material[]): Promise<void> {
    const ready = (m: Material) => {
      const programs = (this.renderer.properties.get(m) as MaterialState).programs;
      return !programs || [...programs.values()].every((p) => p.isReady());
    };
    while (!materials.every(ready)) await wait(16);
  }

  /** Compile the scene with each mesh drawn in `materialFor(mesh)` instead (null: left out). */
  private compileWith(materialFor: (mesh: Mesh) => Material | null): Material[] {
    const swapped: [Mesh, Mesh['material']][] = [];
    const used = new Set<Material>();
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh) || Array.isArray(o.material)) return;
      const material = materialFor(o);
      if (!material) return;
      swapped.push([o, o.material]);
      used.add(material);
      o.material = material;
    });
    try {
      this.renderer.compile(this.scene, this.camera);
    } finally {
      for (const [mesh, material] of swapped) mesh.material = material;
    }
    return [...used];
  }

  /**
   * The depth material the shadow pass draws `mesh` with, picked and set up as WebGLShadowMap's
   * getDepthMaterial does (its custom depth material, else a plain one, copied per material when it
   * clips), so it builds the same program.
   */
  private shadowDepth(mesh: Mesh): Material {
    const material = mesh.material as Material;
    let depth: Material | undefined = mesh.customDepthMaterial;
    if (!depth) {
      depth = this.plainDepth;
      if (this.renderer.localClippingEnabled && material.clipShadows && material.clippingPlanes?.length) {
        let copy = this.shadowDepths.get(material);
        if (!copy) this.shadowDepths.set(material, (copy = depth.clone()));
        depth = copy;
      }
    }
    depth.side = material.shadowSide ?? SHADOW_SIDE[material.side];
    depth.clipShadows = material.clipShadows;
    depth.clippingPlanes = material.clippingPlanes;
    depth.clipIntersection = material.clipIntersection;
    return depth;
  }

  /** `content`: world bounds of every part drawn (see Actuator.drawnBounds). */
  render(content: Box3): void {
    const outline = this.contentOutline(content);
    this.fitFloor(outline);
    this.clipTo(this.clipToContent ? this.contentRect(outline) : null);
    // Cut faces need the nearest front faces; without a cut there are none to draw.
    const cut = this.clippingPlanes.length > 0;
    this.camera.layers.set(0);
    if (cut) {
      this.renderFrontDepth();
      this.camera.layers.enable(CAP_LAYER);
    }
    this.composer.render();
    if (this.overlay.children.some((child) => child.visible)) {
      const { autoClear, toneMapping } = this.renderer;
      this.renderer.autoClear = false;
      this.renderer.toneMapping = NoToneMapping;
      this.renderer.render(this.overlay, this.camera);
      Object.assign(this.renderer, { autoClear, toneMapping });
    }
    this.renderer.setScissorTest(false);
  }

  /**
   * Points (world, mm) around everything that can show: the corners of the model's bounds
   * (`bounds`, widened by `CONTENT_REACH`) and where the key light casts each on the floor, then
   * the contact shadow's outline. Null if nothing is drawn.
   */
  private contentOutline(bounds: Box3): Vector3[] | null {
    if (bounds.isEmpty()) return null;
    const box = this.contentBox.copy(bounds).expandByScalar(this.contentReach);
    const floorY = this.floor.position.y;
    const points = this.contentPoints;
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const corner = points[n++].set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      // Where the key light casts that corner on the floor.
      points[n++].copy(corner).addScaledVector(this.keyDirection, -(corner.y - floorY) / this.keyDirection.y);
    }
    for (const [x, z] of this.contactOutline) points[n++].set(x, floorY, z);
    return points;
  }

  /**
   * Shrinks the shadow-catching floor to the model's shadow and the floor under it (the first 16
   * points of `outline`). The rest of it only ever draws see-through, at the cost of every pixel
   * it covers, in each pass.
   */
  private fitFloor(outline: Vector3[] | null): void {
    const half = this.floorSize / 2;
    let [minX, minZ, maxX, maxZ] = [-half, -half, half, half];
    if (outline) {
      const model = outline.slice(0, 16);
      minX = Math.max(minX, Math.min(...model.map((p) => p.x)));
      maxX = Math.min(maxX, Math.max(...model.map((p) => p.x)));
      minZ = Math.max(minZ, Math.min(...model.map((p) => p.z)));
      maxZ = Math.min(maxZ, Math.max(...model.map((p) => p.z)));
    }
    this.shadowCatcher.visible = maxX > minX && maxZ > minZ;
    this.shadowCatcher.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    this.shadowCatcher.scale.set((maxX - minX) / this.floorSize, 1, (maxZ - minZ) / this.floorSize);
  }

  /**
   * The part of the drawing buffer (x, y from its bottom left, width, height) that `outline` (see
   * `contentOutline`) covers, plus `CONTENT_MARGIN`; null for all of it, when some of the outline is
   * behind the camera or there is none.
   */
  private contentRect(outline: Vector3[] | null): Vector4 | null {
    if (!outline) return null;
    this.camera.updateMatrixWorld();
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const outlinePoint of outline) {
      const point = this.projected.copy(outlinePoint).applyMatrix4(this.camera.matrixWorldInverse);
      if (point.z > -this.camera.near) return null;
      point.applyMatrix4(this.camera.projectionMatrix);
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      bottom = Math.min(bottom, point.y);
      top = Math.max(top, point.y);
    }
    const { x: width, y: height } = this.renderer.getDrawingBufferSize(this.bufferSize);
    const x0 = Math.max(0, Math.floor(((left + 1) / 2) * width) - CONTENT_MARGIN);
    const y0 = Math.max(0, Math.floor(((bottom + 1) / 2) * height) - CONTENT_MARGIN);
    const x1 = Math.min(width, Math.ceil(((right + 1) / 2) * width) + CONTENT_MARGIN);
    const y1 = Math.min(height, Math.ceil(((top + 1) / 2) * height) + CONTENT_MARGIN);
    return this.contentRectangle.set(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
  }

  /**
   * Limit every pass to `rect` of the drawing buffer (null: all of it): the canvas, and every
   * render target the passes draw into, each at its own scale (the AO works at half size). The
   * shadow map isn't among them. Outside `rect` the targets keep old pixels, which the margins keep
   * any filter from reading; the canvas is cleared there each frame.
   */
  private clipTo(rect: Vector4 | null): void {
    const { x: width, y: height } = this.renderer.getDrawingBufferSize(this.bufferSize);
    const targets = [this.frontDepth];
    for (const owner of [this.composer, ...this.composer.passes]) {
      for (const value of Object.values(owner)) if (value instanceof WebGLRenderTarget) targets.push(value);
    }
    for (const target of targets) {
      const scale = target.width / width;
      // Only targets covering the whole canvas, at some scale.
      target.scissorTest = rect !== null && Math.abs(target.height - height * scale) <= 1;
      if (target.scissorTest) {
        target.scissor.set(Math.floor(rect!.x * scale), Math.floor(rect!.y * scale), Math.ceil(rect!.z * scale) + 1, Math.ceil(rect!.w * scale) + 1);
      }
    }
    if (rect) {
      const ratio = this.renderer.getPixelRatio();
      this.renderer.setScissor(rect.x / ratio, rect.y / ratio, rect.z / ratio, rect.w / ratio);
    }
    this.renderer.setScissorTest(rect !== null);
  }

  /**
   * Draw which part is where on screen, at a coarse resolution, and read it back without stalling
   * the GPU. Resolves to null while an earlier pick is still being read.
   */
  async pick(): Promise<PickImage | null> {
    if (this.picking) return null;
    this.picking = true;
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    const [width, height] = [Math.ceil(w / PICK_SCALE), Math.ceil(h / PICK_SCALE)];
    if (this.pickTarget.width !== width || this.pickTarget.height !== height) this.pickTarget.setSize(width, height);
    const background = this.scene.background;
    const autoShadows = this.renderer.shadowMap.autoUpdate;
    this.scene.background = null;
    this.scene.overrideMaterial = this.pickMaterial;
    this.pickMaterial.uniforms.uFar.value = this.camera.far;
    this.renderer.shadowMap.autoUpdate = false;
    this.floor.visible = false;
    this.camera.layers.set(0);
    this.renderer.setRenderTarget(this.pickTarget);
    const [clearColour, clearAlpha] = [this.renderer.getClearColor(new Color()), this.renderer.getClearAlpha()];
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setClearColor(clearColour, clearAlpha);
    this.renderer.setRenderTarget(null);
    this.floor.visible = true;
    this.renderer.shadowMap.autoUpdate = autoShadows;
    this.scene.overrideMaterial = null;
    this.scene.background = background;
    const camera = this.camera.clone();
    const data = new Uint8Array(width * height * 4);
    try {
      await this.renderer.readRenderTargetPixelsAsync(this.pickTarget, 0, 0, width, height, data);
    } finally {
      this.picking = false;
    }
    // Unpack (see createPickMaterial).
    const n = width * height;
    const [part, depth, back] = [new Uint16Array(n), new Float32Array(n), new Uint8Array(n)];
    for (let k = 0; k < n; k++) {
      const [r, g, b, a] = [data[4 * k], data[4 * k + 1], data[4 * k + 2], data[4 * k + 3]];
      part[k] = r + 256 * (g & 127);
      back[k] = g >> 7;
      depth[k] = ((b * 256 + a) / 65535) * camera.far;
    }
    return { width, height, scale: w / width, part, depth, back, camera };
  }

  private renderFrontDepth(): void {
    const background = this.scene.background;
    // This pass draws no shadows: the main pass brings the shadow map up to date.
    const autoShadows = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.background = null;
    this.scene.overrideMaterial = this.frontMaterial;
    this.floor.visible = false;
    this.renderer.setRenderTarget(this.frontDepth);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.floor.visible = true;
    this.renderer.shadowMap.autoUpdate = autoShadows;
    this.scene.overrideMaterial = null;
    this.scene.background = background;
  }
}


/** Dark radial blob for the floor right under the model, where the shadow map alone looks thin. */
function contactShadow(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  g.addColorStop(0.3, 'rgba(0, 0, 0, 0.25)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Charcoal backdrop with a soft pool of light to the upper left, as on the Blender renders' floor
 * sweep. Drawn before tone mapping, so it is brighter than it shows.
 */
function backdrop(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(200, 380, 20, 320, 450, 860);
  g.addColorStop(0, '#8c8e92');
  g.addColorStop(0.35, '#4b4c50');
  g.addColorStop(0.7, '#252628');
  g.addColorStop(1, '#141416');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 1024);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
