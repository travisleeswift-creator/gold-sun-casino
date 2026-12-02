// Bundles the Worker (and the embedded PWA) into .deploy/worker.js with esbuild.
import { build } from 'esbuild'; import fs from 'node:fs';
fs.mkdirSync('.deploy', { recursive: true });
await build({ entryPoints: ['src/worker/index.ts'], bundle: true, format: 'esm', target: 'es2022', platform: 'neutral', external: ['cloudflare:workers'],
  outfile: '.deploy/worker.js', minify: true, legalComments: 'none', mainFields: ['module', 'main'], conditions: ['workerd', 'worker', 'browser'] });
console.log('worker bundle', (fs.statSync('.deploy/worker.js').size / 1024).toFixed(1), 'KiB');
