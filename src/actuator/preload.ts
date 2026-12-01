import { planeCount, type Section, type SectionMode } from './section.ts';
import type { Stage } from './stage.ts';

/** One cut per clipping-plane count: shaders are built per count, so 'top' shares 'half''s. */
const MODES: SectionMode[] = ['off', 'half', 'quarter'];

/**
 * Builds the shaders for the cuts that aren't on screen, so switching cut doesn't stall the first
 * time. The number of section planes is compiled into every shader, so each cut needs its own.
 *
 * `start` compiles every program for each other cut (Stage.compile) on the driver's threads while
 * the current cut keeps drawing, so nothing compiles inside a frame.
 */
export class SectionPreloader {
  constructor(
    private readonly stage: Stage,
    private readonly section: Section,
  ) {}

  /** Builds the current cut's programs, before the first frame. */
  async prepareCurrent(): Promise<void> {
    await this.stage.programsReady(this.withMode(this.section.mode, () => this.stage.compile()));
  }

  async start(): Promise<void> {
    for (const mode of MODES) {
      if (planeCount(mode) === planeCount(this.section.mode)) continue;
      await this.stage.programsReady(this.withMode(mode, () => this.stage.compile()));
    }
  }

  private withMode<T>(mode: SectionMode, run: () => T): T {
    this.section.update(this.stage.camera, mode);
    const result = run();
    this.section.update(this.stage.camera);
    return result;
  }
}
