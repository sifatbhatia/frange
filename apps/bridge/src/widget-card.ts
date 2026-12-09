/**
 * Translate Hermes `hermes-app-widgets` payloads (from `::widget{id="w_..."}` directives,
 * ` ```widget ` fences, or model-emitted widget JSON inside ` ```ui-spec `) into themed
 * `--frange-*` `UiSpecContent` cards that render natively on Windows, Apple, and Android.
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolveHermesHome } from './automation-kanban.js'
import type { UiSpecContent } from './ui-spec.js'

const WIDGET_ID_RE = /^w_[A-Za-z0-9]{6,40}$/
const WIDGET_ID_EXTRACT_RE = /\bw_[A-Za-z0-9]{6,40}\b/

const KNOWN_WIDGET_TYPES = new Set([
  'metric', 'meter', 'chart', 'calendar', 'verdict', 'scoreboard', 'list',
  'checklist', 'table', 'details', 'outline', 'diff', 'timeline', 'agenda',
  'entity', 'media', 'code', 'sources', 'weather', 'route', 'pass', 'status',
  'steps', 'alert', 'choice', 'form', 'approval', 'receipt', 'control',
  'summary', 'guide', 'compare', 'handoff', 'flashcard', 'stack',
])

export function extractWidgetId(text: string): string | null {
  const m = WIDGET_ID_EXTRACT_RE.exec(text)
  return m ? m[0] : null
}

export function isHermesWidgetPayload(raw: Record<string, unknown>): boolean {
  if (typeof raw.type === 'string' && KNOWN_WIDGET_TYPES.has(raw.type.toLowerCase())) return true
  if (typeof raw.id === 'string' && WIDGET_ID_RE.test(raw.id)) return true
  if (Array.isArray(raw.revisions) && raw.revisions.length > 0) return true
  return false
}

/** Load the latest revision payload from `<hermesRoot>/widgets/<id>.json`. */
export function loadStoredWidget(widgetId: string, widgetsDir?: string): Record<string, unknown> | null {
  if (!WIDGET_ID_RE.test(widgetId)) return null
  const dir = widgetsDir ?? path.join(resolveHermesHome(), 'widgets')
  const file = path.join(dir, `${widgetId}.json`)
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
    const revs = Array.isArray(raw.revisions) ? raw.revisions : []
    const latest = revs.length > 0 && revs[revs.length - 1] && typeof revs[revs.length - 1] === 'object'
      ? (revs[revs.length - 1] as Record<string, unknown>)
      : raw
    return {
      ...latest,
      id: latest.id ?? raw.id ?? widgetId,
      rev: latest.rev ?? (revs.length || 1),
      type: latest.type ?? raw.type,
      producer: latest.producer ?? raw.producer,
    }
  } catch {
    return null
  }
}

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return '—'
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val)
  if (typeof val !== 'object') return String(val)
  const v = val as Record<string, unknown>
  if (v.value === null || v.value === undefined) return String(v.text ?? v.label ?? '—')
  const num = typeof v.value === 'number' ? v.value : Number(v.value)
  const fmt = typeof v.format === 'string' ? v.format : ''
  const unit = typeof v.unit === 'string' ? v.unit : ''
  const currency = typeof v.currency === 'string' ? v.currency : 'USD'
  if (Number.isFinite(num)) {
    try {
      if (fmt === 'currency') {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: num % 1 === 0 ? 0 : 2 }).format(num)
      }
      if (fmt === 'percent' || fmt === 'percentage') {
        const pct = Math.abs(num) <= 1.5 ? num * 100 : num
        return `${pct.toFixed(pct % 1 === 0 ? 0 : 1)}%`
      }
      if (fmt === 'number') {
        const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(num)
        return unit ? `${formatted} ${unit}` : formatted
      }
    } catch { /* fall through */ }
    return unit ? `${num} ${unit}` : String(num)
  }
  return unit ? `${v.value} ${unit}` : String(v.value)
}

