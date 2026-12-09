import { type Camera, Vector3 } from 'three';
import type { Kinematics } from './kinematics.ts';
import type { Machine } from './machine.ts';

/** A motor to put a scope on: what it is, and the part its shaft turns (whose gearing gives its speed). */
export interface MotorDef {
  label: string;
  kind: string;
  /** Names the part that turns with the motor's shaft: its rotor, or the pulley or screw on it. */
  shaft: RegExp;
}

const html = String.raw;
/** Seconds of history the plots show. */
const WINDOW = 6;
/** Seconds between samples. */
const SAMPLE = 1 / 60;
/** Smoothing time constants for speed and acceleration, from finite differences of the shaft angle. */
const SPEED_SMOOTHING = 0.05;
const ACCEL_SMOOTHING = 0.1;
const PLOT = { width: 260, height: 50 };
const TURN = 2 * Math.PI;

interface Sample {
  t: number;
  /** Shaft angle commanded and reached, in turns; speed in rpm; acceleration in turns/s². */
  command: number;
  angle: number;
  speed: number;
  accel: number;
}

interface Motor extends MotorDef {
  rates: [number, number][];
  centre(out: Vector3): Vector3;
  samples: Sample[];
  pin: HTMLButtonElement;
}

/**
 * A pin on each motor; clicking one opens a scope on it: what drives what, live readouts, and
 * rolling plots of its shaft's angle (commanded and reached), speed and acceleration. Every motor
 * is sampled all the time, so a scope opens on history. `onOpen` is told when the scope opens, so
 * the page can close what it would cover. Returns what to call each frame with the joints'
 * commanded and reached values, and a way to close the scope.
 */
