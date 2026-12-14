import { useEffect, useState } from '@lynx-js/react'
import { launchMotion } from './motion.generated.js'
import { ink, useTheme } from '../ui/theme.js'
import { useReduceMotion } from './reduce-motion.js'
import './motion.generated.css'

// One launch performance per app process (per Lynx engine): the first mount animates,
// everything after — new chat, tab return, foregrounding — renders the final lockup.
let launchPlayed = false

const full = { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%' } as const
const svgFull = { width: '100%', height: '100%' } as const

function StaticLockup({ width, fade }: { width: number; fade?: boolean }) {
  const { colors } = useTheme()
  return (
    <view className={fade ? 'bm-settle' : undefined} style={{ width: `${width}px`, height: `${(width * launchMotion.vbH) / launchMotion.vbW}px` }} accessibility-element={true} accessibility-label="Interfrange">
      <svg content={ink(launchMotion.staticLockup, colors)} style={svgFull} />
    </view>
  )
}

/**
 * The horizontal Interfrange lockup. The first mount of the process plays the launch motion
 * (arcs draw, push inward, the emblem settles left, the wordmark reveals); every later mount
 * is the static final lockup. `settle` swaps to the static lockup immediately with the brand
 * fade — nothing ever waits for the animation.
 */
export function LaunchLockup({ settle, width = 252 }: { settle?: boolean; width?: number }) {
  const { colors } = useTheme()
  const reduceMotion = useReduceMotion()
  const [animated] = useState(() => !reduceMotion && !launchPlayed)
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    if (!animated) return
    const timer = setTimeout(() => {
      launchPlayed = true
    }, launchMotion.durationMs)
    return () => clearTimeout(timer)
  }, [animated])

  useEffect(() => {
    if (animated && settle && !settled) {
      launchPlayed = true
      setSettled(true)
    }
  }, [animated, settle, settled])

  if (!animated || settled) return <StaticLockup width={width} fade={animated && settled} />

  const height = (width * launchMotion.vbH) / launchMotion.vbW
  const word = launchMotion.word!
  return (
    <view style={{ width: `${width}px`, height: `${height}px`, position: 'relative' }} accessibility-element={true} accessibility-label="Interfrange">
      <view
        className={launchMotion.positionClass!}
        style={{ ...full, transformOrigin: `${launchMotion.originXPct}% ${launchMotion.originYPct}%` }}
      >
        {launchMotion.frames.map((svg, i) => (
          <view key={`f${i}`} className={launchMotion.frameClasses[i]} style={full}>
            <svg content={svg} style={svgFull} />
          </view>
        ))}
        {launchMotion.solidArcs.map((svg, i) => (
          <view key={`a${i}`} className={launchMotion.solidClasses[i]} style={full}>
            <svg content={svg} style={svgFull} />
          </view>
        ))}
      </view>
      <view
        className={word.outerClass}
        style={{
          position: 'absolute',
          left: `${word.leftPct}%`,
          top: `${word.topPct}%`,
          width: `${word.widthPct}%`,
          height: `${word.heightPct}%`,
          overflow: 'hidden',
        }}
      >
        <view className={word.innerClass} style={full}>
          <svg content={ink(word.svg, colors)} style={svgFull} />
        </view>
      </view>
    </view>
  )
}