function formatDelta(delta: unknown): string {
  if (!delta || typeof delta !== 'object') return ''
  const d = delta as Record<string, unknown>
  const raw = typeof d.value === 'number' ? d.value : Number(d.value)
  let text = ''
  if (Number.isFinite(raw)) {
    const sign = raw > 0 ? '+' : ''
    if (Math.abs(raw) <= 1.5 && d.format !== 'number' && !d.currency) {
      text = `${sign}${(raw * 100).toFixed(1)}%`
    } else if (typeof d.currency === 'string') {
      text = `${sign}${formatValue({ value: raw, format: 'currency', currency: d.currency })}`
    } else {
      text = `${sign}${raw}`
    }
  } else if (typeof d.text === 'string') {
    text = d.text
  }
  const period = typeof d.period === 'string' ? d.period : ''
  const good = d.good === 'up' ? raw >= 0 : d.good === 'down' ? raw <= 0 : null
  const cls = good === true ? 'delta-good' : good === false ? 'delta-bad' : 'delta-neutral'
  return `<div class="delta ${cls}">${esc(text)}${period ? ` <span class="muted">${esc(period)}</span>` : ''}</div>`
}

function formatAsOf(asOf: unknown): string {
  if (typeof asOf !== 'string' || !asOf.trim()) return ''
  try {
    const d = new Date(asOf)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    }
  } catch { /* ignore */ }
  return asOf
}

function renderHeader(w: Record<string, unknown>): string {
  const title = typeof w.title === 'string' ? w.title : ''
  const subtitle = typeof w.subtitle === 'string' ? w.subtitle : (typeof w.summary === 'string' ? w.summary : '')
  const type = typeof w.type === 'string' ? w.type : 'widget'
  const badge = typeof w.state === 'string' ? w.state : (typeof w.status === 'string' ? w.status : (typeof w.severity === 'string' ? w.severity : ''))
  const asOf = formatAsOf(w.as_of)
  return `
    <div class="w-head">
      <div class="w-titles">
        <div class="w-kicker">${esc(type.toUpperCase())}${asOf ? ` · ${esc(asOf)}` : ''}</div>
        ${title ? `<div class="w-title">${esc(title)}</div>` : ''}
        ${subtitle ? `<div class="w-sub">${esc(subtitle)}</div>` : ''}
      </div>
      ${badge ? `<span class="w-badge">${esc(badge)}</span>` : ''}
    </div>`
}

function renderMetricOrScoreboard(w: Record<string, unknown>): string {
  const items = Array.isArray(w.items) ? w.items : Array.isArray(w.metrics) ? w.metrics : []
  if (items.length === 0 && w.value !== undefined) {
    items.push({ label: w.label ?? w.title ?? 'Value', value: w.value, delta: w.delta, note: w.note })
  }
  const cards = items.map(it => {
    const row = (it && typeof it === 'object' ? it : { label: String(it) }) as Record<string, unknown>
    return `
      <div class="kpi">
        <div class="kpi-label">${esc(row.label ?? row.name ?? '')}</div>
        <div class="kpi-val">${esc(formatValue(row.value))}</div>
        ${formatDelta(row.delta)}
        ${row.note ? `<div class="kpi-note">${esc(row.note)}</div>` : ''}
      </div>`
  }).join('')
  return `<div class="kpi-grid">${cards}</div>`
}

function renderMeter(w: Record<string, unknown>): string {
  const items = Array.isArray(w.items) ? w.items : [w]
  const rows = items.map(it => {
    const row = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>
    const rawVal = typeof row.value === 'object' && row.value ? Number((row.value as Record<string, unknown>).value) : Number(row.value ?? 0)
    const max = Number(row.max ?? 100) || 100
    const pct = Math.max(0, Math.min(100, max <= 1 ? rawVal * 100 : (rawVal / max) * 100))
    return `
      <div class="meter-row">
        <div class="meter-top"><span>${esc(row.label ?? row.title ?? '')}</span><span class="mono">${esc(formatValue(row.value))}${row.max ? ` / ${esc(row.max)}` : ''}</span></div>
        <div class="meter-track"><div class="meter-fill" style="width:${pct.toFixed(1)}%"></div></div>
        ${row.note ? `<div class="kpi-note">${esc(row.note)}</div>` : ''}
      </div>`
  }).join('')
  return `<div class="stack-gap">${rows}</div>`
}

