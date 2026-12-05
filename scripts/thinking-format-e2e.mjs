// Real gateway, fresh session, and a disposable file. Failure cases: a tool
// result arrives as escaped JSON, literal backslashes are corrupted, the live
// result differs from reopened history, output is missing, or the turn hangs.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(tmpdir(), 'frange-thinking-e2e-'))
const file = path.join(root, 'artifacts', 'thinking-e2e-input.md')
mkdirSync(path.dirname(file), { recursive: true })
writeFileSync(file, '# THINKINGFORMATMARK\n\nFirst line\nSecond line\n\nLiteral path: C:\\new\\test\n')
const token = randomUUID(), port = 18790, base = `http://127.0.0.1:${port}`, threadId = `thinking-e2e-${randomUUID()}`
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, checks = []
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw Error(name) }
const server = spawn(process.execPath, ['--import','tsx',path.join(root,'scripts/fusion-e2e-server.ts')], { cwd:path.join(root,'apps/bridge'),stdio:'ignore',windowsHide:true,env:{...process.env,FUSION_E2E_PORT:String(port),FUSION_E2E_TOKEN:token,FUSION_E2E_DIR:dir} })
const post = async (route, body) => { const r = await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(240000)});if(!r.ok)throw Error(`${route}: HTTP ${r.status}`);return r.text() }
try {
 let ready=false;for(let i=0;i<60&&!ready;i++){try{const r=await fetch(base+'/health');ready=r.ok&&(await r.json()).gateway}catch{}if(!ready)await new Promise(r=>setTimeout(r,1000))}check('isolated bridge starts',ready)
 const input={threadId,runId:randomUUID(),state:{},tools:[],context:[],forwardedProps:{},messages:[{id:randomUUID(),role:'user',content:`Use read_file to read ${file}. Do not delegate or write files. Reply exactly THINKINGFORMATDONE.`}]}
 const raw=await post('/copilotkit/agent/hermes/run',input)
 const events=raw.split(/\r?\n/).filter(x=>x.startsWith('data:')).flatMap(x=>{try{return[JSON.parse(x.slice(5))]}catch{return[]}})
 const results=events.filter(e=>e.type==='TOOL_CALL_RESULT').map(e=>String(e.content??''))
 const live=results.find(x=>x.includes('THINKINGFORMATMARK'))
 if (live) writeFileSync(path.join(root,'artifacts/thinking-format-live.txt'),live)
 check('live tool output is present',!!live)
 check('live output has readable line breaks',!!live&&live.includes('First line\n')&&live.includes('Second line'))
 check('literal backslashes survive',!!live&&live.includes('C:\\new\\test'))
 check('live output is not a JSON wrapper',!!live&&!/^\s*\{\s*"(?:content|success)"/.test(live))
 check('turn completes',events.some(e=>e.type==='RUN_FINISHED'))
 const sid=JSON.parse(readFileSync(path.join(dir,'threads.json'),'utf8')).find(r=>r.threadId===threadId)?.sessionId
 const opened=JSON.parse(await post('/api/threads/open',{sessionId:sid}))
 const stored=opened.messages?.filter(x=>x.role==='tool').map(x=>String(x.content??'')).find(x=>x.includes('THINKINGFORMATMARK'))
 check('reopened history retains readable tool output',!!stored&&stored.includes('First line\n')&&stored.includes('C:\\new\\test'))
} catch(e){checks.push({name:'execution',pass:false,detail:String(e.message)})}
finally{server.kill();const artifact=path.join(root,'artifacts/thinking-format-e2e.json');writeFileSync(artifact,JSON.stringify({completedAt:new Date().toISOString(),checks},null,2));console.log(JSON.stringify({artifact,checks},null,2))}
if(checks.some(x=>!x.pass))process.exitCode=1
