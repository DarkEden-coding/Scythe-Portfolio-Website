import { HIGHEST, LOWEST, type Subsystem } from './assembly.ts';
import type { Callout } from './callouts.ts';
import { REDUCTION } from './kinematics.ts';
import type { SectionMode } from './section.ts';
import { COPY } from './tourCopy.ts';
import type { ViewState } from './ui.ts';

type ChapterId = keyof typeof COPY;

/** What the view shows for one chapter of the explainer. Its text is in tourCopy.ts. */
export interface Scene {
  /** Part groups on show; the rest are hidden. */
  show: Subsystem[];
  highlight?: Subsystem;
  explode: number;
  section: SectionMode;
  /** Camera direction in degrees: azimuth from the front towards the output end, and elevation. */
  view: [number, number];
  motorRpm: number;
  /** Stage counts to step through, the first straight away, then one every `STAGE_STEP` seconds. */
  stages: number[];
  /** Top-down cut height (0..1) for section 'top', which cuts across the axis. */
  cut?: number;
  /** A live readout under the text: motor and output speed, or the stacked ratio. */
  readout?: 'speeds' | 'ratio';
  /** Labels pointing at the parts the text talks about. */
  callouts?: Callout[];
}

/** A callout naming parts by name (see Actuator.find), optionally only those of a group or stage. */
const point = (text: string, names: string[], only: Omit<Callout['target'], 'names'> = {}): Callout => ({
  text,
  target: { names, ...only },
});
const PLANETS = ['Planet Gear', 'Planet Gear (1)', 'Planet Gear (3)'];

/**
 * Cut height (see `Scene.cut`) across the gears, 38 mm up when assembled: through the middle of the
 * sun's bearing and the planets' upper bearings, so they show in section. A cut that lies on a
 * face (36 mm is where those bearings start) flickers between cutting it and not.
 */
const GEAR_CUT = (38 - LOWEST.y) / (HIGHEST.y - LOWEST.y);

const ALL: Subsystem[] = ['electronics', 'housing', 'motor', 'gearbox', 'output'];
const DRIVE: Subsystem[] = ['housing', 'motor', 'gearbox', 'output'];

/** The chapters, in order. The actuator lies on its side throughout, output end to the right. */
const SCENES: Record<ChapterId, Scene> = {
  overview: {
    show: ALL, explode: 0, section: 'off', view: [-24, 16], motorRpm: 20, stages: [1],
    callouts: [
      point('Controller', ['Odrive Cover']),
      point('Motor', ['Motor Housing']),
      point('Gearbox', ['Ring Segment']),
      point('Output', ['End Cap']),
    ],
  },
  cutaway: {
    show: ALL, explode: 0, section: 'half', view: [10, 12], motorRpm: 20, stages: [1],
    callouts: [
      point('ODrive S1', ['ODrive_S1 (12)']),
      point('Stator and rotor', ['Stator (3)']),
      point('Planetary stage', ['Sun Gear']),
      point('Output bearing', ['Bearing 61812']),
    ],
  },
  exploded: {
    show: ALL, explode: 1, section: 'off', view: [-16, 20], motorRpm: 12, stages: [1],
    callouts: [
      point('Printed in PLA', ['Carrier Top', 'End Cap']),
      point('Bought-in motor', ['Rotar (3)']),
      point('61812 bearing', ['Bearing 61812']),
      point('M3 screws into brass inserts', ['M3 screw'], { subsystem: 'electronics' }),
    ],
  },
  controller: {
    show: ['electronics', 'housing', 'motor'], highlight: 'electronics',
    explode: 0.8, section: 'off', view: [-26, 22], motorRpm: 12, stages: [1],
    callouts: [
      point('ODrive S1', ['ODrive_S1 (12)']),
      point('Printed cover', ['Odrive Cover']),
      point('Encoder magnet holder', ['Magnet Holder']),
    ],
  },
  motor: {
    show: ['motor'], highlight: 'motor', explode: 0.25, section: 'quarter', view: [-50, 24], motorRpm: 40, stages: [1],
    callouts: [
      point('Copper windings', ['Stator (3)']),
      point('Magnets', ['Rotar (1)']),
      point('Rotor bell', ['Rotar (3)']),
      point('Encoder magnet', ['Magnet Holder']),
    ],
  },
  // Cut across the axis through the gears, seen from the output end.
  gearbox: {
    show: ['gearbox'], explode: 0, section: 'top', cut: GEAR_CUT, view: [62, 22], motorRpm: 40, stages: [1],
    callouts: [
      point('Sun · 19 teeth', ['Sun Gear']),
      point('Planets · 29 teeth', PLANETS),
      point('Ring · 77 teeth', ['Ring Segment']),
      point('Carrier', ['Carrier Top']),
    ],
  },
  ratio: {
    show: ['gearbox'], explode: 0, section: 'top', cut: GEAR_CUT, view: [84, 8], motorRpm: 60, stages: [1], readout: 'speeds',
    callouts: [
      point('Sun · input', ['Sun Gear']),
      point('Ring · held still', ['Ring Segment']),
      point('Carrier · output', ['Carrier Top']),
    ],
  },
  stack: {
    show: DRIVE, explode: 0.08, section: 'off', view: [12, 22], motorRpm: 40, stages: [1, 2, 3, 4], readout: 'ratio',
    callouts: [
      point('Ring segments, each turned 45°', ['Ring Segment']),
      point('End cap and output ride on top', ['End Cap']),
    ],
  },
  unstack: {
    show: DRIVE, explode: 0.08, section: 'off', view: [12, 22], motorRpm: 40, stages: [4, 3, 2, 1], readout: 'ratio',
    callouts: [point('20 mm and 7 printed parts a stage', ['Ring Segment'])],
  },
  output: {
    show: ['output'], explode: 0.3, section: 'quarter', view: [58, 20], motorRpm: 20, stages: [1],
    callouts: [
      point('61812 bearing', ['Bearing 61812']),
      point('End connector', ['End Connector']),
      point('Brass inserts for the next link', ['M3 insert'], { subsystem: 'output' }),
    ],
  },
  finish: {
    show: ALL, explode: 0, section: 'quarter', view: [-24, 16], motorRpm: 20, stages: [1],
    callouts: [point('Current in', ['Odrive Cover']), point('Torque out', ['End Connector'])],
  },
};

