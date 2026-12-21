import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const icon = readFileSync(new URL('../../brand/app-icon.svg', import.meta.url))
const manifest = JSON.stringify({
  name: 'Interfrange', short_name: 'Interfrange', id: './', start_url: './', scope: './', display: 'standalone',
  background_color: '#1a1918', theme_color: '#1a1918',
  icons: [
    { src: './icon-192.png', type: 'image/png', sizes: '192x192' },
    { src: './icon-512.png', type: 'image/png', sizes: '512x512' },
    { src: './app-icon.svg', type: 'image/svg+xml', sizes: 'any' },
  ],
})

export default defineConfig({
  // The shared card document is plain TypeScript. Don't require an Expo
  // installation just because its source lives under the old mobile client.
  tsconfig: './tsconfig.json',
  plugins: [{
    name: 'interfrange-brand',
    configureServer(server) {
      server.middlewares.use('/app-icon.svg', (_req, res) => res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(icon))
      server.middlewares.use('/manifest.webmanifest', (_req, res) => res.writeHead(200, { 'Content-Type': 'application/manifest+json' }).end(manifest))
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'app-icon.svg', source: icon })
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest })
    },
  }],
  build: { target: 'es2022' },
  server: { fs: { allow: ['.', '../lynx/src', '../lynx/assets/brand', '../mobile/src/lib/card-document.ts', '../../brand', '../../interfrange/fonts'] } },
})
