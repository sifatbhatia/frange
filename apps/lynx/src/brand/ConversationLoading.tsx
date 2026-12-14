import { useEffect, useRef, useState } from '@lynx-js/react'
import { conversationMotion } from './motion.generated.js'
import { shouldShowConversationLoader } from './motion-state.js'
import { useReduceMotion } from './reduce-motion.js'
import './motion.generated.css'

const full = { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%' } as const
const svgFull = { width: '100%', height: '100%' } as const

/**
 * The emblem draw/push/fade loop shown while a conversation hydrates. It never flashes on
 * instant opens: the loader appears only once `active` has stayed true for 250 ms, and it is
 * removed immediately when `active` goes false (content, error or cancel).
 */
export function ConversationLoading({ active, size = 88 }: { active: boolean; size?: number }) {
  const reduceMotion = useReduceMotion()
  const [activeSince, setActiveSince] = useState<number | null>(null)
  const [visible, setVisible] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (active) {
      const since = Date.now()
      setActiveSince(since)
      timer.current = setTimeout(() => setVisible(shouldShowConversationLoader(since, Date.now())), 250)
      return () => {
        if (timer.current) clearTimeout(timer.current)
      }
    }
    setActiveSince(null)
    setVisible(false)
    if (timer.current) clearTimeout(timer.current)
  }, [active])

  if (!visible) return null

  const height = (size * conversationMotion.vbH) / conversationMotion.vbW
  if (reduceMotion) {
    return (
      <view style={{ width: `${size}px`, height: `${height}px` }} accessibility-element={true} accessibility-label="Loading conversation">
        <svg content={conversationMotion.staticEmblem} style={svgFull} />
      </view>
    )
  }
  return (
    <view style={{ width: `${size}px`, height: `${height}px`, position: 'relative' }} accessibility-element={true} accessibility-label="Loading conversation">
      <view className={conversationMotion.fadeClass!} style={full}>
        {conversationMotion.frames.map((svg, i) => (
          <view key={`f${i}`} className={conversationMotion.frameClasses[i]} style={full}>
            <svg content={svg} style={svgFull} />
          </view>
        ))}
        {conversationMotion.solidArcs.map((svg, i) => (
          <view key={`a${i}`} className={conversationMotion.solidClasses[i]} style={full}>
            <svg content={svg} style={svgFull} />
          </view>
        ))}
      </view>
    </view>
  )
}
