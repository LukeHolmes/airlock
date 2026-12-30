#!/usr/bin/env node
/**
 * Bundle preload as CommonJS (.cjs) for Electron sandboxed renderer.
 * TypeScript ESM output cannot load when package.json has "type": "module".
 */
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');

await esbuild.build({
  entryPoints: [path.join(pkgRoot, 'src/preload/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(pkgRoot, 'dist/preload/preload/index.cjs'),
  external: ['electron'],
  sourcemap: true,
  target: 'node24',
});

console.log('[build:preload] Wrote dist/preload/preload/index.cjs');