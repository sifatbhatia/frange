import type { ChatAction } from './store.js'

type Chunk = Extract<ChatAction, { type: 'delta' | 'reasoningDelta' }>
type StreamAction = Chunk | Extract<ChatAction, { type: 'reasoning' | 'textEnd' }>

/** IDs on the wire may be reused by the next turn. Keep a local namespace and
 * flush text before anything that could change its position in the transcript. */
export function turnStream(run: string, dispatch: (action: StreamAction) => void) {
  let index = 0
  let active: Chunk | undefined
  let messageId = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  function flush() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (active?.text) {
      dispatch({ ...active })
      active.text = ''
    }
  }
  function end() {
    flush()
    if (active?.type === 'delta') dispatch({ type: 'textEnd' })
    if (active?.type === 'reasoningDelta') dispatch({ type: 'reasoning', active: false })
    active = undefined
    messageId = ''
  }
  function write(type: Chunk['type'], data: Record<string, unknown>) {
    if (typeof data.delta !== 'string' || !data.delta) return
    const id = typeof data.messageId === 'string' ? data.messageId : ''
    if (!active || type !== active.type || (id && messageId && id !== messageId)) {
      end()
      messageId = id
      active = { type, id: `${run}-${++index}`, text: data.delta }
      if (type === 'reasoningDelta') dispatch({ type: 'reasoning', active: true })
      flush()
    } else {
      if (!messageId) messageId = id
      active.text += data.delta
      timer ??= setTimeout(flush, 32)
    }
  }
  return { write, end, flush, cancel: () => { clearTimeout(timer); timer = undefined; active = undefined } }
}
