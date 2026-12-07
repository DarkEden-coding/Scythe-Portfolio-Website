// Writes the project cards into index.html's #project-list and #mechanical-list, in the build and
// in dev, so the projects are in the page itself rather than only built by JavaScript. Crawlers and
// AI fetchers that don't run scripts read them; list.ts adds the cube buttons on top.
// The cards come from src/projects/content.ts; restart the dev server after editing it.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { PROJECTS, type ProjectContent } from '../src/projects/content.ts';
import { projectCardHtml } from '../src/projects/cardHtml.ts';

const LISTS: [id: string, include: (project: ProjectContent) => boolean][] = [
  ['project-list', project => !project.mechanical],
  ['mechanical-list', project => !!project.mechanical],
];

export function projectCards(): Plugin {
  let root = '';
  return {
    name: 'project-cards',
    configResolved(config) { root = config.root; },
    transformIndexHtml: {
      order: 'pre', // before Vite rewrites the screenshots' src to their hashed URLs
      handler(html, ctx) {
        if (ctx.path !== '/index.html') return html;
        for (const project of PROJECTS) for (const image of project.images) {
          if (!existsSync(resolve(root, 'src/assets/projects', `${image.name}.webp`))) throw new Error(`no screenshot named ${image.name}`);
        }
        for (const [id, include] of LISTS) {
          const empty = new RegExp(`(<div [^>]*id="${id}"[^>]*>)(</div>)`);
          if (!empty.test(html)) throw new Error(`index.html has no empty #${id} to fill`);
          html = html.replace(empty, (_, open: string, close: string) => open + PROJECTS.filter(include).map(projectCardHtml).join('') + close);
        }
        return html;
      },
    },
  };
}
