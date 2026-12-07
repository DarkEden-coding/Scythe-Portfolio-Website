// The plain project list below the cube, as HTML. vite.config.ts writes it into index.html at build
// time (and in dev), so every project, its write-up and its code are readable without JavaScript.
// list.ts then adds the "See it in the cube" buttons when WebGL runs.

import { pageLinkText } from './pageLink.ts';
import type { ProjectContent } from './content.ts';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(text: string): string {
  return text.replace(/[&<>"']/g, c => ESCAPES[c]);
}

function externalLink(href: string, text: string): string {
  return `<a class="pill" href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
}

/** One card. Screenshot paths point at src/assets/projects/, which Vite turns into hashed /assets/ URLs. */
export function projectCardHtml(project: ProjectContent): string {
  const image = project.images[0];
  const shot = image
    ? `<div class="work-card__shot"${project.thumbFocus ? ` style="--focus: ${esc(project.thumbFocus)}"` : ''}>`
      + `<img src="/src/assets/projects/${esc(image.name)}.webp" alt="${esc(image.alt)}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async" /></div>`
    : '';
  const stars = project.stars ? `${project.stars} GitHub star${project.stars === 1 ? '' : 's'}` : '';
  const meta = [project.year, stars].filter(Boolean).join(' · ');
  const list = (items: string[]) => items.map(item => `<li>${esc(item)}</li>`).join('');

  const actions: string[] = [];
  if (project.page) {
    const { text, label } = pageLinkText(project.name, !!project.viewer);
    actions.push(`<a class="pill pill--page" href="${esc(project.page)}" aria-label="${esc(label)}">${esc(text)}</a>`);
  }
  if (project.repo) actions.push(externalLink(project.repo, 'GitHub'));
  if (project.live) actions.push(externalLink(project.live, 'Live site'));

  return `<article class="card work-card" aria-labelledby="work-${esc(project.id)}" data-project="${esc(project.id)}">${shot}`
    + '<div class="work-card__body">'
    + `<p class="work-card__meta mono">${esc(meta)}</p>`
    + `<h3 class="work-card__name" id="work-${esc(project.id)}">${esc(project.name)}</h3>`
    + `<p class="work-card__tagline">${esc(project.tagline)}</p>`
    + `<p class="work-card__summary">${esc(project.summary)}</p>`
    + `<ul class="work-card__highlights">${list(project.highlights)}</ul>`
    + `<ul class="work-card__stack mono" aria-label="Built with">${list(project.stack)}</ul>`
    + `<div class="work-card__actions">${actions.join('')}</div>`
    + '</div></article>';
}
