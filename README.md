# Scythe Portfolio Website

My portfolio site. The hero is a WebGL2 voxel render of a triple pendulum's chaos map: each voxel
is one pendulum released from a different starting pose, coloured by how chaotic it is. Projects
sit as "stations" inside the cube; picking one flies the camera there and opens its panels. The
same projects are listed in plain HTML below the hero, next to a GitHub contribution graph.

Built with Vite and TypeScript, with no framework. The renderer is hand-written WebGL2.

## Running it

```sh
npm install
npm run dev        # dev server
npm test           # unit tests (vitest)
npm run build      # fetches the contribution graph, type-checks, builds to dist/
npm run deploy     # build, then upload dist/ to Cloudflare with wrangler
npm run bench      # renderer speed and image-quality benchmark (bench/README.md)
```

The cube files in `public/cubes/` are not in the repo (about 120 MB). Without them the page loads
but the cube says "could not load". To make them, see [Baking the cubes](#baking-the-cubes), or
download the current set from the `cubes` release:

```sh
gh release download cubes --pattern cubes.tar && mkdir -p public/cubes && tar -xf cubes.tar -C public/cubes
```

## Deploying

Publishing a GitHub release deploys the site to [elliotscully.dev](https://elliotscully.dev) (and
`www.`). The workflow in `.github/workflows/deploy.yml` downloads the cubes from the `cubes`
release, runs the tests, builds, and runs `wrangler deploy`. It reads the `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID` repository secrets.

```sh
gh release create v1.2.0 --generate-notes
```

After re-baking, upload the new cubes, then publish a release:

```sh
COPYFILE_DISABLE=1 tar --no-xattrs -cf cubes.tar -C public/cubes . && gh release upload cubes cubes.tar --clobber
```

## How the cube works

### Data

Each preset is a planar triple pendulum with its own arm lengths and masses (`src/presets.ts`).
The three starting arm angles span ±π along x, y and z, so every voxel is one starting pose. Its
value is the finite-time Lyapunov exponent over the first 5 seconds: how fast a tiny change to the
start grows, in e-folds per second. It's stored as one of 64 levels per voxel, coarse to fine like an
interlaced image (every 32nd voxel per axis first, then every 16th, and so on; `src/cube/coarse.ts`),
and gzipped. There are five presets, each at four
grid sizes (64³, 112³, 160³, 320³).

### Rendering (`src/cube/`)

- **Ray marching:** a DDA over a 3D integer texture, with a brick map (max level per 4³ block)
  to skip empty space. The threshold slider hides voxels below a chaos level, so the brick map is
  what keeps the ray count low as the cube thins out. Each brick also stores the highest level in
  the cubes of bricks around it (radius 1, 2 and 4, rebuilt with the brick map, so not while the
  threshold sweeps), and a ray in an empty brick jumps out of the largest of those cubes that is
  empty too, with the same code as a one-brick jump: at home that cuts a camera ray's brick steps
  from 26 to 10, at a project from 15 to 8. The brick passes draw into 2D atlases where they can,
  since a draw per layer of a 3D texture costs more than the work. Voxels are read through the
  sampler with REPEAT wrapping, so the periodic volume wraps for free instead of costing compares
  per read.
- **The bore:** at a project the cube has a bore cut towards the camera. What it carves is baked
  into the occupancy bits below (rebuilt only when the bore, the volume's place or the threshold
  changes, so every frame of a flight but not while parked), so rays, brick skips and shading read
  it there instead of working it out per cell; the brick reach still applies, since the bore only
  takes voxels away. Rays also jump straight across its hollow (a
  ray–capsule exit, wider as the threshold rises), so they don't step through the empty middle.
- **Shading:** colour comes from the chaos level and the neighbouring voxels, with soft shadows
  from points on a sun disk. A bit volume of which voxels show at the current threshold (64 bits
  per brick, rebuilt in one draw when the threshold changes) gives each shaded voxel its 3×3×3
  neighbourhood in 8 reads, for ambient occlusion and the neighbour count. Shadow rays only walk
  the box inset by the fade bands (nothing nearer the faces casts shade), and each pair of camera
  rays shares one, cast after both are traced.
- **Reused shadows:** while the camera moves with two rays (dragging the finished cube), the
  ray-cast leaves the direct sun apart and casts no shadow rays; a pass at half size casts one per
  2×2 block of pixels, a different pixel of it each frame, and each pixel takes the light from the
  3×3 blocks around it whose rays started on its own plane (`shadowReuse.ts`). Dragging is 13-21%
  faster for it. A still picture casts its own as before, so it comes out the same, and so do
  one-ray motion and browsers that can't compile its programs in the background.
- **Specialised shaders:** the ray-cast compiles a variant per combination of lighting, colouring,
  glow, rays per pixel and bore (`#define`s, `variants.ts`), in the background where the browser
  allows, so each draw runs only the code it needs. The variants the site will want next (the
  other ray count, the other bore setting) compile ahead and draw one pixel each as they finish,
  so a first visit doesn't stall when the cube settles or the first flight starts. Passes are
  scissored to the cube's rectangle on screen.
- **Temporal AA:** while the camera is still, rays are jittered and the sun disk turns a little
  each frame. Earlier frames are reprojected through the first surface's depth, and Catmull-Rom
  sampling and variance clipping keep that from ghosting. Measured against a 64-ray reference
  image, one ray per pixel accumulated is about as close as four rays without it
  (`accumulate.ts`). Once a still picture has accumulated 32 frames with nothing changed, the view
  stops casting rays and shows it as it is until something does (`freeze.ts`), which at a
  project is most of the time.
- **Temporal upscaling:** with temporal AA on, a moving picture casts its rays at 67% of the
  resolution per axis and builds the full-resolution history from them (as FSR 2 and Unreal's TSR
  do): the jitter moves the rays across their larger pixels from frame to frame, and each output
  pixel takes the ray nearest its centre, weighted by how near, with the history counting how many
  rays' worth each pixel holds. Orbit, drag, sweep and flight take 0.55-0.76 of the time for it.
  Still pictures go back to a ray per pixel, keeping the history, so they converge and freeze as
  at full resolution. A resolution picked in the settings, or adapted down (75%, then 50%),
  applies to still pictures too. `?taau=50` pins the moving scale, in %, for a visit.
- **Adaptive quality:** when frames run long, the renderer drops rays per pixel first, then render
  resolution, then grid size. Each can also be pinned in the settings panel.
- **Loading:** a worker streams and unpacks the files (`unpack.worker.ts`) and keeps them in Cache
  Storage, so a cube is only downloaded once. The first cube a visit downloads goes on screen as
  soon as its first bytes arrive and sharpens as the rest comes in (`CubeView.grow`): each voxel
  stands in for its whole cell until a finer pass reaches it, so the cube's shape shows after about
  1.5% of the file. Cubes after that download out of sight while the one on screen stays up, as
  before. Every download the picture waits on has a load bar (`src/ui/loader.ts`): over the cube
  until one shows, then under the header, saying what's loading, how sharp the first cube has got,
  and any wait to reconnect or failure.
  `VITE_SLOW_CUBES=300 npm run dev` serves the cube files at 300 KB/s and skips Cache Storage, to
  watch it on a slow connection (`scripts/dev/slowCubes.ts`).

### Projects (`src/projects/`)

`content.ts` holds the text and names the screenshots, which live in `src/assets/projects/` so
Vite gives them hashed `/assets/` URLs (`shots.ts`), and a rig's screenshots only load the first
time it opens. The plain list below the cube is written into `index.html` at build time and in dev
(`scripts/projectCards.ts` renders `cardHtml.ts` from `content.ts`), so crawlers and AI fetchers
that don't run JavaScript see every project; `list.ts` only adds the "See it in the cube" buttons.
`content.ts` is plain data with no Vite-only imports for that reason. Restart the dev server after
editing it.
Projects with a `page` link to a static write-up under `projects/<id>/index.html`, built as extra
Vite entries (`PAGES` in `vite.config.ts`) and styled by `src/pages/project.css`. Two write-ups have
no card: Factorio Self-Drive and the chaos cube itself, linked under the list. A new page also goes
in `public/sitemap.xml` and `public/llms.txt`. `stations.ts` places each project in a preset,
with its camera pose and chaos threshold. `stage.ts` lays the panels out in 3D with CSS
`matrix3d` so they line up with the WebGL camera.

Hardware projects (`mechanical`) are listed under Mechanical, in the tabs and below the cube. A
project can have a live 3D view (`viewer`) instead of screenshots; so far that's the robotic
actuator, whose interactive cutaway is its own page (`projects/actuator/`, code in `src/actuator/`,
data pipeline and Blender renders in `actuator/`; see [actuator/README.md](actuator/README.md)). Its
station (`dive` in `stations.ts`, with a narrower bore than the others) doesn't stop at the bore:
the actuator stands on a voxel near the cube's centre, five times its height, and the camera goes on
down the bore to it.

- **Choosing the voxel:** `src/cube/pedestal.ts` casts rays from the station across the middle of
  the view, by the ray-cast's own rules (filter, threshold and bore; `src/cube/hit.ts`), and keeps
  the voxels they meet that have three cells of empty space above them every way, room to look
  around in. The nearest the cube's centre wins, with each voxel beside it counting against it. It
  runs on a worker (`pedestal.worker.ts`), started as soon as the station's cube is on screen, and
  main.ts then takes the best one the camera can get down to without passing through a voxel.
- **One camera.** The page draws the viewer and cube in the same animation frame using the viewer's
  camera and lens (`src/actuator/embed.ts`). Dragging the model or moving through the explainer
  turns the cube around the voxel's top face. The cube uses each voxel surface's distance from
  the camera to blur surfaces away from the focal plane. At this station the cube loads at least a medium
  grid and traces at 75% resolution or higher during motion. The embedded model can drop to 1.5
  render pixels per CSS pixel on high-density displays.
- **The way down.** The camera eases toward the placement point while it turns to face it. Focus
  tightens as it approaches, and the model appears near the end. Leaving reverses the approach
  before the camera flies on.
- **Loading.** The viewer shares this page's thread, so starting it during the flight stalled it.
  It starts at the station after the initial flight and before the dive. The same viewer can
  resume on later visits without loading the model or compiling its shaders again.

`src/projects/liveView.ts` runs the frame. "Explain how it works" opens the viewer's guided
explainer, and the project's panels step aside until it closes.

### Hand control (`src/hands/`)

The camera button on the sim card opens an experiment that turns the cube with a webcam: pinch
thumb and index finger to grab it, move the hand to turn it, open it to let go. It's off on every
visit, and nothing loads until "Use camera" is pressed. The pop-up then shows the webcam with the
hand the tracker sees and a meter of how closed the pinch is. A switch left of the cube picks whether a hand's drag
rotates the cube or scrolls through it (the settings' "Drag to"): a pinch that starts over anything
marked `data-hand-press` clicks it instead of grabbing. Turning the camera on starts it in "Scroll through", and
turning it off puts the mouse's mode back. Scrolling through coasts on when let go mid-move, by hand
or by mouse, as a turn does.

MediaPipe's HandLandmarker runs on the CPU in a worker (`tracker.worker.ts`), its Wasm and model
served from this site, and that worker can't reach any other. It tracks one hand, in frames scaled
to 320 pixels wide: about 18 ms a frame, so it keeps up with a 30 fps webcam. (Two hands made it
look for the second on every frame, at half the rate; the GPU was no faster beside the cube.) The
pinch is the thumb tip's distance to the index tip over the hand's size, from the 2D landmarks, with
separate thresholds and a few frames' patience to grab and to let go (`gesture.ts`). The pinch point
is smoothed and fed to `OrbitCamera.grab`/`moveGrab`/`release` every frame, the same path a mouse
drag takes, so a third of the camera's frame turns the cube half a turn and a release leaves the
same spin.

The thresholds come from recorded hands. In the dev server, `/capture.html` cues pinch and open for
ten seconds at a time and saves the webcam video and the tracker's output. To try other tracker
settings on the same footage, extract its frames (`ffmpeg -i x.webm -vf fps=30
capture-data/<name>/%05d.jpg`) and open `/replay.html?frames=<name>&count=<n>&width=320&hands=1`,
which leaves the landmarks and timings in `window.replay`. Neither page is part of the build.

## Baking the cubes

The chaos maps are computed on an NVIDIA GPU by [`bake/lyapunov.cu`](bake/lyapunov.cu). It
integrates every pendulum with RK4 and carries the perturbation along as dual numbers, which stays
accurate in float32. [`scripts/bake.mjs`](scripts/bake.mjs) drives it over SSH:

```sh
npm run bake                          # every preset and grid
npm run bake -- --grid 64,160         # only these grid sizes
npm run bake -- --preset 0 --force    # re-bake preset 0
npm run bake -- --host my-gpu-box     # GPU host (default: scythe-desktop, or $BAKE_HOST)
```

The host needs CUDA (`nvcc`) and passwordless SSH. The script copies the source over and builds it
there if it has changed. For each preset and grid it keeps a master on the host: float16 exponents
at several horizons (5–60 s). It then packs the horizon the site uses into a byte-per-voxel cube,
copies it back, and writes it into `public/cubes/` coarse to fine (`scripts/coarseCube.mjs`). Changing `CHAOS` in `src/presets.ts` only needs a repack, which
is quick. Changing a preset's lengths, masses or gravity needs a re-bake.

Visitors whose browsers cached older cubes get the new ones automatically. `CUBE_VERSION` in
`src/presets.ts` is a hash of the bake settings; it names the Cache Storage copy and is in every cube
URL (`/cubes/0-320.cube?v=…`), which is what lets `public/_headers` cache the files for a year. If
the cube files change without the settings changing (a fix to the baker itself, or a new file
layout), bump `BAKE_REVISION` there.

You can run the baker by hand too:

```sh
nvcc -O3 -arch=native -o lyapunov bake/lyapunov.cu
./lyapunov bake --n 160 --lengths 1,1,1 --masses 1,1,1 --gravity 9.81 --dt 0.01 \
  --horizons 5,10,20,40,60 --out master.f16
./lyapunov pack --in master.f16 --n 160 --plane 0 --max 5 --levels 64 --out cube.raw
gzip -9 -n -c cube.raw > plain.cube
node scripts/coarseCube.mjs plain.cube public/cubes/0-160.cube
```

## Contribution graph

`scripts/contributions.mjs` reads the public contribution calendar on my GitHub profile (no token
needed) and saves it to `public/contributions.json`. It runs before every build. If GitHub can't
be reached, it keeps the last saved file.

## Search and link previews

The `<head>` in `index.html` carries the description, canonical URL, Open Graph and Twitter tags,
and JSON-LD describing the site and me. Each write-up page has its own title, description,
canonical URL and JSON-LD. `public/` holds `robots.txt`, `sitemap.xml` (list new write-up pages
there), `site.webmanifest` and the icons.

### Caching

`public/_headers` sets browser lifetimes. Everything under `/assets/` (Vite output, with content
hashes) and the versioned cubes cache for a year as immutable. Files at fixed URLs (`og.jpg`,
icons, `brand/`, `sitemap.xml`) cache for an hour or a day. HTML keeps Cloudflare's default,
`max-age=0, must-revalidate`, so a deploy shows up at once.

`public/og.jpg` is the 1200×630 image shown when the site is linked. Its source is
`scripts/og/card.html`: the hero's nav and id cards, restyled from `src/styles.css`, over
`scripts/og/cube.jpg`, a screenshot of the finished cube with the page UI hidden. When the cube or
the hero text changes, update `card.html` to match, then recapture and re-render (macOS, Brave by
default; set `BROWSER` to another Chromium):

```sh
node scripts/og/capture.mjs          # or pass a URL, e.g. a local `npm run preview`
"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" --headless=new --hide-scrollbars \
  --allow-file-access-from-files --force-device-scale-factor=1 --window-size=1200,630 \
  --screenshot=og.png "file://$PWD/scripts/og/card.html"
sips -s format jpeg -s formatOptions 88 og.png --out public/og.jpg && rm og.png
```
