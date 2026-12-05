// Dev only: serves the cube files slowly, to see the page on a slow connection. Set
// VITE_SLOW_CUBES to a speed in KB/s (`VITE_SLOW_CUBES=40 npm run dev`); the page then also skips
// Cache Storage (see cubeFile.ts), so every load downloads. Ranges are honoured, as download.ts
// asks for one to resume.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const TICK = 50; // ms between pieces

export function slowCubes(kbPerSecond: number): Plugin {
  const perTick = Math.max(1, Math.round((kbPerSecond * 1000 * TICK) / 1000));
  return {
    name: 'slow-cubes',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? '';
        if (!/^\/cubes\/[\w-]+\.cube$/.test(path)) return next();
        const file = resolve(server.config.publicDir, path.slice(1));
        let bytes: Buffer;
        try { bytes = readFileSync(file); } catch { return next(); }
        const size = bytes.length;
        const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
        let at = range ? Number(range[1]) : 0;
        res.statusCode = range ? 206 : 200;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(size - at));
        res.setHeader('Cache-Control', 'no-store');
        if (range) res.setHeader('Content-Range', `bytes ${at}-${size - 1}/${size}`);
        const timer = setInterval(() => {
          res.write(bytes.subarray(at, at + perTick));
          at += perTick;
          if (at >= size) { clearInterval(timer); res.end(); }
        }, TICK);
        res.on('close', () => clearInterval(timer));
      });
    },
  };
}
