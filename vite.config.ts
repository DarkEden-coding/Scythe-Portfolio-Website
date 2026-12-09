import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { slowCubes } from './scripts/dev/slowCubes.ts';
import { projectCards } from './scripts/projectCards.ts';

const slow = Number(process.env.VITE_SLOW_CUBES) || 0; // KB/s; see scripts/dev/slowCubes.ts

// Pages under projects/<id>/index.html: a static write-up per project, and the actuator, printer and arm viewers.
// Also list each in public/sitemap.xml and public/llms.txt.
const PAGES = [
  'eagleeye', 'aerie', 'actuator', 'mutual', 'spaghetti-detection', 'cone-perception', 'slop-block', 'dripstamp',
  'factorio-self-drive', 'chaos-cube', 'frc-2026-robot', 'corexy-printer', 'printer', 'arm',
];

// Articles: articles/index.html lists them, articles/<id>/index.html is each one. Also list each
// in public/sitemap.xml and public/llms.txt.
const ARTICLES = ['eagleeye', 'dripstamp', 'spaghetti-detection', 'frc-2026-shooting', 'scouting-data-compression', 'computer-use-agent'];

// The cube homepage, the about page, the project pages and the articles.
export default defineConfig({
  plugins: [projectCards(), ...(slow ? [slowCubes(slow)] : [])],
  build: {
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        about: resolve(import.meta.dirname, 'about/index.html'),
        ...Object.fromEntries(PAGES.map(id => [id, resolve(import.meta.dirname, `projects/${id}/index.html`)])),
        articles: resolve(import.meta.dirname, 'articles/index.html'),
        ...Object.fromEntries(ARTICLES.map(id => [`article-${id}`, resolve(import.meta.dirname, `articles/${id}/index.html`)])),
      },
    },
  },
});
