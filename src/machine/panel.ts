import type { SectionMode } from '../actuator/section.ts';
import { reveal } from '../ui/reveal.ts';

export interface MachineViewState {
  playing: boolean;
  section: SectionMode;
  /** Height of the top-down cut, 0 = bottom of the model, 1 = top. */
  cutHeight: number;
  /** 0 = assembled, 1 = fully exploded. */
  explode: number;
}

/** A slider (a joint's, or the arm's target's): its travel, in the units shown (degrees or mm). */
export interface Slider {
  label: string;
  min: number;
  max: number;
  unit: '°' | 'mm';
}

export interface PanelEvents {
  onChange(): void;
  onSlider(index: number, value: number): void;
  onReset(): void;
  onGroupVisible(id: string, visible: boolean): void;
  onGroupHover(id: string | null): void;
}

const html = String.raw;
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Builds the control panel (motion, sliders, section if `content.sections`, part groups) in the actuator's style, and
 * returns what keeps it in sync: `sync` for `state`, `showSliders` for the sliders' values.
 */
export function buildPanel(
  panel: HTMLElement,
  state: MachineViewState,
  content: { slidersTitle: string; sliders: Slider[]; groups: { id: string; label: string }[]; hint: string; sections: boolean },
  events: PanelEvents,
) {
  const step = (j: Slider) => (j.unit === 'mm' ? (j.max - j.min > 50 ? 0.5 : 0.1) : 1);
  panel.innerHTML = html`
    <div class="group">
      <h2>Motion</h2>
      <div class="row">
        <button class="button" data-action="play"></button>
        <button class="button" data-action="reset">Reset</button>
      </div>
      <p class="readout hint">${escape(content.hint)}</p>
    </div>
    <div class="group">
      <h2>${escape(content.slidersTitle)}</h2>
      ${content.sliders
        .map(
          (j, i) => html`<label class="slider"><span>${escape(j.label)} <output data-out="slider-${i}"></output></span>
            <input type="range" min="${j.min}" max="${j.max}" step="${step(j)}" data-slider="${i}" />
          </label>`,
        )
        .join('')}
    </div>
    <div class="group">
      ${content.sections
        ? html`<h2>Section</h2>
      <div class="segmented" role="group" aria-label="Section cut">
        <button data-section="off">Off</button>
        <button data-section="half">Half</button>
        <button data-section="quarter">Quarter</button>
        <button data-section="top">Top</button>
      </div>
      <label class="slider" data-show="top" hidden><span>Cut height <output data-out="cutHeight"></output></span>
        <input type="range" min="0" max="1" step="0.005" data-input="cutHeight" />
      </label>`
        : html`<h2>View</h2>`}
      <label class="slider"><span>Explode <output data-out="explode"></output></span>
        <input type="range" min="0" max="1" step="0.01" data-input="explode" />
      </label>
    </div>
    <div class="group">
      <h2>Parts</h2>
      <ul class="parts">
        ${content.groups
          .map(
            (g) => html`<li data-group="${escape(g.id)}">
              <input type="checkbox" id="show-${escape(g.id)}" checked />
              <div><label for="show-${escape(g.id)}">${escape(g.label)}</label></div>
            </li>`,
          )
          .join('')}
      </ul>
    </div>`;

  const $ = <T extends Element>(selector: string) => panel.querySelector<T>(selector)!;
  const input = (key: 'explode' | 'cutHeight') => $<HTMLInputElement>(`[data-input="${key}"]`);
  const sliderInputs = [...panel.querySelectorAll<HTMLInputElement>('[data-slider]')];
  const sliderOutputs = content.sliders.map((_, i) => $<HTMLOutputElement>(`[data-out="slider-${i}"]`));

  for (const key of content.sections ? (['explode', 'cutHeight'] as const) : (['explode'] as const)) {
    input(key).addEventListener('input', (e) => {
      state[key] = Number((e.target as HTMLInputElement).value);
      events.onChange();
    });
  }
  sliderInputs.forEach((slider, i) => slider.addEventListener('input', () => events.onSlider(i, Number(slider.value))));
  $('[data-action="play"]').addEventListener('click', () => {
    state.playing = !state.playing;
    events.onChange();
  });
  $('[data-action="reset"]').addEventListener('click', () => events.onReset());
  panel.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((b) =>
    b.addEventListener('click', () => {
      state.section = b.dataset.section as SectionMode;
      events.onChange();
    }),
  );
  panel.querySelectorAll<HTMLLIElement>('[data-group]').forEach((li) => {
    const id = li.dataset.group!;
    li.querySelector('input')!.addEventListener('change', (e) => events.onGroupVisible(id, (e.target as HTMLInputElement).checked));
    li.addEventListener('pointerenter', () => events.onGroupHover(id));
    li.addEventListener('pointerleave', () => events.onGroupHover(null));
  });

  const shown: string[] = [];
  return {
    /** Push state into the controls (called after any change). */
    sync() {
      $('[data-action="play"]').textContent = state.playing ? 'Pause' : 'Play';
      input('explode').value = String(state.explode);
      $('[data-out="explode"]').textContent = `${Math.round(state.explode * 100)}%`;
      if (!content.sections) return;
      input('cutHeight').value = String(state.cutHeight);
      $('[data-out="cutHeight"]').textContent = `${Math.round(state.cutHeight * 100)}%`;
      reveal($<HTMLElement>('[data-show="top"]'), state.section === 'top');
      panel.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.section === state.section)),
      );
    },
    /** Show the sliders' values (in their units), leaving alone a slider being dragged. */
    showSliders(values: number[]) {
      values.forEach((value, i) => {
        const slider = content.sliders[i];
        const text = slider.unit === 'mm' ? `${value.toFixed(slider.max - slider.min > 500 ? 0 : 1)} mm` : `${Math.round(value)}°`;
        if (shown[i] === text) return;
        shown[i] = text;
        sliderOutputs[i].textContent = text;
        if (!sliderInputs[i].matches(':active')) sliderInputs[i].value = String(value);
      });
    },
  };
}
