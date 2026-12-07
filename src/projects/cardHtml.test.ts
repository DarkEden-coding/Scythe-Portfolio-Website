import { describe, expect, it } from 'vitest';
import { projectCardHtml } from './cardHtml.ts';
import { PROJECTS, type ProjectContent } from './content.ts';

describe('projectCardHtml', () => {
  it('puts each project’s text and links in the HTML', () => {
    for (const project of PROJECTS) {
      const html = projectCardHtml(project);
      expect(html).toContain(`data-project="${project.id}"`);
      expect(html).toContain(`>${project.name}</h3>`);
      for (const href of [project.page, project.repo, project.live]) if (href) expect(html).toContain(`href="${href}"`);
      if (project.images[0]) expect(html).toContain(`src="/src/assets/projects/${project.images[0].name}.webp"`);
    }
  });

  it('escapes text', () => {
    const project: ProjectContent = {
      ...PROJECTS[0],
      name: 'A <b> & "quoted" name',
      images: [{ name: 'x', alt: 'say "hi"', width: 1, height: 1 }],
    };
    const html = projectCardHtml(project);
    expect(html).toContain('A &lt;b&gt; &amp; &quot;quoted&quot; name');
    expect(html).toContain('alt="say &quot;hi&quot;"');
    expect(html).not.toContain('<b>');
  });
});
