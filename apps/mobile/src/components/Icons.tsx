/**
 * Three tiny glyphs drawn from views, so they sit on the exact same optical centre on every
 * platform instead of depending on how each system font happens to place `+` and `↑`.
 */
import { View } from 'react-native'

interface IconProps {
  size?: number
  color: string
}

const STROKE = 1.5

export function PlusIcon({ size = 16, color }: IconProps) {
  const offset = (size - STROKE) / 2
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: 'absolute', left: 0, top: offset, width: size, height: STROKE, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ position: 'absolute', top: 0, left: offset, width: STROKE, height: size, backgroundColor: color, borderRadius: 1 }} />
    </View>
  )
}

export function ArrowUpIcon({ size = 16, color }: IconProps) {
  const head = size * 0.55
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: 'absolute', left: (size - STROKE) / 2, top: 1, width: STROKE, height: size - 2, backgroundColor: color, borderRadius: 1 }} />
      <View
        style={{
          position: 'absolute',
          left: (size - head) / 2,
          top: head * 0.28,
          width: head,
          height: head,
          borderTopWidth: STROKE,
          borderLeftWidth: STROKE,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  )
}

export function StopIcon({ size = 16, color }: IconProps) {
  const box = size * 0.62
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: box, height: box, borderWidth: STROKE, borderColor: color, borderRadius: 2 }} />
    </View>
  )
}