export function buildMotorScope(
  defs: MotorDef[],
  machine: Machine,
  kinematics: Kinematics,
  canvas: HTMLCanvasElement,
  camera: Camera,
  onOpen: () => void,
): { update(dt: number, targets: ArrayLike<number>, q: ArrayLike<number>): void; close(): void } {
  const pins = document.createElement('div');
  pins.className = 'motor-pins';
  canvas.after(pins);
  const card = document.createElement('section');
  card.className = 'card scope';
  card.hidden = true;
  card.setAttribute('aria-label', 'Motor scope');
  card.innerHTML = html`
    <header class="scope-head">
      <div><p class="eyebrow scope-kind"></p><h2 class="scope-name"></h2></div>
      <button type="button" class="close" aria-label="Close motor scope">×</button>
    </header>
    <dl class="scope-read"></dl>
    ${['Shaft angle', 'Speed', 'Acceleration'].map((title) => html`
      <figure class="scope-plot">
        <figcaption><span>${title}</span><output></output></figcaption>
        <svg viewBox="0 0 ${PLOT.width} ${PLOT.height}" preserveAspectRatio="none" aria-hidden="true">
          <line class="zero" x1="0" x2="${PLOT.width}" />
          <polyline class="command" /><polyline class="trace" />
        </svg>
      </figure>`).join('')}
    <p class="scope-note">Dashed: where it's told to be.</p>`;
  (document.querySelector('#loading') ?? document.body.lastElementChild!).before(card);
  const name = card.querySelector<HTMLElement>('.scope-name')!;
  const kind = card.querySelector<HTMLElement>('.scope-kind')!;
  const read = card.querySelector<HTMLElement>('.scope-read')!;
  const plots = [...card.querySelectorAll<HTMLElement>('.scope-plot')].map((figure) => ({
    value: figure.querySelector('output')!,
    zero: figure.querySelector<SVGLineElement>('.zero')!,
    command: figure.querySelector<SVGPolylineElement>('.command')!,
    trace: figure.querySelector<SVGPolylineElement>('.trace')!,
  }));
  card.querySelector('.close')!.addEventListener('click', () => select(null));

  const motors: Motor[] = [];
  for (const def of defs) {
    const turning = machine.turning(def.shaft);
    if (!turning) {
      console.warn(`No turning part matches ${def.shaft} for the ${def.label} motor`);
      continue;
    }
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'motor-pin';
    pin.setAttribute('aria-label', `${def.label} motor scope`);
    pin.innerHTML = html`<span>${def.label}</span>`;
    pins.append(pin);
    const motor: Motor = { ...def, ...turning, samples: [], pin };
    pin.addEventListener('click', () => select(selected === motor ? null : motor));
    motors.push(motor);
  }

  let selected: Motor | null = null;
  let time = 0;
  let sinceSample = SAMPLE;
  const point = new Vector3();
  const shaft = (rates: [number, number][], values: ArrayLike<number>) => rates.reduce((sum, [j, rate]) => sum + rate * values[j], 0) / TURN;

  function select(motor: Motor | null): void {
    selected = motor;
    card.hidden = !motor;
    for (const m of motors) m.pin.classList.toggle('on', m === motor);
    machine.pick(motor?.shaft ?? null);
    if (!motor) return;
    onOpen();
    kind.textContent = motor.kind;
    name.textContent = `${motor.label} motor`;
  }

  /** What the motor turns, how geared, and where that is now. */
  function readouts(motor: Motor, q: ArrayLike<number>): string {
    const rows = motor.rates.map(([j, rate]) => {
      const joint = kinematics.joints[j];
      const revolute = joint.type === 'revolute';
      const value = revolute ? `${((q[j] * 180) / Math.PI).toFixed(1)}°` : `${q[j].toFixed(1)} mm`;
      // Turns of the motor per turn of a joint, or millimetres of travel per turn of the motor.
      const gearing = revolute ? `${Math.abs(rate).toFixed(1)}:1` : `${(TURN / Math.abs(rate)).toFixed(0)} mm/turn`;
      return [`${joint.label} · ${gearing}`, value];
    });
    return rows.map(([term, value]) => html`<div><dt>${term}</dt><dd>${value}</dd></div>`).join('');
  }

  function draw(motor: Motor): void {
    const { samples } = motor;
    const last = samples[samples.length - 1];
    const x = (t: number) => (PLOT.width * (t - (last.t - WINDOW))) / WINDOW;
    const series: [keyof Sample, keyof Sample | null, number, (v: number) => string][] = [
      ['angle', 'command', 0.05, (v) => `${v.toFixed(2)} turns`],
      ['speed', null, 10, (v) => `${Math.round(v)} rpm`],
      ['accel', null, 1, (v) => `${v.toFixed(1)} turns/s²`],
    ];
    series.forEach(([key, commandKey, span, format], i) => {
      const plot = plots[i];
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of samples) {
        lo = Math.min(lo, s[key], commandKey ? s[commandKey] : s[key]);
        hi = Math.max(hi, s[key], commandKey ? s[commandKey] : s[key]);
      }
      // Speed and acceleration about zero; the angle about where it's been. Never so zoomed in that noise fills it.
      if (!commandKey) [lo, hi] = [Math.min(lo, 0), Math.max(hi, 0)];
      const middle = (lo + hi) / 2;
      const half = Math.max(hi - lo, span) / 2 + 0.08 * Math.max(hi - lo, span);
      const y = (v: number) => (PLOT.height * (middle + half - v)) / (2 * half);
      const line = (k: keyof Sample) => samples.map((s) => `${x(s.t).toFixed(1)},${y(s[k]).toFixed(1)}`).join(' ');
      plot.trace.setAttribute('points', line(key));
      plot.command.setAttribute('points', commandKey ? line(commandKey) : '');
      plot.zero.toggleAttribute('hidden', !!commandKey);
      plot.zero.setAttribute('y1', y(0).toFixed(1));
      plot.zero.setAttribute('y2', y(0).toFixed(1));
      plot.value.textContent = format(last[key]);
    });
  }

  return {
    update(dt, targets, q) {
      time += dt;
      sinceSample += dt;
      if (dt > 0 && sinceSample >= SAMPLE) {
        const step = sinceSample;
        sinceSample = 0;
        for (const motor of motors) {
          const { samples } = motor;
          const previous = samples[samples.length - 1];
          const angle = shaft(motor.rates, q);
          const command = shaft(motor.rates, targets);
          let speed = 0;
          let accel = 0;
          if (previous) {
            speed = previous.speed + (1 - Math.exp(-step / SPEED_SMOOTHING)) * (((angle - previous.angle) / step) * 60 - previous.speed);
            accel = previous.accel + (1 - Math.exp(-step / ACCEL_SMOOTHING)) * ((speed - previous.speed) / 60 / step - previous.accel);
          }
          samples.push({ t: time, command, angle, speed, accel });
          while (samples[0].t < time - WINDOW) samples.shift();
        }
      }

      const rect = canvas.getBoundingClientRect();
      for (const motor of motors) {
        point.copy(motor.centre(point)).project(camera);
        const behind = point.z > 1;
        motor.pin.hidden = behind;
        motor.pin.style.translate = `${rect.left + ((point.x + 1) / 2) * rect.width}px ${rect.top + ((1 - point.y) / 2) * rect.height}px`;
      }
      if (selected && selected.samples.length > 1) {
        read.innerHTML = readouts(selected, q);
        draw(selected);
      }
    },
    close: () => select(null),
  };
}
