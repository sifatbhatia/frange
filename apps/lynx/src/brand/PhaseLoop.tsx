import { phaseMotion } from './motion.generated.js'
import { useReduceMotion } from './reduce-motion.js'
import './motion.generated.css'

const full = { position: 'absolute', left: '0px', top: '0px', width: '100%', height: '100%' } as const
const svgFull = { width: '100%', height: '100%' } as const

/**
 * The four-arc traveling pulse, inline-sized for the transcript's waiting row.
 * Reduce Motion shows the static arcs with the same label.
 */
export function PhaseLoop({ label, height = 18 }: { label?: string; height?: number }) {
  const reduceMotion = useReduceMotion()
  const width = (height * phaseMotion.vbW) / phaseMotion.vbH
  if (reduceMotion) {
    return (
      <view style={{ width: `${width}px`, height: `${height}px` }} accessibility-element={true} accessibility-label={label}>
        <svg content={phaseMotion.staticArcs} style={svgFull} />
      </view>
    )
  }
  return (
    <view style={{ width: `${width}px`, height: `${height}px`, position: 'relative' }} accessibility-element={true} accessibility-label={label}>
      {phaseMotion.arcs.map((arc, i) => (
        <view key={`p${i}`} className={arc.className} style={{ ...full, transformOrigin: `${arc.originXPct}% ${arc.originYPct}%` }}>
          <svg content={arc.svg} style={svgFull} />
        </view>
      ))}
    </view>
  )
}