const CHAPTERS = (Object.keys(SCENES) as ChapterId[]).map((id) => {
  const copy: { title: string; body: string; fact?: string } = COPY[id];
  return { ...copy, scene: SCENES[id] };
});

/** Seconds between stage changes while stacking (adding one takes about 1.7 s). */
const STAGE_STEP = 2.6;

/** What the explainer drives in the rest of the viewer. */
export interface TourHost {
  state: ViewState;
  /** Animated stage count, for the ratio readout. */
  shownStages(): number;
  /** Before the first chapter. */
  begin(): void;
  /** Show a chapter's scene: `state` is already set; set visibility, highlight and camera. */
  enter(scene: Scene): void;
  /** After closing: put the viewer back as it was. */
  end(): void;
  /** `state` changed. */
  changed(): void;
}

const html = String.raw;
const ratioText = (stages: number) => {
  const ratio = REDUCTION ** stages;
  return ratio.toFixed(ratio < 100 ? 2 : 0);
};

/**
 * "How it works": a card that steps through the chapters while the view turns the actuator on its
 * side and hides, explodes, cuts and restacks it to match.
 */
export class Tour {
  active = false;
  private index = 0;
  /** Seconds into the current chapter. */
  private time = 0;
  private readoutKey = '';
  /** The card easing to a new chapter's height (see `resizeFrom`). */
  private resizing: Animation | null = null;
  private readonly $ = <T extends Element>(selector: string) => this.card.querySelector<T>(selector)!;

