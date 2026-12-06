/** The terminal page contains no credentials; a native client passes them in the URL fragment. */
export const terminalHtml = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/terminal/xterm.css"><style>
html,body{height:100%;margin:0;background:#101010;color:#eee;font:14px system-ui} body{display:flex;flex-direction:column;overflow:hidden}
#terminal{flex:1;min-height:0;padding:8px 8px 0} #keys{display:flex;gap:6px;overflow:auto;padding:8px;scrollbar-width:none;background:#191919}
button{border:1px solid #494949;border-radius:7px;background:#282828;color:#eee;min-width:44px;min-height:38px;padding:0 12px;font:13px system-ui} button:active{background:#444}
#status{padding:3px 10px;color:#aaa;font:12px system-ui} #status:empty{display:none}
#line{display:flex;gap:6px;padding:8px 8px 0;background:#191919} #line input{flex:1;min-width:0;min-height:38px;border:1px solid #494949;border-radius:7px;background:#101010;color:#eee;padding:0 10px;font:16px ui-monospace,Consolas,monospace}
@media (pointer: fine){#line{display:none}}
</style></head><body><div id="terminal"></div><div id="status" role="status"></div><form id="line" autocomplete="off"><input id="lineInput" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Type for the agent, then Send" aria-label="Type for the agent"><button type="submit">Send</button></form><div id="keys"><button data-key="enter">Enter</button><button data-key="esc">Esc</button><button data-key="tab">Tab</button><button data-key="up">↑</button><button data-key="down">↓</button><button data-key="left">←</button><button data-key="right">→</button><button data-key="ctrlc">Ctrl+C</button><button data-key="keyboard">Keyboard</button></div><script src="/terminal/xterm.js"></script><script src="/terminal/fit.js"></script><script src="/terminal/app.js"></script></body></html>`

export const terminalJs = `(()=>{
const args=new URLSearchParams(location.hash.slice(1)), token=args.get('token'), threadId=args.get('threadId');
history.replaceState(null,'',location.pathname);
const status=document.getElementById('status');
if(!token||!threadId){status.textContent='Missing connection details. Open this terminal from Interfrange.';return}
const headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'};
const touch=matchMedia('(pointer: coarse)').matches;
const terminal=new Terminal({cursorBlink:true,fontFamily:'ui-monospace, Consolas, monospace',fontSize:touch?12:14,scrollback:4000,theme:{background:'#101010',foreground:'#eeeeee'}});
const fit=new FitAddon.FitAddon();terminal.loadAddon(fit);terminal.open(document.getElementById('terminal'));
let after=0, stopped=false, chain=Promise.resolve(), size='';
async function api(route,body){const r=await fetch('/api/terminal/'+route,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});const data=await r.json();if(!r.ok)throw Error(data.error||'Connection failed');return data}
let pending='',flushTimer=null;
function flushInput(){flushTimer=null;const data=pending;pending='';if(!data)return;chain=chain.then(()=>api('input',{threadId,data})).then(r=>{wake&&wake();return r}).catch(e=>{status.textContent=e.message})}
function send(data){pending+=data;if(!flushTimer)flushTimer=setTimeout(flushInput,12)}
terminal.onData(send);
const key={enter:'\\r',esc:'\\x1b',tab:'\\t',up:'\\x1b[A',down:'\\x1b[B',right:'\\x1b[C',left:'\\x1b[D',ctrlc:'\\x03'};
const line=document.getElementById('lineInput');
// On a phone the terminal never takes the keyboard: taps on it would open xterm's textarea and its broken IME.
if(touch&&terminal.textarea){terminal.textarea.readOnly=true;terminal.textarea.setAttribute('inputmode','none')}
const focusTyping=()=>{if(touch)line.focus();else terminal.focus()};
document.getElementById('line').addEventListener('submit',e=>{e.preventDefault();send(line.value+'\\r');line.value='';line.focus()});
document.getElementById('keys').addEventListener('click',e=>{const k=e.target.dataset.key;if(k==='keyboard')focusTyping();else if(key[k]){send(key[k]);if(!touch)terminal.focus()}});
async function resize(){try{fit.fit();const next=terminal.cols+','+terminal.rows;if(next!==size&&terminal.cols>=20&&terminal.rows>=5){size=next;await api('resize',{threadId,cols:terminal.cols,rows:terminal.rows})}}catch{}}
let resizeTimer=null;new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(resize,180)}).observe(document.getElementById('terminal'));
let wake=null;const nap=ms=>new Promise(r=>{const t=setTimeout(r,ms);wake=()=>{clearTimeout(t);r()}});async function run(){let failures=0,quiet=0,pid=null;while(!stopped){try{const started=await api('start',{threadId});if(pid!==null&&started.pid!==pid){after=0;terminal.reset()}pid=started.pid;await resize();failures=0;status.textContent='';while(!stopped){const result=await api('output?threadId='+encodeURIComponent(threadId)+'&after='+after);status.textContent='';for(const chunk of result.chunks){terminal.write(chunk.data);after=chunk.seq}quiet=result.chunks.length?0:quiet+1;if(!result.running){status.textContent='Terminal ended. Reopen this chat to start again.';stopped=true;break}await nap(quiet<10?150:quiet<40?500:1500)}}catch(e){if(stopped)break;failures++;if(/unknown terminal thread|not installed/i.test(e.message)){status.textContent=e.message;break}status.textContent='Reconnecting…';await nap(Math.min(10000,1000*2**Math.min(failures-1,3)))}}}
window.addEventListener('pagehide',()=>{stopped=true});run();
})()`
