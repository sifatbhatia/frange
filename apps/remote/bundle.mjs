import { build } from 'esbuild'

await build({
  entryPoints: ['pair.ts'], platform: 'node', format: 'esm', target: 'node22',
  bundle: true, outfile: 'dist/remote.mjs', legalComments: 'inline',
  banner: { js: "import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url);" },
})
