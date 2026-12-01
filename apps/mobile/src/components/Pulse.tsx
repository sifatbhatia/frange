import type { ReactNode } from 'react'
import type { StyleProp, TextStyle } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { DURATION } from '../lib/motion'

/** Text that breathes while something is happening (state indication). Holds still under reduced motion. */
export function Pulse({ active = true, style, children }: { active?: boolean; style?: StyleProp<TextStyle>; children: ReactNode }) {
  const reduced = useReducedMotion()
  return (
    <Animated.Text
      style={[
        style,
        active && !reduced && {
          animationName: { from: { opacity: 1 }, to: { opacity: 0.45 } },
          animationDuration: DURATION.pulse,
          animationIterationCount: 'infinite',
          animationDirection: 'alternate',
          animationTimingFunction: 'ease-in-out',
        },
      ]}
    >
      {children}
    </Animated.Text>
  )
}
