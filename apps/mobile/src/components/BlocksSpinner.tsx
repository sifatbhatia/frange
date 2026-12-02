import { useMemo } from 'react'
import { View } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { colors } from '../lib/theme'

const CYCLE = 1400
const STEP = 130

/**
 * Nine blocks shrinking and growing in a diagonal sweep across a 3x3 grid (the "Blocks" loader from loading.dev, MIT),
 * in the app's accent. Holds still at rest under reduced motion.
 */
export function BlocksSpinner({ size = 18, active = true, color = colors.link }: { size?: number; active?: boolean; color?: string }) {
  const reduced = useReducedMotion()
  const gap = Math.max(1, size * 0.1)
  const block = (size - gap * 2) / 3
  const keyframes = useMemo(
    () => ({
      '0%': { transform: [{ scale: 1 }] },
      '28%': { transform: [{ scale: 0.3 }] },
      '55%': { transform: [{ scale: 1 }] },
      '100%': { transform: [{ scale: 1 }] },
    }),
    [],
  )
  // A cycle repeats forever, so each block is delayed by its place in the sweep: the ones above and left go first.
  const cells = Array.from({ length: 9 }, (_, i) => ({ i, delay: ((i / 3 | 0) + (i % 3)) * STEP }))
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ width: size, height: size, flexDirection: 'row', flexWrap: 'wrap', gap }}
    >
      {cells.map(({ i, delay }) => (
        <Animated.View
          key={i}
          style={[
            { width: block, height: block, borderRadius: block * 0.22, backgroundColor: color },
            active && !reduced && {
              animationName: keyframes,
              animationDuration: CYCLE,
              animationDelay: delay,
              animationIterationCount: 'infinite',
              animationTimingFunction: 'ease-in-out',
            },
          ]}
        />
      ))}
    </View>
  )
}
