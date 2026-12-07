/**
 * The one card document every client renders (same CSP, theme variables, import map and
 * entry ordering; only the font stack and the host transport differ). Pure module so the
 * document can be written out and exercised in a real browser shell.
 */

export const IMPORTMAP = {
  imports: {
    three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
    echarts: 'https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js',
    'chart.js': 'https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js',
  },
}

export const CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'"

// Host helpers in their own script element: a syntax error in a card's entries cannot take them down.
// Inside this template literal `\\/` is what the emitted page needs for a literal `\/` in the regex.
export const HOST_SCRIPT = `(function(){
  function post(m){ if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m)); else parent.postMessage(m, '*') }
  function active(){ return !navigator.userActivation || navigator.userActivation.isActive }
  window.sendPrompt = function(v){ var t = typeof v === 'string' ? v : v && v.text; if (typeof t === 'string' && active()) post({type:'sendPrompt', text:t}) }
  window.openLink = function(v){ var u = typeof v === 'string' ? v : v && v.url; if (typeof u === 'string' && /^https:\\/\\//.test(u) && active()) post({type:'openLink', url:u}) }
  window.reportHeight = function(){ if (document.body) post({type:'resize', height: Math.max(document.body.scrollHeight, document.body.offsetHeight, document.documentElement.scrollHeight)}) }
  window.__frangeCardError = function(e){ post({type:'cardError', message: String((e && e.message) || e || 'script error').slice(0, 200)}) }
  window.addEventListener('error', function(e){ var m = String(e.message || ''); if (!/^ResizeObserver loop/.test(m)) window.__frangeCardError(m) })
  window.addEventListener('unhandledrejection', function(e){ window.__frangeCardError(e.reason) })
  document.addEventListener('DOMContentLoaded', function(){ new ResizeObserver(window.reportHeight).observe(document.body); window.reportHeight() })
  window.addEventListener('load', function(){ setTimeout(window.reportHeight, 60); setTimeout(window.reportHeight, 400) })
})()`

export function jsName(name: string): string {
  return JSON.stringify(name).replace(/</g, '\\u003c')
}

export function buildDocument(content: Record<string, any>): string {
  const css = content.css ?? ''
  const html = content.html ?? ''
  const jsFunctions = content.jsFunctions ?? {}
  const jsExpressions = content.jsExpressions ?? {}
  // Functions first, then expressions; each group sorted by key on every client.
  const fns = Object.entries(jsFunctions)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, body]) => `window[${jsName(name)}] = ${body};`)
    .join('\n')
  const exprs = Object.entries(jsExpressions)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, body]) => `try { window[${jsName(key)}] = (${body}); } catch (e) { window.__frangeCardError(e) }`)
    .join('\n')

  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<script type="importmap">${JSON.stringify(IMPORTMAP)}</script>
<style>:root{color-scheme:dark;--frange-bg:#1A1918;--frange-raised:#232220;--frange-border:#302E2B;--frange-text:#D6D3C8;--frange-bright:#EFEBDF;--frange-dim:#9A978D;--frange-accent:#8DB8E8;--frange-radius:12px}html,body{margin:0;background:var(--frange-bg);color:var(--frange-text);font-family:ui-sans-serif,system-ui,sans-serif}body{padding:0 10px}*{box-sizing:border-box}${css}</style>
<script>${HOST_SCRIPT}</script>
</head><body>${html}<script>${fns}${fns && exprs ? '\n' : ''}${exprs}</script></body></html>`
}
