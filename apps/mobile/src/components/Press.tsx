import { useState, type ComponentRef, type ReactNode, type Ref } from 'react'
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { DURATION, EASE_OUT } from '../lib/motion'

interface PressProps extends Omit<PressableProps, 'style' | 'children'> {
  style?: StyleProp<ViewStyle>
  children: ReactNode
  ref?: Ref<ComponentRef<typeof Pressable>>
  /** Scale while pressed. 0.97 reads as physical without drawing attention. */
  scale?: number
}

/**
 * A pressable that answers the finger on press-in: a small scale and a touch of dimming, as a
 * transition so it retargets if the press is released early. Reduced motion keeps the dimming
 * and drops the scale.
 */
export function Press({ style, children, scale = 0.97, disabled, onPressIn, onPressOut, ...rest }: PressProps) {
  const [down, setDown] = useState(false)
  const reduced = useReducedMotion()
  const active = down && !disabled
  return (
    <Pressable
      {...rest}
      disabled={disabled}
      onPressIn={e => { setDown(true); onPressIn?.(e) }}
      onPressOut={e => { setDown(false); onPressOut?.(e) }}
    >
      <Animated.View
        style={[
          style,
          {
            transform: [{ scale: active && !reduced ? scale : 1 }],
            opacity: active ? 0.85 : 1,
            transitionProperty: ['transform', 'opacity'],
            transitionDuration: active ? DURATION.press : DURATION.release,
            transitionTimingFunction: EASE_OUT,
          },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  )
}
