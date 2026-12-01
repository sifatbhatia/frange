/**
 * Small glyphs drawn from views, so they sit on the exact same optical centre on every platform
 * instead of depending on how each system font places `+` and `↑`.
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

export function ArrowUpIcon({ size = 16, color, stroke = STROKE }: IconProps & { stroke?: number }) {
  const head = size * 0.55
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: 'absolute', left: (size - stroke) / 2, top: 1, width: stroke, height: size - 2, backgroundColor: color, borderRadius: 1 }} />
      <View
        style={{
          position: 'absolute',
          left: (size - head) / 2,
          top: head * 0.28,
          width: head,
          height: head,
          borderTopWidth: stroke,
          borderLeftWidth: stroke,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  )
}

export function StopIcon({ size = 16, color }: IconProps) {
  const box = size * 0.55
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: box, height: box, backgroundColor: color, borderRadius: 2 }} />
    </View>
  )
}

/** A panel with a left rail: the sidebar toggle. */
export function SidebarIcon({ size = 20, color }: IconProps) {
  return (
    <View style={{ width: size, height: size - 3, borderWidth: STROKE, borderColor: color, borderRadius: 4 }}>
      <View style={{ position: 'absolute', left: size * 0.32, top: 0, bottom: 0, width: STROKE, backgroundColor: color }} />
    </View>
  )
}

/** A box, open at the top, with an arrow leaving it: start a new chat. */
export function ComposeIcon({ size = 20, color }: IconProps) {
  const boxTop = size * 0.3
  const seg = size * 0.22
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          position: 'absolute',
          left: 1,
          right: 1,
          bottom: 1,
          top: boxTop,
          borderWidth: STROKE,
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: 5,
          borderBottomRightRadius: 5,
        }}
      />
      <View style={{ position: 'absolute', left: 1, top: boxTop, width: seg, height: STROKE, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ position: 'absolute', right: 1, top: boxTop, width: seg, height: STROKE, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ position: 'absolute', left: size * 0.25, top: 0 }}>
        <ArrowUpIcon size={size * 0.5} color={color} />
      </View>
    </View>
  )
}

export function ChevronDownIcon({ size = 12, color }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.5, height: size * 0.5, borderRightWidth: STROKE, borderBottomWidth: STROKE, borderColor: color, transform: [{ rotate: '45deg' }, { translateY: -size * 0.1 }] }} />
    </View>
  )
}

export function DotsIcon({ size = 18, color }: IconProps) {
  const dot = 3
  return (
    <View style={{ width: size, height: size, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {[0, 1, 2].map(i => <View key={i} style={{ width: dot, height: dot, borderRadius: dot, backgroundColor: color }} />)}
    </View>
  )
}
