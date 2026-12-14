import { phaseMotion } from './motion.generated.js'
import { useTheme } from '../ui/theme.js'
import { useReduceMotion } from './reduce-motion.js'
import './motion.generated.css'

const full = { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%' } as const
const svgFull = { width: '100%', height: '100%' } as const

const labels = {
  connecting: 'Connecting', connected: 'Connected', reconnecting: 'Reconnecting', disconnected: 'Disconnected',
  working: 'Thinking', streaming: 'Replying', tool: 'Running a tool', approval: 'Needs approval',
  question: 'Has a question', complete: 'Done', stopped: 'Stopped', error: 'Error',
} satisfies Record<keyof typeof phaseMotion, string>

interface PhaseProps {
  phase: keyof typeof phaseMotion
  size?: 16 | 22 | 32
  waiting?: boolean
  compact?: boolean
}

export function PhaseEmblem({ phase, size = 32, waiting = false, compact = false }: PhaseProps) {
  const reduceMotion = useReduceMotion()
  const { colors } = useTheme()
  const label = waiting ? 'Working' : phase === 'disconnected' ? 'Offline' : phase === 'reconnecting' ? 'Reconnecting…' : labels[phase]
  const motion = phaseMotion[phase]
  const height = size * motion.vbH / motion.vbW
  return (
    <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '5px' }}
      accessibility-element={!compact} accessibility-label={label}>
      <view style={{ width: `${size}px`, height: `${height}px`, position: 'relative' }}>
        {motion.arcs.map((arc, index) => (
          <view key={index} className={reduceMotion ? '' : arc.className} flatten={false}
            style={{ ...full, transformOrigin: `${arc.originXPct}% ${arc.originYPct}%`, animationIterationCount: phase === 'working' ? 'infinite' : '1' }}>
            <svg content={arc.svg} style={svgFull} />
          </view>
        ))}
      </view>
      {!compact ? <text style={{ lineHeight: '16px', fontSize: '12px', color: phase === 'disconnected' ? colors.error : colors.dim }}>{label}</text> : null}
    </view>
  )
}