  constructor(
    private readonly card: HTMLElement,
    private readonly host: TourHost,
  ) {
    card.innerHTML = html`
      <div class="tour-head">
        <p class="eyebrow">How it works <span data-out="step"></span></p>
        <button class="close" data-action="close" aria-label="Close the explainer">×</button>
      </div>
      <div class="tour-text">
        <h2 data-out="title"></h2>
        <p class="tour-body" data-out="body"></p>
        <p class="tour-fact" data-out="fact"></p>
        <div class="tour-readout" data-out="readout" aria-live="polite"></div>
      </div>
      <div class="tour-nav">
        <div class="dots" role="group" aria-label="Chapters">
          ${CHAPTERS.map((c, i) => html`<button data-chapter="${i}" aria-label="${c.title}"></button>`).join('')}
        </div>
        <button class="button" data-action="back">Back</button>
        <button class="button primary" data-action="next"></button>
      </div>`;
    this.$('[data-action="close"]').addEventListener('click', () => this.close());
    this.$('[data-action="back"]').addEventListener('click', () => this.go(this.index - 1));
    this.$('[data-action="next"]').addEventListener('click', () =>
      this.index === CHAPTERS.length - 1 ? this.close() : this.go(this.index + 1),
    );
    card.querySelectorAll<HTMLButtonElement>('[data-chapter]').forEach((b) =>
      b.addEventListener('click', () => this.go(Number(b.dataset.chapter))),
    );
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowRight') this.go(this.index + 1);
      else if (e.key === 'ArrowLeft') this.go(this.index - 1);
    });
  }

  open(): void {
    if (this.active) return;
    this.active = true;
    this.host.begin();
    this.card.classList.add('open');
    this.card.inert = false;
    this.go(0, false);
    this.$<HTMLButtonElement>('[data-action="next"]').focus();
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.card.classList.remove('open');
    this.card.inert = true;
    this.host.end();
  }

  /** The current chapter's callouts. */
  get callouts(): Callout[] {
    return CHAPTERS[this.index].scene.callouts ?? [];
  }

  /** The most stages the chapter shows, which the camera frames from the start. */
  get framedStages(): number {
    return Math.max(...CHAPTERS[this.index].scene.stages);
  }

  /** Call every frame: steps the stage count and refreshes the readout. */
  update(dt: number): void {
    if (!this.active) return;
    const { scene } = CHAPTERS[this.index];
    const stepAt = (time: number) => Math.min(scene.stages.length - 1, Math.floor(time / STAGE_STEP));
    const before = stepAt(this.time);
    this.time += dt;
    const step = stepAt(this.time);
    if (step !== before) {
      this.host.state.stages = scene.stages[step];
      this.host.changed();
    }
    this.showReadout(scene);
  }

  /** Shows chapter `index`; `resize`: ease the card to its new height (not while it slides in). */
  private go(index: number, resize = true): void {
    if (index < 0 || index >= CHAPTERS.length) return;
    const before = this.card.getBoundingClientRect().height;
    this.index = index;
    this.time = 0;
    const { title, body, fact = '', scene } = CHAPTERS[index];
    Object.assign(this.host.state, {
      cutHeight: scene.cut ?? this.host.state.cutHeight,
      explode: scene.explode,
      section: scene.section,
      motorRpm: scene.motorRpm,
      playing: true,
      stages: scene.stages[0],
    });
    this.host.enter(scene);
    this.host.changed();

    this.$('[data-out="step"]').textContent = `${index + 1} / ${CHAPTERS.length}`;
    this.$('[data-out="title"]').textContent = title;
    this.$('[data-out="body"]').innerHTML = body;
    this.$<HTMLElement>('[data-out="fact"]').textContent = fact;
    this.$<HTMLElement>('[data-out="fact"]').hidden = !fact;
    this.readoutKey = '';
    this.showReadout(scene);
    this.$<HTMLButtonElement>('[data-action="back"]').disabled = index === 0;
    this.$('[data-action="next"]').textContent = index === CHAPTERS.length - 1 ? 'Explore it yourself' : 'Next';
    this.card.querySelectorAll('[data-chapter]').forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
    // Replay the text's entrance.
    const text = this.$<HTMLElement>('.tour-text');
    text.classList.remove('enter');
    void text.offsetWidth;
    text.classList.add('enter');
    if (resize) this.resizeFrom(before);
  }

  /** Eases the card from `before` (px) to its height with the new chapter, rather than jumping. */
  private resizeFrom(before: number): void {
    this.resizing?.cancel();
    this.resizing = null;
    this.card.style.overflow = '';
    const after = this.card.getBoundingClientRect().height;
    if (Math.abs(after - before) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.card.style.overflow = 'hidden';
    const resizing = this.card.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 350, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' });
    this.resizing = resizing;
    resizing.onfinish = () => {
      this.resizing = null;
      this.card.style.overflow = '';
    };
  }

  private showReadout(scene: Scene): void {
    const out = this.$<HTMLElement>('[data-out="readout"]');
    const { state } = this.host;
    let key = '';
    let content = '';
    if (scene.readout === 'speeds') {
      const output = state.motorRpm / REDUCTION ** state.stages;
      key = `${state.motorRpm}/${state.stages}`;
      content = html`<div class="flow"><span>Motor<b>${state.motorRpm} rpm</b></span><i>→</i><span>Output<b>${output.toFixed(1)} rpm</b></span><span>Torque<b>× ${ratioText(state.stages)}</b></span></div>`;
    } else if (scene.readout === 'ratio') {
      // Follows the stages as they arrive, not as they're asked for.
      const stages = Math.max(1, Math.round(this.host.shownStages()));
      key = String(stages);
      const factors = Array.from({ length: 4 }, (_, i) => html`<i class="${i < stages ? 'on' : ''}">${REDUCTION.toFixed(2)}</i>`).join('<em>×</em>');
      content = html`<div class="stack-ratio"><div class="factors">${factors}</div><b>${ratioText(stages)} : 1</b><small>${stages} stage${stages > 1 ? 's' : ''}</small></div>`;
    }
    out.hidden = !content;
    if (key === this.readoutKey) return;
    this.readoutKey = key;
    out.innerHTML = content;
  }
}
