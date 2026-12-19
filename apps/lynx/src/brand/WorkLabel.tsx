import { useEffect, useState } from '@lynx-js/react'
import { frames, tools } from './kaomoji.generated.js'
import { useTheme } from '../ui/theme.js'
import { useReduceMotion } from './reduce-motion.js'
import { PhaseEmblem } from './PhaseEmblem.js'
import './work.css'

export function WorkLabel({ tool, status, phase }: { tool?: string; status?: string; phase: 'working' | 'tool' }) {
  const [index, setIndex] = useState(0)
  const reduced = useReduceMotion()
  const name = tool?.replace(/^hermes_/, '')
  const label = status?.trim() || (name ? (typeof tools[name] === 'string' ? tools[name] : `(ᵔ_ᵔ) ${name.replace(/_/g, ' ')}…`) : '')
  const line = label || frames[index]
  // Split only the expression, including arms and table props, from the verb.
  const parts = /^((?:\(|┬)[^\n]*?[)و☞づง■┻])\s+([a-z].*)$/i.exec(line)
  const face = parts?.[1]
  const caption = parts?.[2] || line
  useEffect(() => {
    if (label || reduced) return
    const timer = setInterval(() => setIndex(i => (i + 1) % frames.length), 2600)
    return () => clearInterval(timer)
  }, [label, reduced])
  const { colors } = useTheme()
  const type = { fontSize: '14px', lineHeight: '22px' }
  return <view style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', flexGrow: 1, flexShrink: 1, flexBasis: '0px', gap: '6px' }}>
    <view style={{ width: '16px', height: '22px', justifyContent: 'center', alignItems: 'center', flexShrink: 0 }}>
      <PhaseEmblem phase={phase} size={16} compact />
    </view>
    {face ? <view key={face} flatten={false} className={reduced ? '' : 'work-face'} style={{ flexShrink: 0 }}>
      <text style={{ ...type, color: colors.text }}>{face}</text>
    </view> : null}
    <text style={{ ...type, flexGrow: 1, flexShrink: 1, flexBasis: '0px', color: colors.dim }}>{caption}</text>
  </view>
}
