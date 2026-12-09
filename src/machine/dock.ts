import { type Box3, type Camera, Vector3 } from 'three';
import type { DemoInfo, DemoStatus } from './guided.ts';
import type { Profile } from './profiles.ts';

const html = String.raw;
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The guided demos as the dock gives them to the page. */
export interface DockDemos {
  list: DemoInfo[];
  /** The demo under way, or null for free movement. */
  active(): string | null;
  select(id: string | null): void;
  status(): DemoStatus | null;
  /** How to look at the demo under way (see ArmDemos.view). */
  view(): { target: Vector3; direction: Vector3; box: Box3 } | null;
}

const CHART = { width: 240, height: 64, pad: 4 };

/**
 * The dock at the bottom of the page: free movement or one of the guided demos, and for a demo
 * what it shows, the step it's on, and (for easing) the speed profiles. Points the demo names (A
 * and B) are labelled in the view. Returns what to call every frame.
 */
export function buildDock(demos: DockDemos, freeHint: string, canvas: HTMLCanvasElement, camera: Camera): () => void {
  const dock = document.createElement('section');
  dock.className = 'card dock';
  dock.setAttribute('aria-label', 'Demos');
  dock.innerHTML = html`
    <div class="segmented dock-modes" role="group" aria-label="Mode">
      <button type="button" data-demo="">Free move</button>
      ${demos.list.map((d) => html`<button type="button" data-demo="${d.id}">${escape(d.title)}</button>`).join('')}
    </div>
    <div class="dock-body">
      <p class="dock-text"></p>
      <div class="dock-live">
        <ol class="dock-steps"></ol>
        <svg class="dock-chart" viewBox="0 0 ${CHART.width} ${CHART.height}" aria-hidden="true"></svg>
      </div>
    </div>`;
  const labels = document.createElement('div');
  labels.className = 'demo-labels';
  // Labels just over the canvas; the dock with the page's cards, over the arm's handle, and under the loading screen.
  canvas.after(labels);
  (document.querySelector('#loading') ?? document.body.lastElementChild!).before(dock);

  const text = dock.querySelector<HTMLElement>('.dock-text')!;
  const live = dock.querySelector<HTMLElement>('.dock-live')!;
  const steps = dock.querySelector<HTMLOListElement>('.dock-steps')!;
  const chart = dock.querySelector<SVGSVGElement>('.dock-chart')!;
  const buttons = [...dock.querySelectorAll<HTMLButtonElement>('[data-demo]')];
  for (const button of buttons) button.addEventListener('click', () => demos.select(button.dataset.demo || null));

  let shown: string | null | undefined;
  let shownSteps = '';
  let shownStep = -2;
  let chartFor: Profile[] | null = null;
  const point = new Vector3();

  return () => {
    const active = demos.active();
    const status = demos.status();
    if (active !== shown) {
      shown = active;
      for (const button of buttons) button.setAttribute('aria-pressed', String((button.dataset.demo || null) === active));
      const info = demos.list.find((d) => d.id === active);
      text.textContent = info ? info.summary : freeHint;
      dock.classList.toggle('guided', !!info);
      shownSteps = '';
      chartFor = null;
      chart.replaceChildren();
    }
    live.hidden = !status;
    if (status) {
      const list = status.steps.join('\n');
      if (list !== shownSteps) {
        shownSteps = list;
        shownStep = -2;
        steps.innerHTML = status.steps.map((s) => html`<li>${escape(s)}</li>`).join('');
      }
      if (status.step !== shownStep) {
        shownStep = status.step;
        [...steps.children].forEach((li, i) => li.classList.toggle('on', i === status.step));
      }
      chart.toggleAttribute('hidden', !status.chart);
      if (status.chart) {
        const rebuild = chartFor !== status.chart.profiles;
        chartFor = status.chart.profiles;
        drawChart(chart, status.chart, rebuild);
      }
    }

    // Labels on the points the demo names, where they are on screen.
    const rect = canvas.getBoundingClientRect();
    const wanted = status?.labels ?? [];
    while (labels.children.length < wanted.length) labels.append(Object.assign(document.createElement('span'), { className: 'demo-label' }));
    [...labels.children].forEach((el, i) => {
      const label = wanted[i];
      (el as HTMLElement).hidden = !label;
      if (!label) return;
      el.textContent = label.text;
      point.copy(label.at).project(camera);
      (el as HTMLElement).style.translate = `${rect.left + ((point.x + 1) / 2) * rect.width}px ${rect.top + ((1 - point.y) / 2) * rect.height}px`;
    });
  };
}

/** The speed profiles' curves, the running one picked out, and a cursor at how far through it is. */
function drawChart(svg: SVGSVGElement, { profiles, active, t }: NonNullable<DemoStatus['chart']>, rebuild: boolean): void {
  const { width, height, pad } = CHART;
  const top = Math.max(...profiles.flatMap((p) => Array.from({ length: 41 }, (_, i) => p.velocity(i / 40))));
  const x = (u: number) => pad + u * (width - 2 * pad);
  const y = (v: number) => height - pad - (v / top) * (height - 2 * pad);
  if (rebuild) {
    svg.innerHTML =
      html`<line class="axis" x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" />` +
      profiles
        .map((p) => {
          // Constant speed jumps at its ends: draw the jump as an upright.
          const points = [[0, 0], ...Array.from({ length: 81 }, (_, i) => [i / 80, p.velocity(i / 80)]), [1, 0]];
          return html`<polyline class="curve" points="${points.map(([u, v]) => `${x(u).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}" />`;
        })
        .join('') +
      html`<circle class="cursor" r="3.5" />`;
  }
  svg.querySelectorAll('.curve').forEach((curve, i) => curve.classList.toggle('on', i === active));
  const cursor = svg.querySelector('.cursor')!;
  cursor.setAttribute('cx', x(t).toFixed(1));
  cursor.setAttribute('cy', y(profiles[active].velocity(Math.min(t, 0.999))).toFixed(1));
}
