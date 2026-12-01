import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The cube homepage, a static write-up page per featured project, and the actuator viewer.
export default defineConfig({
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
