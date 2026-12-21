import { cp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'

const root = fileURLToPath(new URL('../../interfrange/', import.meta.url))
const dist = join(root, 'dist')
// Framing policy must be sent as an HTTP header, not a meta element.
const headers = {
  // Keep Cloudflare's automatic analytics script out of the pairing page.
  'Cache-Control': 'public, max-age=0, must-revalidate, no-transform',
  'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

if (process.argv.includes('--preview')) {
  const pages = new Set((await readdir(dist, { recursive: true }))
    .filter(file => file.endsWith('.html')).map(file => `/${file.replaceAll('\\', '/')}`))
  const server = await preview({
    configFile: false,
    appType: 'mpa',
    build: { outDir: dist },
    preview: { host: '127.0.0.1', port: 4196, strictPort: true, headers },
    plugins: [{
      name: 'interfrange-not-found',
      configurePreviewServer(server) {
        // Run after Vite has resolved static assets and directory indexes.
        return () => server.middlewares.use((req, res, next) => {
          const path = req.url.split('?')[0]
          if (pages.has(path)) return next()
          if (path === '/app' || path === '/guide') {
            return res.writeHead(308, { Location: `${path}/` }).end()
          }
          readFile(join(dist, '404.html')).then(missing => {
            res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }).end(missing)
          }, next)
        })
      },
    }],
  })
  server.printUrls()
} else {
  await build({ base: '/app/', build: { outDir: join(dist, 'app'), emptyOutDir: true } })
  await cp(join(root, 'site'), dist, { recursive: true })
  for (const entry of ['brand', 'fonts', 'guide', 'Interfrange-Brand-Guidelines.pdf']) {
    await cp(join(root, entry), join(dist, entry), {
      recursive: true,
      filter: source => !source.endsWith('.mjs') && !source.endsWith('.txt'),
    })
  }
  await writeFile(join(dist, '_headers'), `/*\n${Object.entries(headers).map(([key, value]) => `  ${key}: ${value}`).join('\n')}\n`)
}
