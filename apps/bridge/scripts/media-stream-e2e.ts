// Failure modes: a MEDIA: marker split across deltas is emitted as text; an incomplete marker is
// lost at end-of-turn; live and reopened output disagree; the emitted image cannot be fetched;
// a protected file is accidentally exposed; or ordinary text becomes stuck or corrupted.
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { configureMedia, rewriteAgentMedia, serveMedia } from '../src/media.js'
import { emitStreamText, flushMedia, newTurnState } from '../src/translate.js'

const dir = mkdtempSync(path.join(tmpdir(), 'frange-media-e2e-'))
const file = path.join(dir, 'image.png')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a40kAAAAASUVORK5CYII=', 'base64')
writeFileSync(file, png)
configureMedia('e2e-token', dir)
const server = createServer((req,res) => req.headers.authorization === 'Bearer e2e-token' ? serveMedia(req,res,req.url!.slice('/api/media/'.length)) : res.writeHead(401).end())
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const addr = server.address(); if (!addr || typeof addr === 'string') throw Error('listen')
const checks: {name:string, pass:boolean}[] = []
const check=(name:string,pass:boolean)=>checks.push({name,pass})
try {
  const text = `hello\nMEDIA:${file}\nthanks`
  const state = newTurnState(()=> 'e2e')
  const events: any[] = []
  for (const ch of text) emitStreamText(state, e=>events.push(e), ch)
  flushMedia(state, e=>events.push(e))
  const live = events.filter(e=>e.type==='TEXT_MESSAGE_CONTENT').map(e=>e.delta).join('')
  const stored = rewriteAgentMedia(text)
  const id = /frange-media:([A-Za-z0-9_-]+)/.exec(live)?.[1]
  check('split marker produces a live image', !!id && !live.includes('MEDIA:'))
  check('ordinary surrounding text survives', live.includes('hello') && live.includes('thanks'))
  check('history and live refer to the same image', !!id && stored.includes(`frange-media:${id}`))
  const response = id ? await fetch(`http://127.0.0.1:${addr.port}/api/media/${id}`,{headers:{Authorization:'Bearer e2e-token'}}) : null
  check('image can be fetched through authenticated API', !!response?.ok && Buffer.from(await response.arrayBuffer()).equals(png))
  const denied = await fetch(`http://127.0.0.1:${addr.port}/api/media/${id ?? 'missing'}`)
  check('image requires authentication', denied.status === 401)
  const state2 = newTurnState(()=> 'partial'); const ev2: any[]=[]
  for (const ch of 'ordinary MED') emitStreamText(state2,e=>ev2.push(e),ch)
  flushMedia(state2,e=>ev2.push(e))
  check('partial marker is preserved at end', ev2.filter(e=>e.type==='TEXT_MESSAGE_CONTENT').map(e=>e.delta).join('') === 'ordinary MED')
  const privateFile = path.join(dir,'.env'); writeFileSync(privateFile,'secret')
  check('credentials remain protected', !rewriteAgentMedia(`MEDIA:${privateFile}`).includes('frange-media:'))
} finally {
  server.close()
  const artifact=path.resolve('..','..','artifacts','media-stream-e2e.json')
  mkdirSync(path.dirname(artifact),{recursive:true})
  writeFileSync(artifact,JSON.stringify({checks},null,2))
  console.log(JSON.stringify({artifact,checks},null,2))
}
if(checks.some(c=>!c.pass)) process.exitCode=1
