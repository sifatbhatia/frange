import faces from '../../../../brand/kaomoji.json'
import { frames, tools } from './kaomoji.generated.js'
import type { ChatState } from '../ui/store.js'
import type { agentPhase, BridgePhase } from './motion-state.js'

export type Phase = BridgePhase | NonNullable<ReturnType<typeof agentPhase>>
export const waves = faces.wave
const thinking = [...faces.thinking, ...frames]
const toolLines: Record<string, string> = { ...tools, ...faces.tools }

export function companionLines(phase: Phase | null, state: Pick<ChatState, 'segments' | 'workLabel'>): string[] {
  switch (phase) {
    case 'working': return state.workLabel?.trim() ? [state.workLabel.trim()] : thinking
    case 'streaming': return faces.writing
    case 'complete': return faces.complete
    case 'approval': return faces.approval
    case 'question': return faces.question
    case 'tool': {
      for (let i = state.segments.length - 1; i >= 0; i--) {
        const item = state.segments[i]
        if (item.kind !== 'tool' || item.status !== 'running') continue
        const name = item.name.replace(/^hermes_/, '')
        return [typeof toolLines[name] === 'string' ? toolLines[name] : `)( ·_· )( ${name.replace(/_/g, ' ')}…`]
      }
      return []
    }
    default: return []
  }
}
