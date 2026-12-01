import { el } from '../ui/dom.ts';

/** A link to a project's own page: its write-up, or for a live view (`viewer`), the full viewer.
 * Same tab: it's part of this site. */
export function pageLink(href: string, projectName: string, className: string, viewer = false): HTMLAnchorElement {
  const a = el('a', className, viewer ? 'Open the full viewer' : 'Read the write-up');
  a.href = href;
  a.setAttribute('aria-label', viewer ? `Open the ${projectName} viewer` : `Read the ${projectName} write-up`);
  return a;
}
