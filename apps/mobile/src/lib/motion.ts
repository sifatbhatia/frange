import { cubicBezier, Easing, Keyframe } from 'react-native-reanimated'

/** Strong ease-out for UI: starts fast, so a response is visible the moment it is asked for. */
export const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1)
export const EASE_OUT_FN = Easing.bezier(0.23, 1, 0.32, 1)

/** Milliseconds. Press is snappy in, a touch slower out; UI stays well under 300. */
export const DURATION = { press: 120, release: 160, state: 150, menuIn: 160, pulse: 1400 } as const

/** A menu grows from the corner nearest its trigger: scale 0.96 to 1 with a fade, never from nothing. */
export const POP_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.96 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: EASE_OUT_FN },
}).duration(DURATION.menuIn)
