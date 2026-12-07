import { el } from '../ui/dom.ts';

/** The text and accessible name of a link to a project's own page: its write-up, or for a live
 * view (`viewer`), the full viewer. Shared by the panels and the prerendered cards (cardHtml.ts). */
export function pageLinkText(projectName: string, viewer: boolean): { text: string; label: string } {
  return viewer
    ? { text: 'Open the full viewer', label: `Open the ${projectName} viewer` }
    : { text: 'Read the write-up', label: `Read the ${projectName} write-up` };
}

/** A link to a project's own page. Same tab: it's part of this site. */
export function pageLink(href: string, projectName: string, className: string, viewer = false): HTMLAnchorElement {
  const { text, label } = pageLinkText(projectName, viewer);
  const a = el('a', className, text);
  a.href = href;
  a.setAttribute('aria-label', label);
  return a;
}
