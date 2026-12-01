/** Text of the explainer's chapters (see tour.ts for what each one shows). May use <b> for emphasis. */
export const COPY = {
  overview: {
    title: 'A complete robot joint',
    body: 'This 3D-printed actuator packages a motor, a planetary gearbox and a controller in one housing. It turns a <b>fast, weak motor</b> into a slow, strong output ready to drive a robot link.',
    fact: 'Motor · gearbox · controller',
  },
  cutaway: {
    title: 'Four zones, left to right',
    body: 'A lengthwise section shows power moving left to right through four zones: the <b>controller, motor, gearbox and output</b>. Everything attaches to the 3D-printed motor housing, which forms the frame for the whole assembly.',
    fact: 'Controller → motor → gearbox → output',
  },
  exploded: {
    title: 'Printed and bought parts',
    body: 'Pulled apart along its axis, the build separates into <b>3D-printed PLA parts</b> and bought-in hardware: the motor, bearings, controller and fasteners. Printed parts join with M3 button-head screws into brass heat-set inserts. A single-stage actuator has 13 printed parts.',
    fact: 'PLA · M3 screws · brass inserts',
  },
  controller: {
    title: 'Controller and magnetic encoder',
    body: 'An <b>ODrive S1</b> field-oriented control driver sits under the rim of a printed cover, screwed to the housing with M3 screws. Its on-board magnetic encoder reads a magnet held on the end of the rotor by a printed holder, so the controller always knows the rotor\'s exact angle.',
    fact: 'ODrive S1 · FOC · magnetic encoder',
  },
  motor: {
    title: 'Outer-rotor brushless motor',
    body: 'The copper-wound iron stator stays fixed to the housing while a metal bell carrying permanent magnets spins around its outside. Placing the magnets at a <b>larger radius</b> gives more torque for the motor\'s size. A printed adapter screws into tapped holes in the bell to turn the first sun gear.',
    fact: 'Outer-rotor BLDC · fixed stator',
  },
  gearbox: {
    title: 'Inside a planetary stage',
    body: 'The motor adapter turns a central 19-tooth sun gear, driving three 29-tooth planets inside a fixed 77-tooth internal ring. Because the ring stays still, the planets <b>walk around inside it</b>, turning the two-part carrier. Seven MR105ZZ ball bearings carry the planets and the sun.',
    fact: '19 · 29 · 77 teeth · mod 1.2 mm',
  },
  ratio: {
    title: 'Single-stage gear ratio',
    body: 'With the ring gear fixed, a planetary stage\'s ratio is 1 + ring/sun, giving <b>1 + 77/19 = 5.05 : 1</b>. The sun turns 5.05 times for each full turn of the carrier, trading speed for roughly five times the torque, minus friction.',
  },
  stack: {
    title: 'Stacking identical stages',
    body: 'Every 20 mm stage is identical and adds seven printed parts, with each ring turned 45° so its screws line up with the inserts below. Each carrier drives the next sun gear, so <b>ratios multiply</b>: 5.05, 25.5, 129 and 652 : 1 at four stages.',
  },
  unstack: {
    title: 'Trading torque for speed',
    body: 'More reduction is not always better. Removing stages trades torque back for <b>higher output speed</b> while saving 20 mm of length and seven printed parts per stage. Fewer stages mean a faster, lighter, shorter joint with less friction.',
  },
  output: {
    title: 'Output bearing and connector',
    body: 'A 61812 thin-section ball bearing, pressed into the end cap, runs around the end connector, which couples to the last stage\'s carrier. Because the bearing carries external loads, the gears <b>only carry torque</b>. Four brass inserts on the connector bolt directly to the next robot link.',
    fact: '61812 bearing · 60 × 78 × 10 mm',
  },
  finish: {
    title: 'From current to torque',
    body: 'Current enters the ODrive S1, spins the outer-rotor motor, steps down through the stacked planetary stages and leaves as a <b>slow, strong turn</b> at the end connector. Use the controls to slice, explode and restack the assembly yourself.',
  },
} satisfies Record<string, { title: string; body: string; fact?: string }>;