function renderTable(w: Record<string, unknown>): string {
  const cols = Array.isArray(w.columns) ? w.columns : []
  const rows = Array.isArray(w.rows) ? w.rows : []
  const colDefs = cols.map(c => typeof c === 'string' ? { key: c, label: c } : (c as Record<string, unknown>))
  const th = colDefs.map(c => `<th>${esc(c.label ?? c.key ?? '')}</th>`).join('')
  const trs = rows.map(r => {
    if (Array.isArray(r)) {
      return `<tr>${r.map(cell => `<td>${esc(formatValue(cell))}</td>`).join('')}</tr>`
    }
    const obj = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    const keys = colDefs.length ? colDefs.map(c => String(c.key ?? c.label ?? '')) : Object.keys(obj)
    return `<tr>${keys.map(k => `<td>${esc(formatValue(obj[k]))}</td>`).join('')}</tr>`
  }).join('')
  return `<div class="tbl-wrap"><table>${th ? `<thead><tr>${th}</tr></thead>` : ''}<tbody>${trs}</tbody></table></div>`
}

function renderListLike(w: Record<string, unknown>, type: string): string {
  const rawItems = Array.isArray(w.items) ? w.items
    : Array.isArray(w.steps) ? w.steps
    : Array.isArray(w.events) ? w.events
    : Array.isArray(w.entries) ? w.entries
    : Array.isArray(w.fields) ? w.fields
    : []
  const wid = typeof w.id === 'string' ? w.id : ''
  const rev = typeof w.rev === 'number' ? w.rev : 1
  const rows = rawItems.map((it, idx) => {
    const row = (it && typeof it === 'object' ? it : { label: String(it) }) as Record<string, unknown>
    const label = row.label ?? row.title ?? row.name ?? row.text ?? row.summary ?? ''
    const detail = row.detail ?? row.note ?? row.description ?? row.subtitle ?? (row.value !== undefined ? formatValue(row.value) : '')
    const checked = row.checked === true || row.done === true || row.status === 'done'
    const time = row.time ?? row.at ?? row.date ?? row.when ?? ''
    if (type === 'checklist') {
      const prompt = wid ? `[widget ${wid} rev ${rev}] check ${row.id ?? idx + 1}` : `Toggle item: ${label}`
      return `
        <button class="list-btn ${checked ? 'is-done' : ''}" onclick="sendPrompt(${esc(JSON.stringify(prompt))})">
          <span class="chk">${checked ? '✓' : ''}</span>
          <span class="list-main"><span>${esc(label)}</span>${detail ? `<span class="muted">${esc(detail)}</span>` : ''}</span>
        </button>`
    }
    return `
      <div class="list-row">
        ${time ? `<span class="list-time mono">${esc(time)}</span>` : `<span class="list-dot ${checked ? 'dot-done' : ''}"></span>`}
        <div class="list-main">
          <div class="list-title">${esc(label)}</div>
          ${detail ? `<div class="muted">${esc(detail)}</div>` : ''}
        </div>
        ${row.status ? `<span class="w-pill">${esc(row.status)}</span>` : ''}
      </div>`
  }).join('')
  return `<div class="stack-gap">${rows}</div>`
}

function renderActions(w: Record<string, unknown>, type: string): string {
  const wid = typeof w.id === 'string' ? w.id : ''
  const rev = typeof w.rev === 'number' ? w.rev : 1
  const options = Array.isArray(w.options) ? w.options : Array.isArray(w.actions) ? w.actions : []
  const btns: Array<{ label: string; action: string; primary?: boolean }> = []
  if (type === 'approval' && options.length === 0) {
    btns.push({ label: 'Approve', action: 'approve', primary: true })
    btns.push({ label: 'Reject', action: 'reject' })
  } else {
    for (const o of options) {
      if (typeof o === 'string') btns.push({ label: o, action: o })
      else if (o && typeof o === 'object') {
        const obj = o as Record<string, unknown>
        btns.push({
          label: String(obj.label ?? obj.title ?? obj.id ?? 'Select'),
          action: String(obj.id ?? obj.value ?? obj.action ?? obj.label ?? 'answer'),
          primary: obj.primary === true || obj.style === 'primary',
        })
      }
    }
  }
  if (btns.length === 0) return ''
  return `<div class="btn-row">${btns.map(b => {
    const prompt = wid ? `[widget ${wid} rev ${rev}] ${b.action}` : b.label
    return `<button class="act-btn ${b.primary ? 'primary' : ''}" onclick="sendPrompt(${esc(JSON.stringify(prompt))})">${esc(b.label)}</button>`
  }).join('')}</div>`
}

