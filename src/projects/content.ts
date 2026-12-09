// Portfolio projects shown inside the cube. Content only; where each sits in the cube is in stations.ts.
// Plain data with no Vite-only imports, so vite.config.ts can read it too: the project cards below
// the cube are written into index.html at build time (cardHtml.ts).

export interface ProjectContent {
  id: string;          // kebab-case, unique, e.g. 'spaghetti-detection'
  name: string;        // display name, short (max ~22 chars)
  tab: string;         // very short tab label, max 12 chars, e.g. 'Spaghetti'
  tagline: string;     // one line, max 70 chars, says what it is
  summary: string;     // 2 sentences max, ~200-250 chars: first what it is for, in plain words, then how it works
  highlights: string[]; // exactly 3 items, each max 60 chars: concrete technical facts (numbers, techniques, models)
  stack: string[];     // 3-5 tech names, e.g. ['Rust', 'PPO', 'Lua']
  year: string;        // e.g. '2026' or '2025–26'
  repo?: string;       // https://github.com/<owner>/<repo>, if the code is public
  live?: string;       // only if a deployed site really exists and responds
  stars?: number;      // only if > 0
  page?: string;       // path of its write-up page, if it has one, e.g. '/projects/eagleeye/'
  viewer?: string;     // path of a live 3D view shown at its station instead of the screenshots, which the page also opens full size
  tour?: true;         // its live view has a guided tour, opened by the panel's "Explain how it works" button
  mechanical?: true;   // hardware: listed under Mechanical instead of Projects
  images: { name: string; alt: string; width: number; height: number }[]; // 0-3 images, name '<id>-1' for src/assets/projects/<id>-1.webp
  thumbFocus?: string; // where the list's 16:9 crop of the first image centres (CSS object-position); default its top
}

