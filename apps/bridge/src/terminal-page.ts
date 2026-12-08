/** The terminal page contains no credentials; a native client passes them in the URL fragment. */
export const terminalHtml = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/terminal/xterm.css"><style>
:root{--bg:#121110;--raised:#1b1a18;--border:#2d2b27;--text:#d6d3c8;--bright:#efebdf;--dim:#9a978d;--accent:#8db8e8;--err:#e07b6a}
html,body{height:100%;margin:0;background:var(--bg);color:var(--text);font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
body{display:flex;flex-direction:column;overflow:hidden}
#terminal{flex:1;min-height:0;padding:8px 10px 4px;background:var(--bg)}
#statusBar{display:none;align-items:center;gap:8px;padding:6px 10px;background:var(--raised);border-top:1px solid var(--border);font:12px ui-monospace,Consolas,monospace;color:var(--dim)}
#statusBar.show{display:flex}
#status{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#status.err{color:var(--err)}
#line{display:flex;align-items:flex-end;gap:6px;padding:8px 8px 0;background:var(--raised);border-top:1px solid var(--border)}
#line textarea{flex:1;min-width:0;min-height:38px;max-height:120px;resize:none;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--bright);padding:8px 10px;font:15px/1.3 ui-monospace,Consolas,monospace;box-sizing:border-box;outline:none}
#line textarea:focus{border-color:var(--accent)}
#keys{display:flex;gap:6px;overflow-x:auto;padding:8px;padding-bottom:max(8px,env(safe-area-inset-bottom));scrollbar-width:none;background:var(--raised);border-top:1px solid var(--border)}
#keys::-webkit-scrollbar{display:none}
button{border:1px solid var(--border);border-radius:7px;background:#24221f;color:var(--text);min-width:40px;min-height:36px;padding:0 11px;font:12px/1 ui-monospace,Consolas,monospace;white-space:nowrap;flex-shrink:0;cursor:pointer;touch-action:manipulation}
button:hover{border-color:#444039;color:var(--bright)}
button:active{background:#322f2b}
button.accent{border-color:rgba(141,184,232,.45);color:var(--accent)}
button.danger{border-color:rgba(224,123,106,.45);color:var(--err)}
#sendBtn{min-height:38px;padding:0 14px;font-weight:600}
@media (pointer: fine){#line{display:none}}
</style></head><body><div id="terminal"></div><div id="statusBar"><span id="status" role="status"></span><button id="restartBtn" class="accent" style="display:none" data-action="restart">Restart</button><button id="freshBtn" style="display:none" data-action="fresh">Fresh</button></div><form id="line" autocomplete="off"><textarea id="lineInput" rows="1" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Message Freebuff…" aria-label="Type for the agent"></textarea><button id="sendBtn" class="accent" type="submit">Send</button></form><div id="keys"><button data-key="enter" class="accent">Enter</button><button data-key="shifttab" class="accent" title="Switch mode">⇧Tab</button><button data-key="esc">Esc</button><button data-key="tab">Tab</button><button data-key="up">↑</button><button data-key="down">↓</button><button data-key="left">←</button><button data-key="right">→</button><button data-key="pgup">PgUp</button><button data-key="pgdn">PgDn</button><button data-key="paste">Paste</button><button data-key="ctrlc" class="danger">Ctrl+C</button><button data-key="ctrlo">Ctrl+O</button><button data-key="ctrll">Ctrl+L</button><button data-key="fontdown">A−</button><button data-key="fontup">A+</button><button data-key="keyboard">Keyboard</button></div><script src="/terminal/xterm.js"></script><script src="/terminal/fit.js"></script><script src="/terminal/app.js"></script></body></html>`

export const terminalJs = `(()=>{
const args=new URLSearchParams(location.hash.slice(1)), token=args.get('token'), threadId=args.get('threadId');
history.replaceState(null,'',location.pathname);
const statusBar=document.getElementById('statusBar'), status=document.getElementById('status'), restartBtn=document.getElementById('restartBtn'), freshBtn=document.getElementById('freshBtn');
function setStatus(msg,opts={}){status.textContent=msg||'';status.className=opts.error?'err':'';const ended=!!opts.ended;restartBtn.style.display=ended?'':'none';freshBtn.style.display=ended?'':'none';statusBar.className=(msg||ended)?'show':''}
if(!token||!threadId){setStatus('Missing connection details. Open this terminal from Interfrange.',{error:true});return}
const headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'};
const touch=matchMedia('(pointer: coarse)').matches;
const savedSize=Number(localStorage.getItem('frange_term_font')||'0');
let fontSize=(savedSize>=9&&savedSize<=22)?savedSize:(touch?12:14);
const terminal=new Terminal({
  cursorBlink:true,
  fontFamily:'"JetBrains Mono","Cascadia Code","SF Mono",ui-monospace,Consolas,monospace',
  fontSize,
  lineHeight:1.2,
  scrollback:6000,
  theme:{
    background:'#121110',foreground:'#d6d3c8',cursor:'#8db8e8',cursorAccent:'#121110',
    selectionBackground:'rgba(141,184,232,0.28)',
    black:'#1b1a18',red:'#e07b6a',green:'#7ecf9b',yellow:'#f0b86c',blue:'#8db8e8',magenta:'#c49be6',cyan:'#7cc7c7',white:'#d6d3c8',
    brightBlack:'#6e6c65',brightRed:'#ef9585',brightGreen:'#9ce0b4',brightYellow:'#f7cc8c',brightBlue:'#accdf2',brightMagenta:'#d6b6f0',brightCyan:'#9bdcdc',brightWhite:'#efebdf'
  }
});
const fit=new FitAddon.FitAddon();terminal.loadAddon(fit);terminal.open(document.getElementById('terminal'));
let after=0, stopped=false, chain=Promise.resolve(), size='', streamAbort=null;
async function api(route,body){const r=await fetch('/api/terminal/'+route,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});const data=await r.json();if(!r.ok)throw Error(data.error||'Connection failed');return data}
let pending='',flushTimer=null;
function flushInput(){flushTimer=null;const data=pending;pending='';if(!data)return;chain=chain.then(()=>api('input',{threadId,data})).catch(e=>{setStatus(e.message,{error:true})})}
function send(data){pending+=data;if(!flushTimer)flushTimer=setTimeout(flushInput,10)}
function sendText(text){if(!text)return;if(text.includes('\\n'))send('\\x1b[200~'+text+'\\x1b[201~\\r');else send(text+'\\r')}
terminal.onData(send);
const key={enter:'\\r',shifttab:'\\x1b[Z',esc:'\\x1b',tab:'\\t',up:'\\x1b[A',down:'\\x1b[B',right:'\\x1b[C',left:'\\x1b[D',pgup:'\\x1b[5~',pgdn:'\\x1b[6~',ctrlc:'\\x03',ctrlo:'\\x0f',ctrll:'\\x0c'};
const line=document.getElementById('lineInput');
if(touch&&terminal.textarea){terminal.textarea.readOnly=true;terminal.textarea.setAttribute('inputmode','none')}
const focusTyping=()=>{if(touch)line.focus();else terminal.focus()};
function autoGrow(){line.style.height='auto';line.style.height=Math.min(120,Math.max(38,line.scrollHeight))+'px'}
line.addEventListener('input',autoGrow);
line.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();document.getElementById('line').requestSubmit()}});
document.getElementById('line').addEventListener('submit',e=>{e.preventDefault();const v=line.value;line.value='';autoGrow();sendText(v);if(v==='')send('\\r');line.focus()});
async function doPaste(){try{const text=await navigator.clipboard.readText();if(!text)return;if(touch){line.value+=text;autoGrow();line.focus()}else{send('\\x1b[200~'+text+'\\x1b[201~');terminal.focus()}}catch{setStatus('Clipboard access blocked — paste into the text box instead.')}}
function adjustFont(delta){fontSize=Math.max(9,Math.min(22,fontSize+delta));terminal.options.fontSize=fontSize;try{localStorage.setItem('frange_term_font',String(fontSize))}catch{};size='';resize()}
document.getElementById('keys').addEventListener('click',e=>{const btn=e.target.closest('button');if(!btn)return;const k=btn.dataset.key;if(k==='keyboard')focusTyping();else if(k==='paste')doPaste();else if(k==='fontup')adjustFont(1);else if(k==='fontdown')adjustFont(-1);else if(key[k]){send(key[k]);if(!touch)terminal.focus()}});
async function resize(){try{fit.fit();const next=terminal.cols+','+terminal.rows;if(next!==size&&terminal.cols>=20&&terminal.rows>=5){size=next;await api('resize',{threadId,cols:terminal.cols,rows:terminal.rows})}}catch{}}
let resizeTimer=null;new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(resize,140)}).observe(document.getElementById('terminal'));
async function streamUntilClose(){
  streamAbort=new AbortController();
  const r=await fetch('/api/terminal/stream?threadId='+encodeURIComponent(threadId)+'&after='+after,{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:streamAbort.signal});
  if(!r.ok||!r.body)throw Error('stream unavailable');
  const reader=r.body.getReader(), dec=new TextDecoder();
  let buf='', ev='chunk';
  while(!stopped){
    const {value,done}=await reader.read();
    if(done)return 'closed';
    buf+=dec.decode(value,{stream:true});
    let idx;
    while((idx=buf.indexOf('\\n'))>=0){
      const raw=buf.slice(0,idx).replace(/\\r$/,'');
      buf=buf.slice(idx+1);
      if(raw.startsWith('event:'))ev=raw.slice(6).trim();
      else if(raw.startsWith('data:')){
        try{
          const payload=JSON.parse(raw.slice(5).trim());
          if(ev==='chunk'&&payload.data){terminal.write(payload.data);after=payload.seq;setStatus('')}
          else if(ev==='exit')return 'exit';
        }catch{}
      } else if(raw===''){ev='chunk'}
    }
  }
  return 'stopped';
}
let pid=null;
async function restartSession(resume){
  if(streamAbort)try{streamAbort.abort()}catch{}
  stopped=false;after=0;size='';terminal.reset();setStatus(resume?'Resuming Freebuff…':'Starting fresh Freebuff…');
  try{const started=await api('restart',{threadId,resume});pid=started.pid;await resize();run(true)}
  catch(e){setStatus(e.message,{error:true,ended:true})}
}
restartBtn.addEventListener('click',()=>restartSession(true));
freshBtn.addEventListener('click',()=>restartSession(false));
async function run(alreadyStarted=false){
  let failures=0;
  while(!stopped){
    try{
      if(!alreadyStarted){
        const started=await api('start',{threadId});
        if(pid!==null&&started.pid!==pid){after=0;terminal.reset()}
        pid=started.pid;
        await resize();
      }
      alreadyStarted=false;failures=0;setStatus('');
      const outcome=await streamUntilClose();
      if(outcome==='exit'){setStatus('Freebuff exited.',{ended:true});return}
      if(stopped)return;
    }catch(e){
      if(stopped)return;
      failures++;
      if(/unknown terminal thread|not installed/i.test(e.message)){setStatus(e.message,{error:true});return}
      // Fallback poll once if SSE failed before retrying stream
      try{
        const res=await api('output?threadId='+encodeURIComponent(threadId)+'&after='+after);
        for(const c of res.chunks){terminal.write(c.data);after=c.seq}
        if(!res.running){setStatus('Freebuff exited.',{ended:true});return}
        setStatus('');
      }catch{}
      setStatus('Reconnecting…');
      await new Promise(r=>setTimeout(r,Math.min(8000,800*2**Math.min(failures-1,3))));
    }
  }
}
window.addEventListener('pagehide',()=>{stopped=true;if(streamAbort)try{streamAbort.abort()}catch{}});
run();
})()`