function renderInner(w: Record<string, unknown>): { html: string; height: number } {
  const type = typeof w.type === 'string' ? w.type.toLowerCase() : 'summary'
  let body = ''
  let height = 220

  if (type === 'stack' && Array.isArray(w.widgets)) {
    const parts = (w.widgets as unknown[])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map(child => `<div class="sub-card">${renderHeader(child)}${renderInner(child).html}</div>`)
    body = `<div class="stack-gap">${parts.join('')}</div>`
    height = Math.min(720, 140 + parts.length * 140)
  } else if (type === 'metric' || type === 'scoreboard') {
    body = renderMetricOrScoreboard(w)
    const count = Array.isArray(w.items) ? w.items.length : 1
    height = Math.min(420, 130 + Math.ceil(count / 2) * 86)
  } else if (type === 'meter') {
    body = renderMeter(w)
    height = 200
  } else if (type === 'table' || type === 'compare') {
    body = renderTable(w)
    const rows = Array.isArray(w.rows) ? w.rows.length : 3
    height = Math.min(480, 130 + rows * 38)
  } else if (['checklist', 'list', 'steps', 'timeline', 'agenda', 'outline', 'sources', 'details', 'entity', 'receipt'].includes(type)) {
    body = renderListLike(w, type)
    const count = (Array.isArray(w.items) ? w.items.length : Array.isArray(w.steps) ? w.steps.length : Array.isArray(w.fields) ? w.fields.length : 3)
    height = Math.min(520, 130 + count * 46)
  } else if (type === 'code' || type === 'diff') {
    const code = typeof w.code === 'string' ? w.code : (typeof w.diff === 'string' ? w.diff : (typeof w.body === 'string' ? w.body : ''))
    body = `<pre class="code-box">${esc(code)}</pre>`
    height = 260
  } else if (type === 'choice' || type === 'approval' || type === 'control') {
    const desc = typeof w.description === 'string' ? w.description : (typeof w.body === 'string' ? w.body : (typeof w.fallback_text === 'string' ? w.fallback_text : ''))
    body = `${desc ? `<div class="body-copy">${esc(desc)}</div>` : ''}${renderListLike(w, type)}${renderActions(w, type)}`
    height = 240
  } else {
    const copy = typeof w.body === 'string' ? w.body : (typeof w.message === 'string' ? w.message : (typeof w.fallback_text === 'string' ? w.fallback_text : ''))
    const extra = Array.isArray(w.items) ? renderMetricOrScoreboard(w) : ''
    body = `${copy ? `<div class="body-copy">${esc(copy)}</div>` : ''}${extra}${renderActions(w, type)}`
    height = extra ? 260 : 180
  }

  const note = typeof w.note === 'string' ? w.note : (typeof w.footer === 'string' ? w.footer : '')
  const footer = note ? `<div class="w-foot">${esc(note)}</div>` : ''
  return { html: `${body}${footer}`, height }
}

