import { build } from 'esbuild'

/**
 * Bundles the Express API into a single self-contained Vercel Function.
 *
 * Vercel transpiles `api/index.ts` but leaves its relative imports untouched,
 * which fails at runtime with ERR_MODULE_NOT_FOUND for `../server/app`. The
 * fix is to ship one bundled file, `api/index.js`, with local modules inlined
 * and npm packages left external (Vercel traces those from package.json).
 */

await build({
  entryPoints: ['server/vercel.ts'],
  outfile: '../api/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  packages: 'external',
  legalComments: 'none',
  logLevel: 'info',
})
