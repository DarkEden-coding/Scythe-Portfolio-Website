import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { slowCubes } from './scripts/dev/slowCubes.ts';

const slow = Number(process.env.VITE_SLOW_CUBES) || 0; // KB/s; see scripts/dev/slowCubes.ts

// The cube homepage, a static write-up page per featured project, and the actuator viewer.
export default defineConfig({
  plugins: slow ? [slowCubes(slow)] : [],
  build: {
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        eagleeye: resolve(import.meta.dirname, 'projects/eagleeye/index.html'),
        aerie: resolve(import.meta.dirname, 'projects/aerie/index.html'),
        actuator: resolve(import.meta.dirname, 'projects/actuator/index.html'),
      },
    },
  },
});