const WIDGET_CSS = `
*{box-sizing:border-box}
body{margin:0;padding:12px;background:var(--frange-bg);color:var(--frange-text);font:13.5px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
.w-card{background:var(--frange-raised);border:1px solid var(--frange-border);border-radius:var(--frange-radius,10px);padding:14px;display:flex;flex-direction:column;gap:12px}
.w-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.w-kicker{font-size:10.5px;letter-spacing:.08em;color:var(--frange-dim);font-weight:600}
.w-title{font-size:15.5px;font-weight:650;color:var(--frange-bright);margin-top:2px}
.w-sub{font-size:12.5px;color:var(--frange-dim);margin-top:2px}
.w-badge,.w-pill{font-size:11px;padding:3px 8px;border-radius:999px;border:1px solid var(--frange-border);color:var(--frange-bright);white-space:nowrap}
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px}
.kpi{background:var(--frange-bg);border:1px solid var(--frange-border);border-radius:8px;padding:10px 12px}
.kpi-label{font-size:11.5px;color:var(--frange-dim)}
.kpi-val{font-size:20px;font-weight:700;color:var(--frange-bright);margin-top:3px;font-variant-numeric:tabular-nums}
.kpi-note,.muted{font-size:11.5px;color:var(--frange-dim);margin-top:3px}
.delta{font-size:12px;font-weight:600;margin-top:4px;font-variant-numeric:tabular-nums}
.delta-good{color:#4ade80}.delta-bad{color:#f87171}.delta-neutral{color:var(--frange-dim)}
.stack-gap{display:flex;flex-direction:column;gap:8px}
.meter-top{display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px}
.meter-track{height:8px;border-radius:999px;background:var(--frange-bg);border:1px solid var(--frange-border);overflow:hidden}
.meter-fill{height:100%;background:var(--frange-accent);border-radius:999px}
.tbl-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--frange-border)}
th{color:var(--frange-dim);font-weight:600;font-size:11.5px}
.list-row,.list-btn{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;background:var(--frange-bg);border:1px solid var(--frange-border);width:100%;text-align:left;color:var(--frange-text)}
.list-btn{cursor:pointer;min-height:38px}.list-btn:hover{border-color:var(--frange-accent)}
.list-btn.is-done .list-main{opacity:.65;text-decoration:line-through}
.chk{width:18px;height:18px;border-radius:5px;border:1px solid var(--frange-border);display:inline-flex;align-items:center;justify-content:center;font-size:12px;color:var(--frange-accent);flex:none}
.list-dot{width:7px;height:7px;border-radius:50%;background:var(--frange-dim);flex:none}.dot-done{background:#4ade80}
.list-main{display:flex;flex-direction:column;flex:1;min-width:0}
.list-title{font-weight:500;color:var(--frange-bright)}
.list-time{font-size:11.5px;color:var(--frange-dim);flex:none}
.btn-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
.act-btn{min-height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--frange-border);background:var(--frange-bg);color:var(--frange-bright);font:inherit;font-weight:550;cursor:pointer}
.act-btn.primary{background:var(--frange-accent);color:#000;border-color:transparent}
.code-box{margin:0;padding:10px;border-radius:8px;background:var(--frange-bg);border:1px solid var(--frange-border);overflow-x:auto;font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace}
.body-copy{font-size:13.5px;color:var(--frange-text);white-space:pre-wrap}
.w-foot{font-size:11.5px;color:var(--frange-dim);border-top:1px solid var(--frange-border);padding-top:8px}
.sub-card{border:1px solid var(--frange-border);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:8px}
.mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums}
`

export function renderWidgetCard(payload: Record<string, unknown>): UiSpecContent {
  // Unwrap `{ revisions: [...] }` wrapper if passed raw store JSON
  const w = Array.isArray(payload.revisions) && payload.revisions.length > 0 && typeof payload.revisions[payload.revisions.length - 1] === 'object'
    ? ({ ...(payload.revisions[payload.revisions.length - 1] as Record<string, unknown>), id: payload.id ?? (payload.revisions[payload.revisions.length - 1] as Record<string, unknown>).id } as Record<string, unknown>)
    : payload

  const { html: inner, height } = renderInner(w)
  return {
    status: 'ready',
    initialHeight: height,
    css: WIDGET_CSS,
    html: `<div class="w-card">${renderHeader(w)}${inner}</div>`,
  }
}

export function renderStoredWidgetById(widgetId: string, widgetsDir?: string): UiSpecContent | null {
  const payload = loadStoredWidget(widgetId, widgetsDir)
  if (!payload) return null
  return renderWidgetCard(payload)
}
