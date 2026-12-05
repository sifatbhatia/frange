// Full local bridge plus the real Freebuff CLI in an isolated project. Failure cases:
// missing discovery, ACP mistakenly used for a TUI, an unpaired client opening a shell,
// invalid thread or project acceptance, no terminal output, reconnect losing the running
// process, broken input/resize, or delete leaving the child running.
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const dir=mkdtempSync(path.join(tmpdir(),'frange-terminal-e2e-'))
const token=randomUUID(), port=18792, base=`http://127.0.0.1:${port}`
const headers={Authorization:`Bearer ${token}`,'Content-Type':'application/json'}, checks=[]
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name)}
const exe=process.env.FRANGE_E2E_EXE
if(exe)writeFileSync(path.join(dir,'bridge.json'),JSON.stringify({token,port}))
const server=spawn(exe||process.execPath,exe?[]:['--import','tsx',path.join(root,'scripts/fusion-e2e-server.ts')],{cwd:path.join(root,'apps/bridge'),stdio:'ignore',windowsHide:true,env:{...process.env,FUSION_E2E_PORT:String(port),FUSION_E2E_TOKEN:token,FUSION_E2E_DIR:dir,FRANGE_BRIDGE_DATA_DIR:dir,BRIDGE_PORT:String(port),BRIDGE_HOST:'127.0.0.1'}})
const request=async(route,body,auth=true)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:auth?headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});let data={};try{data=await r.json()}catch{}return {status:r.status,data}}
try{
 let ready=false;for(let i=0;i<45&&!ready;i++){try{ready=(await fetch(base+'/health')).ok}catch{}if(!ready)await new Promise(r=>setTimeout(r,1000))}check('bridge starts',ready)
 for(const asset of ['/terminal','/terminal/app.js','/terminal/xterm.js','/terminal/xterm.css','/terminal/fit.js'])check(`terminal asset ${asset}`,(await fetch(base+asset)).ok)
 const agents=await request('/api/agents');check('Freebuff is discoverable as terminal',agents.data.agents?.some(a=>a.id==='freebuff'&&a.transport==='terminal'&&a.available))
 const denied=await request('/api/terminal/start',{threadId:'invalid'},false);check('unpaired requests are rejected',denied.status===401)
 const bad=await request('/api/terminal/start',{threadId:'invalid'});check('unknown threads are rejected',bad.status>=400)
 const created=await request('/api/agents/threads',{agentId:'freebuff'});const id=created.data.threadId;check('Freebuff thread created',!!id)
 const started=await request('/api/terminal/start',{threadId:id});check('terminal starts',started.status===200)
 let output='',after=0,running=false
 for(let i=0;i<40;i++){const r=await request(`/api/terminal/output?threadId=${encodeURIComponent(id)}&after=${after}`);for(const chunk of r.data.chunks??[]){output+=chunk.data;after=chunk.seq}running=r.data.running===true;if(/Freebuff|coding task/i.test(output))break;await new Promise(r=>setTimeout(r,500))}
 check('real Freebuff renders',running&&/Freebuff|coding task/i.test(output))
 const again=await request('/api/terminal/start',{threadId:id});check('reconnect keeps the same process',again.data.pid===started.data.pid)
 check('terminal accepts resize',(await request('/api/terminal/resize',{threadId:id,cols:90,rows:28})).status===200)
 check('terminal accepts input',(await request('/api/terminal/input',{threadId:id,data:'\u001b'})).status===200)
 check('thread deletes cleanly',(await request('/api/sessions/delete',{sessionId:id})).status===200)
 check('deleted terminal cannot reconnect',(await request('/api/terminal/start',{threadId:id})).status>=400)
}catch(e){checks.push({name:'execution',pass:false,detail:String(e.message)})}
finally{server.kill();const artifact=path.join(root,'artifacts','terminal-e2e.json');mkdirSync(path.dirname(artifact),{recursive:true});writeFileSync(artifact,JSON.stringify({checks},null,2));console.log(JSON.stringify({artifact,checks},null,2))}
if(checks.some(x=>!x.pass))process.exitCode=1
