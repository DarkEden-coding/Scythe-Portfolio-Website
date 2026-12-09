import { MathUtils, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { PickAndPlace, armReach } from './armDemo.ts';
import { AimGizmo } from './aimGizmo.ts';
import { ArmDemos } from './guided.ts';
import { IkSolver, type IkGoal } from './ik.ts';
import type { Slider } from './panel.ts';
import type { Motion, MotionContext } from './viewer.ts';

/** Fewest joints in the chain for the solver to also point the tool, not just place it. */
const APPROACH_JOINTS = 5;
/** IK iterations per frame: the goal moves little between frames, so a few are plenty. */
const ITERATIONS = 10;
/** Other poses tried per frame while the tool misses the goal (see IkSolver.solve). */
const RESTARTS = 2;

const html = String.raw;

/**
 * The arm's motion: the user sets only where the tool should go, never the joints. The goal is
 * moved by dragging a handle at it, turned by rings round it (see AimGizmo), set by the Target
 * sliders (forward, side and height from the base, and the tool's tilt and heading), or moved by
 * the pick-and-place demo; inverse kinematics turns it into the joints' targets every frame, and
 * the joints' springs ease the arm there.
 *
 * The handle moves the goal across the floor's plane (horizontally) at its height; its lift arrow,
 * or the handle with Shift held, moves it up and down. They sit over the canvas, so dragging them
 * never reaches the orbit controls, and pointer events work the same for touch.
 */
export function armMotion(context: MotionContext): Motion {
  const { kinematics, manifest, stage, targets, embedded } = context;
  if (!manifest.endEffector) throw new Error('machine.json: an arm needs an endEffector');
  const solver = new IkSolver(kinematics, manifest.endEffector.body, new Vector3(...manifest.endEffector.point));
  const base = kinematics.joints[solver.chain[0]].origin.clone();
  const reach = armReach(kinematics, solver, base);

  // With joints to spare, the solver also keeps the tool pointing along its own axis as it was:
  // from the last joint out to the tool point (or along the last joint, if the point is on it).
  const pointing = solver.chain.length >= APPROACH_JOINTS;
  const last = kinematics.joints[solver.chain[solver.chain.length - 1]];
  const toolAxis = new Vector3(...manifest.endEffector.point).sub(last.origin);
  if (toolAxis.length() < 1) toolAxis.copy(last.axis);
  toolAxis.normalize();
  const down = new Vector3(0, -1, 0);
  const approach = (direction: Vector3): IkGoal['approach'] =>
    pointing ? { axis: toolAxis, direction } : undefined;

  const demo = new PickAndPlace(kinematics, solver, approach(down));
  let wasPlaying = false;
  const home = [...targets];
  const goal: IkGoal = { position: solver.toolPoint(home), approach: approach(solver.toolDirection(home, toolAxis).normalize()) };
  const tool = new Vector3();
  /**
   * The user takes over: from the demo, the goal stays where it is and the tool keeps pointing as it
   * does now; otherwise the aim the user set stays, even where the arm can't quite point that way.
   */
  const takeOver = () => {
    leaveGuided();
    if (!context.state.playing) return;
    context.pause();
    goal.approach = approach(solver.toolDirection(targets, toolAxis).normalize());
    if (goal.approach) aimFrom(goal.approach.direction);
  };

  // The Target sliders: the goal from the base, mm. Forward is the way the arm faces at home.
  const forward = new Vector3(goal.position.x - base.x, 0, goal.position.z - base.z);
  if (forward.length() < 1) forward.set(1, 0, 0);
  forward.normalize();
  const side = new Vector3(-forward.z, 0, forward.x);

  // The guided demos (not in the projects page's cube, which plays the pick-and-place loop).
  const guided = embedded ? null : new ArmDemos({ kinematics, solver, stage, base, reach, forward, side, down: approach(down) });
  /** Back to free movement: the goal where the tool is, pointing as it does. */
  function leaveGuided() {
    if (!guided?.active) return;
    guided.select(null, targets);
    goal.position.copy(solver.toolPoint(targets));
    goal.approach = approach(solver.toolDirection(targets, toolAxis).normalize());
    if (goal.approach) aimFrom(goal.approach.direction);
  }
  const span = Math.round(reach / 10) * 10;
  const sliders: Slider[] = [
    { label: 'Forward', min: -span, max: span, unit: 'mm' },
    { label: 'Side', min: -span, max: span, unit: 'mm' },
    { label: 'Height', min: 0, max: Math.round((base.y + reach) / 10) * 10, unit: 'mm' },
  ];
  // With an arm that can point the tool, two more sliders set which way: tilt from level
  // (down is -90°) and heading from forward, towards the side, both degrees.
  if (pointing) sliders.push({ label: 'Tilt', min: -90, max: 90, unit: '°' }, { label: 'Heading', min: -180, max: 180, unit: '°' });
  /** The tool's aim, degrees, kept apart from its direction so the heading holds while it points straight up or down. */
  const aim = { tilt: 0, heading: 0 };
  const aimFrom = (direction: Vector3) => {
    aim.tilt = MathUtils.radToDeg(Math.asin(MathUtils.clamp(direction.y, -1, 1)));
    const f = direction.dot(forward);
    const s = direction.dot(side);
    if (Math.hypot(f, s) > 1e-3) aim.heading = MathUtils.radToDeg(Math.atan2(s, f));
  };
  const aimAt = () => {
    const tilt = MathUtils.degToRad(aim.tilt);
    const heading = MathUtils.degToRad(aim.heading);
    const direction = new Vector3()
      .addScaledVector(forward, Math.cos(tilt) * Math.cos(heading))
      .addScaledVector(side, Math.cos(tilt) * Math.sin(heading));
    direction.y = Math.sin(tilt);
    goal.approach = approach(direction);
  };
  if (goal.approach) aimFrom(goal.approach.direction);
  // Rings at the goal to tilt and turn the tool, as the last two sliders do.
  const gizmo = pointing
    ? new AimGizmo(stage, forward, side, {
        aim: () => aim,
        grab: takeOver,
        turn(next) {
          Object.assign(aim, next);
          aimAt();
        },
      })
    : null;
  const offset = new Vector3();
  const targetValues = (): number[] => {
    offset.subVectors(goal.position, base);
    return [offset.dot(forward), offset.dot(side), goal.position.y, aim.tilt, aim.heading].slice(0, sliders.length);
  };

  // The handle, its lift arrow, and guides: a line from the tool to the goal while it can't
  // reach, and one down to the floor to show how high the goal is.
  const overlay = document.createElement('div');
  overlay.className = 'ik';
  overlay.innerHTML = html`
    <svg aria-hidden="true"><line class="ik-reach" /><line class="ik-drop" /><circle class="ik-foot" r="3" /></svg>
    <button class="ik-handle" type="button" aria-label="Drag to move the arm's tool; hold Shift to move it up and down"></button>
    <button class="ik-lift" type="button" aria-label="Drag to move the arm's tool up and down">↕</button>`;
  // Under the page's cards, over the canvas.
  stage.renderer.domElement.after(overlay);
  const [handle, lift] = [overlay.querySelector<HTMLElement>('.ik-handle')!, overlay.querySelector<HTMLElement>('.ik-lift')!];
  const [reachLine, dropLine, foot] = ['.ik-reach', '.ik-drop', '.ik-foot'].map((s) => overlay.querySelector<SVGElement>(s)!);

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const plane = new Plane();
  const hit = new Vector3();
  const normal = new Vector3();
  let dragging: 'move' | 'lift' | null = null;

  /** The pointer's ray, from a client position. */
  const rayAt = (x: number, y: number) => {
    const rect = stage.renderer.domElement.getBoundingClientRect();
    pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, stage.camera);
    return raycaster.ray;
  };

  const drag = (e: PointerEvent) => {
    if (!dragging) return;
    const ray = rayAt(e.clientX, e.clientY);
    const p = goal.position;
    if (dragging === 'lift' || e.shiftKey) {
      // Up and down the vertical line through the goal: the point on it nearest the ray.
      const w0 = new Vector3().subVectors(ray.origin, p);
      const d = ray.direction;
      const b = d.y;
      const denominator = 1 - b * b;
      if (denominator > 1e-4) p.y = Math.max(0, p.y + (w0.y - b * w0.dot(d)) / denominator);
    } else {
      // Across the horizontal plane at the goal's height, or the plane facing the camera when the
      // view is too level for that to be steady.
      if (Math.abs(ray.direction.y) > 0.15) plane.setFromNormalAndCoplanarPoint(normal.set(0, 1, 0), p);
      else plane.setFromNormalAndCoplanarPoint(stage.camera.getWorldDirection(normal), p);
      if (ray.intersectPlane(plane, hit)) p.copy(hit);
      p.y = Math.max(0, p.y);
    }
    // Keep it within a little past the arm's reach, so it can't be lost off screen.
    const offset = p.clone().sub(base);
    if (offset.length() > 1.15 * reach) p.copy(base).addScaledVector(offset.normalize(), 1.15 * reach);
  };

  for (const [element, kind] of [[handle, 'move'], [lift, 'lift']] as const) {
    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      element.setPointerCapture(e.pointerId);
      dragging = kind;
      takeOver();
      overlay.classList.add('dragging');
    });
    element.addEventListener('pointermove', drag);
    const end = () => {
      dragging = null;
      overlay.classList.remove('dragging');
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
  }

  const place = (element: Element, p: Vector3) => {
    const [x, y] = project(p);
    // The translate property, not transform: the hover's scale applies after transform, so it would scale the offset too.
    (element as HTMLElement).style.translate = `${x}px ${y}px`;
  };
  const project = (p: Vector3): [number, number] => {
    const v = p.clone().project(stage.camera);
    const rect = stage.renderer.domElement.getBoundingClientRect();
    return [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height];
  };
  const setLine = (line: Element, a: [number, number], b: [number, number]) => {
    line.setAttribute('x1', String(a[0]));
    line.setAttribute('y1', String(a[1]));
    line.setAttribute('x2', String(b[0]));
    line.setAttribute('y2', String(b[1]));
  };

  return {
    smoothTime: 0.16,
    // The arm and its tool around each stop of the demo.
    reach: demo.bounds(0.05 * reach),
    hint: 'Play runs a pick-and-place loop. The Target sliders set where the pen goes.',
    dockHint: 'Drag the red handle to move the pen (↕ or Shift for height) and the rings round it to tilt and turn it. Drag elsewhere to orbit.',
    direct: () => !!guided?.active,
    demos: guided
      ? {
          list: guided.list,
          active: () => guided.active,
          select(id) {
            if (!id) return leaveGuided();
            context.pause();
            guided.select(id, targets);
          },
          status: () => guided.status(),
          view: () => guided.view(),
        }
      : undefined,
    controls: {
      title: 'Target',
      sliders,
      set(index, value) {
        takeOver();
        if (index >= 3) {
          if (index === 3) aim.tilt = value;
          else aim.heading = value;
          aimAt();
          return;
        }
        const v = targetValues();
        v[index] = value;
        goal.position.copy(base).addScaledVector(forward, v[0]).addScaledVector(side, v[1]);
        goal.position.y = v[2];
      },
      values: targetValues,
    },
    play(dt) {
      leaveGuided();
      if (!wasPlaying) demo.start(goal.position);
      wasPlaying = true;
      goal.approach = approach(down);
      aimFrom(down);
      demo.advance(dt, goal.position);
    },
    update(dt) {
      if (!context.state.playing) wasPlaying = false;
      if (guided?.active) return guided.advance(dt, targets);
      // Unless the demo is moving the goal along its path, try other poses if a joint limit leaves
      // the tool stuck short of the goal or pointing off.
      solver.solve(targets, goal, ITERATIONS, context.state.playing ? 0 : RESTARTS);
    },
    posed(q) {
      solver.toolPoint(q, tool);
      const show = !embedded && context.state.explode < 0.01 && !guided?.active;
      overlay.hidden = !show;
      gizmo?.update(goal.position, aim, show);
      if (!show) return;
      place(handle, goal.position);
      place(lift, goal.position);
      const at = project(goal.position);
      const floor = project(new Vector3(goal.position.x, 0, goal.position.z));
      setLine(dropLine, at, floor);
      foot.setAttribute('cx', String(floor[0]));
      foot.setAttribute('cy', String(floor[1]));
      setLine(reachLine, project(tool), at);
      reachLine.classList.toggle('on', tool.distanceTo(goal.position) > 0.02 * reach);
    },
    reset() {
      leaveGuided();
      wasPlaying = false;
      goal.position.copy(solver.toolPoint(home));
      goal.approach = approach(solver.toolDirection(home, toolAxis).normalize());
      if (goal.approach) aimFrom(goal.approach.direction);
    },
  };
}
