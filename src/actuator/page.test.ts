import { describe, expect, it } from 'vitest';
import { PLANET_TEETH, RING_TEETH, SUN_TEETH, ratioText } from './kinematics.ts';
import { MAX_STAGES, PRINTED_PARTS, STAGE_HEIGHT } from './stacking.ts';
import page from '../../projects/actuator/index.html?raw';

// The page's specs and write-up are static HTML, so crawlers read them without running the
// viewer. These checks keep their numbers in step with the gear train the viewer animates.
const spec = (id: string) => page.match(new RegExp(`<dd id="${id}">([^<]*)</dd>`))?.[1];
const writeup = page.slice(page.indexOf('<main class="writeup"'), page.indexOf('</main>'));

describe('actuator page', () => {
  it('starts with the one-stage specs the viewer shows', () => {
    expect(spec('spec-ratio')).toBe(`${ratioText(1)} : 1`);
    expect(spec('spec-teeth')).toBe(`${SUN_TEETH} · ${PLANET_TEETH} · ${RING_TEETH}`);
    expect(spec('spec-parts')).toBe(String(PRINTED_PARTS.fixed + PRINTED_PARTS.perStage));
  });

  it('gives the write-up the same gear train', () => {
    expect(writeup).toContain(`${SUN_TEETH}-tooth sun`);
    expect(writeup).toContain(`${PLANET_TEETH}-tooth planets`);
    expect(writeup).toContain(`${RING_TEETH}-tooth ring`);
    expect(writeup).toContain(`1 + ${RING_TEETH}/${SUN_TEETH} = ${ratioText(1)}:1`);
    for (let stages = 1; stages <= MAX_STAGES; stages++) expect(writeup).toContain(`${ratioText(stages)}:1`);
    expect(writeup).toContain(`${STAGE_HEIGHT} mm tall`);
    expect(writeup).toContain(`${PRINTED_PARTS.fixed + PRINTED_PARTS.perStage} printed parts`);
  });
});
