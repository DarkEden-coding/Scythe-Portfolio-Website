// The plain project list below the cube: every project readable at a glance, without WebGL or
// a tab to find first. The cards themselves are in the page's HTML (cardHtml.ts); with WebGL, each
// also gets a button that flies the cube to that project's station.

import { el } from '../ui/dom.ts';
import type { ProjectContent } from './content.ts';

/** Adds a "See it in the cube" button to each project's card under root. `onView` gets the
 * project's index in `projects` when it is pressed. */
export function addCubeButtons(root: ParentNode, projects: ProjectContent[], onView: (index: number) => void): void {
  projects.forEach((project, index) => {
    const actions = root.querySelector(`.work-card[data-project="${project.id}"] .work-card__actions`);
    if (!actions) return;
    const view = el('button', 'pill pill--cube', 'See it in the cube');
    view.type = 'button';
    view.addEventListener('click', () => onView(index));
    actions.append(view);
  });
}
