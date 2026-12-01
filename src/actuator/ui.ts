import { SUBSYSTEMS, type Subsystem } from './assembly.ts';
import { REDUCTION } from './kinematics.ts';
import { MAX_STAGES } from './stacking.ts';
import type { SectionMode } from './section.ts';
import { reveal } from '../ui/reveal.ts';

export interface ViewState {
  playing: boolean;
  /** Motor speed shown in the animation, rpm. */
  motorRpm: number;
  section: SectionMode;
  /** Height of the top-down cut, 0 = bottom of the model, 1 = top. */
  cutHeight: number;
  /** 0 = assembled, 1 = fully exploded. */
  explode: number;
  /** Stacked gearbox stages, 1..MAX_STAGES. */
  stages: number;
}

export interface UiEvents {
  onChange(): void;
  onSubsystemVisible(id: Subsystem, visible: boolean): void;
  onSubsystemHover(id: Subsystem | null): void;
}

const html = String.raw;

/** Builds the control panel and keeps it in sync with `state`. */
export function buildPanel(panel: HTMLElement, state: ViewState, events: UiEvents) {
  panel.innerHTML = html`
    <div class="group">
      <h2>Motion</h2>
      <div class="row">
        <button class="button" data-action="play"></button>
        <span class="readout" data-out="speeds"></span>
      </div>
      <label class="slider"><span>Motor speed <output data-out="rpm"></output></span>
        <input type="range" min="0" max="240" step="1" data-input="motorRpm" />
      </label>
    </div>
    <div class="group">
      <h2>Gearbox stages</h2>
      <div class="row">
        <div class="stepper" role="group" aria-label="Gearbox stages">
          <button class="button" data-action="remove-stage" aria-label="Remove a stage">−</button>
          <div class="pips" aria-hidden="true">${'<i></i>'.repeat(MAX_STAGES)}</div>
          <button class="button" data-action="add-stage" aria-label="Add a stage">+</button>
        </div>
        <span class="readout" data-out="reduction" aria-live="polite"></span>
      </div>
    </div>
    <div class="group">
      <h2>Section</h2>
      <div class="segmented" role="group" aria-label="Section cut">
        <button data-section="off">Off</button>
        <button data-section="half">Half</button>
        <button data-section="quarter">Quarter</button>
        <button data-section="top">Top</button>
      </div>
      <label class="slider" data-show="top" hidden><span>Cut height <output data-out="cutHeight"></output></span>
        <input type="range" min="0" max="1" step="0.005" data-input="cutHeight" />
      </label>
      <label class="slider"><span>Explode <output data-out="explode"></output></span>
        <input type="range" min="0" max="1" step="0.01" data-input="explode" />
      </label>
    </div>
    <div class="group">
      <h2>Parts</h2>
      <ul class="parts">
        ${SUBSYSTEMS.map(
          (s) => html`<li data-subsystem="${s.id}">
            <input type="checkbox" id="show-${s.id}" checked />
            <div><label for="show-${s.id}">${s.label}</label><small>${s.detail}</small></div>
          </li>`,
        ).join('')}
      </ul>
    </div>`;

  const $ = <T extends Element>(selector: string) => panel.querySelector<T>(selector)!;
  const input = (key: 'motorRpm' | 'explode' | 'cutHeight') => $<HTMLInputElement>(`[data-input="${key}"]`);

  for (const key of ['motorRpm', 'explode', 'cutHeight'] as const) {
    input(key).addEventListener('input', (e) => {
      state[key] = Number((e.target as HTMLInputElement).value);
      events.onChange();
    });
  }
  $('[data-action="play"]').addEventListener('click', () => {
    state.playing = !state.playing;
    events.onChange();
  });
  const changeStages = (by: number) => {
    state.stages = Math.min(MAX_STAGES, Math.max(1, state.stages + by));
    events.onChange();
  };
  $('[data-action="add-stage"]').addEventListener('click', () => changeStages(1));
  $('[data-action="remove-stage"]').addEventListener('click', () => changeStages(-1));
  panel.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((b) =>
    b.addEventListener('click', () => {
      state.section = b.dataset.section as SectionMode;
      events.onChange();
    }),
  );
  panel.querySelectorAll<HTMLLIElement>('[data-subsystem]').forEach((li) => {
    const id = li.dataset.subsystem as Subsystem;
    li.querySelector('input')!.addEventListener('change', (e) =>
      events.onSubsystemVisible(id, (e.target as HTMLInputElement).checked),
    );
    li.addEventListener('pointerenter', () => events.onSubsystemHover(id));
    li.addEventListener('pointerleave', () => events.onSubsystemHover(null));
  });

  /** Push state into the controls (called after any change, including animated ones). */
  return function sync() {
    $('[data-action="play"]').textContent = state.playing ? 'Pause' : 'Play';
    input('motorRpm').value = String(state.motorRpm);
    input('explode').value = String(state.explode);
    input('cutHeight').value = String(state.cutHeight);
    $('[data-out="cutHeight"]').textContent = `${Math.round(state.cutHeight * 100)}%`;
    reveal($<HTMLElement>('[data-show="top"]'), state.section === 'top');
    const ratio = REDUCTION ** state.stages;
    $('[data-out="reduction"]').innerHTML = `<b>${ratio.toFixed(ratio < 100 ? 2 : 0)} : 1</b>`;
    panel.querySelectorAll('.pips i').forEach((pip, i) => pip.classList.toggle('on', i < state.stages));
    $<HTMLButtonElement>('[data-action="add-stage"]').disabled = state.stages >= MAX_STAGES;
    $<HTMLButtonElement>('[data-action="remove-stage"]').disabled = state.stages <= 1;
    $('[data-out="rpm"]').textContent = `${state.motorRpm} rpm`;
    $('[data-out="explode"]').textContent = `${Math.round(state.explode * 100)}%`;
    $('[data-out="speeds"]').innerHTML = `output <b>${(state.motorRpm / REDUCTION ** state.stages).toFixed(state.stages > 2 ? 2 : 1)}</b> rpm`;
    panel.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.section === state.section)),
    );
  };
}
