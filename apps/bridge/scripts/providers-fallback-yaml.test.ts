import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { HermesGateway } from '../src/hermes.js'
import {
  deriveCustomKeyEnv,
  deriveCustomProviderName,
  readCustomProviders,
  readFallbackProviders,
  removeCustomProvider,
  upsertCustomProvider,
  writeFallbackProviders,
} from '../src/providers.js'

async function run() {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'frange-providers-yaml-'))
  const cfgPath = path.join(tmpHome, 'config.yaml')
  fs.writeFileSync(cfgPath, `# keep my comment\nmodel:\n  default: gpt-6.2-sol\ncustom_providers: []\nfallback_providers: []\n`, 'utf8')

  // Local mock OpenAI-compatible /v1/models endpoint
  let seenAuth: string | undefined
  const server = http.createServer((req, res) => {
    seenAuth = req.headers.authorization
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'alpha-1' }, { id: 'beta-2' }] }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const baseUrl = `http://127.0.0.1:${port}/v1`

  const gateway = {
    async rpc(method: string, params?: Record<string, unknown>) {
      if (method === 'config.get' && params?.key === 'profile') {
        return { home: tmpHome, display: tmpHome }
      }
      throw new Error('invalid_params')
    },
  } as unknown as HermesGateway

  try {
    assert.equal(deriveCustomProviderName('https://api.example.com/v1'), 'example')
    assert.equal(deriveCustomProviderName('https://api.example.com/v1', ['example']), 'example-2')
    assert.equal(deriveCustomProviderName('http://127.0.0.1:4102/v1'), 'local-4102')
    assert.match(deriveCustomKeyEnv('https://api.example.com/v1'), /^HERMES_CUSTOM_API_EXAMPLE_COM_V1_[0-9A-F]{8}_API_KEY$/)
    console.log('PASS  name and key_env auto-derivation')

    // Initial read falls back cleanly on invalid_params
    assert.deepEqual(await readCustomProviders(gateway), [])
    assert.deepEqual(await readFallbackProviders(gateway), [])
    console.log('PASS  readCustomProviders/readFallbackProviders fall back to config.yaml')

    // Upsert with ONLY base_url + api_key -> name, key_env, .env, and /models auto
    const secret = 'sk-test-secret-12345'
    const saved = await upsertCustomProvider(gateway, { base_url: baseUrl, api_key: secret })
    assert.equal(saved.length, 1)
    assert.equal(saved[0].name, `local-${port}`)
    assert.equal(saved[0].base_url, baseUrl)
    assert.ok(saved[0].key_env && saved[0].key_env.startsWith('HERMES_CUSTOM_'))
    assert.deepEqual(saved[0].models, { 'alpha-1': {}, 'beta-2': {} })
    assert.equal(seenAuth, `Bearer ${secret}`)
    assert.equal(JSON.stringify(saved).includes(secret), false, 'secret must never appear in response')

    const yamlText = fs.readFileSync(cfgPath, 'utf8')
    assert.ok(yamlText.includes('# keep my comment'), 'comments preserved')
    assert.equal(yamlText.includes(secret), false, 'secret must never appear in config.yaml')

    const envText = fs.readFileSync(path.join(tmpHome, '.env'), 'utf8')
    assert.ok(envText.includes(`${saved[0].key_env}=${secret}`), 'secret written to .env')
    console.log('PASS  upsertCustomProvider auto-derives name, key_env, writes .env, discovers /models')

    // Fallback write/read via config.yaml fallback
    const fb = await writeFallbackProviders(gateway, [{ provider: `local-${port}`, model: 'alpha-1' }])
    assert.equal(fb.length, 1)
    assert.deepEqual(await readFallbackProviders(gateway), [{ provider: `local-${port}`, model: 'alpha-1' }])
    console.log('PASS  writeFallbackProviders/readFallbackProviders round-trip via config.yaml')

    // Remove cleans up
    const afterRemove = await removeCustomProvider(gateway, `local-${port}`)
    assert.deepEqual(afterRemove, [])
    console.log('PASS  removeCustomProvider removes endpoint cleanly')
  } finally {
    server.close()
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
}

run().catch(e => {
  console.error(e)
  process.exit(1)
})