export const PROJECTS: ProjectContent[] = [
  {
    id: 'eagleeye',
    name: 'EagleEye',
    tab: 'EagleEye',
    tagline: 'FRC robot vision: multi-camera AprilTag localization on a Pi',
    summary:
      'Tells an FRC robot where it is on the field by spotting AprilTags in its camera feeds. Teams build the camera pipelines as node graphs in a browser, and a Rust preprocessor predicts where tags will be so the detector only scans there.',
    highlights: [
      'Rust AprilTag detector, PnP refiner and outlier filter',
      'Object detection on CPU, CUDA or MemryX MX3 accelerators',
      'Benchmarked on 21,600 Blender frames of the 2026 field',
    ],
    stack: ['Python', 'Rust', 'OpenCV', 'Three.js', 'NetworkTables'],
    year: '2024–26',
    repo: 'https://github.com/Scythe-Engineering/EagleEye-Vision-System',
    page: '/projects/eagleeye/',
    stars: 6,
    images: [
      {
        name: 'eagleeye-1',
        alt: 'EagleEye 3D View tab showing the 2026 FRC field with the robot model at its reported pose',
        width: 1280,
        height: 800,
      },
      {
        name: 'eagleeye-2',
        alt: 'Pipeline editor running at 147 FPS, with per-node timings and the dashed camera pose feedback edge',
        width: 730,
        height: 340,
      },
      {
        name: 'eagleeye-3',
        alt: 'Pipeline Builder flow graph from Device Input through AprilTag detection and PnP to NetworkTables, with per-node timings',
        width: 1280,
        height: 710,
      },
    ],
  },
  {
    id: 'aerie',
    name: 'Aerie',
    tab: 'Aerie',
    tagline: 'Fab tracker for FRC robot parts, from CAD review to finished part',
    summary:
      'Tracks every part an FRC team builds, from CAD review through CNC or hand fabrication to done, so the shop always knows what to make next and who has it. Uploaded STEP files become 3D previews, rendered once in the browser and cached.',
    highlights: [
      'STEP files converted to GLB on upload with cascadio',
      'Three.js renders 8 views per part once, then caches them',
      'Pulls drawing PDFs from Onshape through its API',
    ],
    stack: ['Python', 'Flask', 'SQLAlchemy', 'Three.js', 'Vite'],
    year: '2025–26',
    repo: 'https://github.com/frc3322/Aerie-Part-Management',
    page: '/projects/aerie/',
    live: 'https://aeriedemo.scytheengineering.com/',
    stars: 1,
    images: [
      {
        name: 'aerie-1',
        alt: 'CNC tab with part cards for a gusset, an arm bracket and an intake plate, each with a rendered 3D view of its model',
        width: 1280,
        height: 550,
      },
      {
        name: 'aerie-2',
        alt: 'System statistics: completed and in-progress counts, average completion time and parts by workflow stage',
        width: 640,
        height: 673,
      },
    ],
  },
  {
    id: 'mutual',
    name: 'Mutual',
    tab: 'Mutual',
    tagline: 'Group scheduling poll, a free When2Meet alternative with no sign-up',
    summary:
      'A free When2Meet alternative: everyone paints when they’re free, and a live heatmap ranks the best meeting times as answers come in. No sign-up, and every time is stored in the event’s timezone and shown in each viewer’s own.',
    highlights: [
      'Hono API on SQLite, live updates over Server-Sent Events',
      '12 themes, each with light and dark variants',
      'Rate limits per participant and per IP, IPv6 per /64',
    ],
    stack: ['TypeScript', 'React 19', 'Hono', 'SQLite', 'Docker'],
    year: '2026',
    repo: 'https://github.com/ElliotScully/Mutual',
    page: '/projects/mutual/',
    live: 'https://mutualmeet.app/',
    images: [
      {
        name: 'mutual-1',
        alt: 'Event page in dark mode: availability grid next to the group heatmap, with the ranked best times above',
        width: 1280,
        height: 900,
      },
      {
        name: 'mutual-2',
        alt: 'Group heatmap in the dark Terminal theme, hovering a slot to list who is available',
        width: 1280,
        height: 800,
      },
    ],
  },
  {
    id: 'spaghetti-detection',
    name: 'Scythe Spaghetti',
    tab: 'Spaghetti',
    tagline: 'Self-hosted 3D printer failure detector for Klipper and Moonraker',
    summary:
      'Stops a 3D print the moment it fails, before it wastes hours of filament. It runs next to Klipper on a Raspberry Pi, checks a camera frame every 30 seconds with a local YOLOv8 model, and pauses the printer through Moonraker.',
    highlights: [
      'Local YOLOv8 on ONNX Runtime, about 7 s per frame on a Pi 4',
      'Decision model flags 7 failure types, including layer shift',
      'Blender scenes render synthetic failed prints with masks',
    ],
    stack: ['Python', 'YOLOv8', 'ONNX Runtime', 'Moonraker', 'Blender'],
    year: '2023–26',
    repo: 'https://github.com/ElliotScully/Scythe-Spaghetti-detection',
    page: '/projects/spaghetti-detection/',
    stars: 9,
    images: [
      {
        name: 'spaghetti-detection-1',
        alt: 'Scythe setup wizard finding a printer on the network and showing a test frame from the bed camera',
        width: 1100,
        height: 900,
      },
      {
        name: 'spaghetti-detection-2',
        alt: 'Discord alert with a camera frame and a green box around detected spaghetti',
        width: 502,
        height: 490,
      },
    ],
  },
  {
    id: 'cone-perception',
    name: 'SAE Cone Perception',
    tab: 'Cones',
    tagline: 'Cone detection, pose and mapping for a driverless SAE race car',
    summary:
      'Perception for a driverless SAE race car: it finds the track’s cones, works out where each one is, and maps them as the car drives. A YOLO pose model finds 8 keypoints per cone, PnP solves its position, and Blender renders check the accuracy.',
    highlights: [
      'Pose mAP50-95 0.920, median keypoint error 1.14 px',
      'PnP median error 1.4 to 1.7% of range on synthetic renders',
      'SLAM on a simulated 225 m drive: 0.15 m trajectory error',
    ],
    stack: ['Python', 'Ultralytics YOLO', 'Swift', 'Three.js', 'Blender'],
    year: '2026',
    repo: 'https://github.com/ElliotScully/SAE-Cone-Stuff',
    page: '/projects/cone-perception/',
    thumbFocus: 'center 27%',
    images: [
      {
        name: 'cone-perception-1',
        alt: 'Phone frame of blue and yellow cones in a hallway, each boxed with its estimated distance in meters',
        width: 720,
        height: 1280,
      },
      {
        name: 'cone-perception-2',
        alt: 'Histograms of keypoint label offsets from the cone edge, real labels against synthetic ground truth, by class and by source',
        width: 1280,
        height: 336,
      },
    ],
  },
  {
    id: 'slop-block',
    name: 'Slop Block',
    tab: 'Slop Block',
    tagline: 'GitHub App that makes unknown contributors prove they are human',
    summary:
      'Keeps AI-generated spam out of open-source repos by making unknown contributors prove they’re human. Their issues and pull requests get labelled and a link to a GitHub OAuth and CAPTCHA check, with rules set per repository.',
    highlights: [
      'Rust/Axum API checks X-Hub-Signature-256 on every webhook',
      'Supports Cloudflare Turnstile, hCaptcha and reCAPTCHA',
      'OAuth proves the verifier owns the account that opened it',
    ],
    stack: ['Rust', 'Axum', 'Next.js', 'PostgreSQL', 'Docker'],
    year: '2026',
    repo: 'https://github.com/ElliotScully/Slop-Block',
    page: '/projects/slop-block/',
    images: [
      {
        name: 'slop-block-1',
        alt: 'GitHub issue where the bot added verification labels and posted a verification link',
        width: 958,
        height: 442,
      },
      {
        name: 'slop-block-2',
        alt: 'Verification complete page telling the contributor their account is now trusted for the repository',
        width: 810,
        height: 556,
      },
    ],
  },
  {
    id: 'dripstamp',
    name: 'DripStamp',
    tab: 'DripStamp',
    tagline: 'Digital stamp cards for coffee shops, in Apple Wallet or the web',
    summary:
      'Loyalty stamp cards for coffee shops: customers save the card to Apple Wallet or open it in a browser, with no app or account. Staff stamp it or redeem a free drink by scanning its QR code with an iPhone app.',
    highlights: [
      'Go server signs Wallet passes and updates them over APNs',
      'Each QR code works once, then the card gets a new one',
      'SwiftUI staff app scans cards with VisionKit',
    ],
    stack: ['Go', 'SQLite', 'SwiftUI', 'Apple Wallet', 'WebAuthn'],
    year: '2026',
    page: '/projects/dripstamp/',
    live: 'https://dripstamp.scytheengineering.com/',
    images: [
      {
        name: 'dripstamp-1',
        alt: 'DripStamp home page in the dark espresso theme, with a demo stamp card and its QR code',
        width: 1280,
        height: 590,
      },
      {
        name: 'dripstamp-2',
        alt: 'Staff app after scanning a card with 2 rewards ready, offering to redeem a free drink instead of a stamp',
        width: 720,
        height: 1026,
      },
    ],
  },
  {
    id: 'actuator',
    name: 'Robotic actuator',
    tab: 'Actuator',
    tagline: 'Planetary robot joint: outer-rotor BLDC and a stackable printed gearbox',
    summary:
      'A compact joint for robots, built around an outer-rotor BLDC motor and an ODrive S1 controller. The motor turns a 3D-printed planetary gearbox whose 20 mm stages stack, each one multiplying the reduction by 5.05.',
    highlights: [
      '19 · 29 · 77 teeth: 5.05:1 per planetary stage',
      'Stacks: 25.5:1 with two stages, 652:1 with four',
      'Output on a 61812 bearing, gears on MR105ZZs',
    ],
    stack: ['Onshape', 'BLDC', 'ODrive S1', '3D printing', 'Three.js'],
    year: '2026',
    page: '/projects/actuator/',
    viewer: '/projects/actuator/?embed',
    tour: true,
    mechanical: true,
    images: [
      {
        name: 'actuator-1',
        alt: 'Render of the assembled actuator: grey motor housing with a red output cap, over the red controller cover',
        width: 1280,
        height: 800,
      },
    ],
    thumbFocus: '50% 45%',
  },
  {
    id: 'frc-2026-robot',
    name: 'FRC 2026 robot',
    tab: 'FRC 2026',
    tagline: 'Team 3322’s turret shooter robot: I drove it, coded it and designed it',
    summary:
      'Team 3322’s 2026 FRC robot, which picks up foam balls and shoots them from a turret. I was the driver and lead programmer and one of its main designers, and wrote 178 of the 275 commits in its code.',
    highlights: [
      'Flywheel shooter on a geared turret ring',
      'Ballistics solver aims while the robot drives',
      'Java on WPILib with AdvantageKit and swerve drive',
    ],
    stack: ['Java', 'WPILib', 'AdvantageKit', 'PathPlanner'],
    year: '2026',
    repo: 'https://github.com/frc3322/Code-2026',
    page: '/projects/frc-2026-robot/',
    mechanical: true,
    images: [
      {
        name: 'frc-2026-robot-1',
        alt: 'Team 3322’s robot on the practice field, with blue 3322 bumpers, a clear hopper and the turret on top',
        width: 1280,
        height: 720,
      },
      {
        name: 'frc-2026-robot-2',
        alt: 'Close-up of the turret shooter: a blue and brass flywheel between pocketed aluminum plates, with yellow balls in the hopper',
        width: 1280,
        height: 720,
      },
      {
        name: 'frc-2026-robot-3',
        alt: 'Looking down through the turret’s gear ring with a yellow ball seated in the middle',
        width: 720,
        height: 1280,
      },
    ],
    thumbFocus: 'center 60%',
  },
  {
    id: 'corexy-printer',
    name: 'CoreXY 3D printer',
    tab: 'Printer',
    tagline: 'Enclosed CoreXY 3D printer I designed and built, toolhead included',
    summary:
      'A fast, enclosed 3D printer I designed in Onshape and built myself, including the toolhead. A CoreXY gantry moves the toolhead, and a heavy aluminum bed rides up and down on four rods.',
    highlights: [
      'Orbiter extruder on an LDO pancake stepper',
      'Quarter-inch aluminum bed on two Z leadscrews',
      'Two Z motors, two CoreXY motors, big exhaust fan',
    ],
    stack: ['Onshape', 'CoreXY', '3D printing'],
    year: '2026',
    page: '/projects/corexy-printer/',
    mechanical: true,
    images: [
      {
        name: 'corexy-printer-1',
        alt: 'The enclosed printer on a wooden desk: black aluminum frame, clear panels, red printed parts and a teal build plate',
        width: 960,
        height: 1024,
      },
      {
        name: 'corexy-printer-2',
        alt: 'Close-up of the toolhead: an LDO pancake stepper on the extruder, two blower fans in a red shroud, and the CoreXY belts',
        width: 1280,
        height: 960,
      },
      {
        name: 'corexy-printer-3',
        alt: 'A constant-force spring in a red printed holder, next to a Z leadscrew and the linear rods above the build plate',
        width: 1280,
        height: 960,
      },
    ],
    thumbFocus: 'center 45%',
  },
  {
    id: 'arm',
    name: 'Robotic arm',
    tab: 'Arm',
    tagline: 'Five-joint arm driven by three of my planetary actuators',
    summary:
      'A five-joint robotic arm with about a metre of reach. Three of my planetary actuators drive the base, shoulder and elbow, each through a two-stage 25.5:1 gearbox, and two NEMA 17 steppers turn the wrist.',
    highlights: [
      '3 actuators at 25.5:1, each on an ODrive S1',
      'Elbow driven by chain, base yaw by a 40:80 spur stage',
      'Damped least-squares IK in the browser viewer',
    ],
    stack: ['Onshape', 'BLDC', 'ODrive S1', '3D printing', 'Three.js'],
    year: '2026',
    page: '/projects/arm/',
    viewer: '/projects/arm/?embed',
    mechanical: true,
    images: [
      {
        name: 'arm-1',
        alt: 'The robotic arm reaching down: red printed links and joints, two actuators at the shoulder and elbow, a stepper on the wrist',
        width: 1280,
        height: 800,
      },
    ],
    thumbFocus: '45% 50%',
  },
  {
    id: 'printer',
    name: 'CoreXY 3D printer',
    tab: 'Printer',
    tagline: 'CoreXY 3D printer on an aluminium extrusion frame and MGN12 rails',
    summary:
      'A 3D printer built on a 20 mm aluminium extrusion frame. A CoreXY gantry on MGN12 rails carries an Orbiter-style direct-drive toolhead, and the bed rides four rods, lifted by two lead screws.',
    highlights: [
      '208 × 245 × 271 mm build volume in a 400 × 490 mm frame',
      'Bed on 4 Ø10 mm rods, lifted by 2 Ø8 mm lead screws',
      'Eddy probe and a toolhead board with an ADXL345',
    ],
    stack: ['Onshape', 'CoreXY', 'MGN12', '3D printing', 'Three.js'],
    year: '2026',
    page: '/projects/printer/',
    viewer: '/projects/printer/?embed',
    mechanical: true,
    images: [
      {
        name: 'printer-1',
        alt: 'The printer in its black extrusion frame with red printed corner brackets, the toolhead on the gantry above the bed',
        width: 1280,
        height: 800,
      },
    ],
    thumbFocus: '50% 50%',
  },
];
