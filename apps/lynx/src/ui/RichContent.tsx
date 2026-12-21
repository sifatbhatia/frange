import { useInitData, useState } from '@lynx-js/react'
import { FormattedText } from './Transcript.js'
import { useTheme } from './theme.js'
import { comparison, type Comparison } from './scale.js'
import { activityContent } from './store.js'

interface RichProps {
  variant: 'markdown' | 'card' | 'media' | 'browser'
  payload: string
  prompt?: (text: string) => void
  owner?: object
  thread?: string
}

const FALLBACK: Record<string, string> = {
  card: 'Interactive card',
  media: 'Attachment',
  browser: 'Live browser view',
}

declare module '@lynx-js/types' {
  interface IntrinsicElements {
    'frange-rich': {
      variant: string
      payload: string
      style: { width: string; height: string }
      bindrichsize: (event: { detail: { height: number } }) => void
      bindrichprompt: (event: { detail: { text: string } }) => void
    }
  }
}

function ScaleCard({ control }: { control: Comparison }) {
  const { colors } = useTheme()
  const [value, setValue] = useState(control.read)
  const adjust = (direction: number) => {
    control.choose(control.read() + direction * control.step)
    setValue(control.read())
  }
  const button = { width: '44px', lineHeight: '44px', fontSize: '22px', textAlign: 'center', color: colors.blue } as const
  return <view style={{ gap: '8px', borderTopWidth: '1px', borderTopColor: colors.edge, paddingBottom: '12px' }}>
    <view style={{ flexDirection: 'row', alignItems: 'center' }}>
      <text style={{ flexGrow: 1, flexShrink: 1, color: colors.bright, fontSize: '16px', fontWeight: '500' }}>{control.label}: {value}</text>
      <text style={button} accessibility-element={true} accessibility-label={`Decrease ${control.label}`} bindtap={() => adjust(-1)}>-</text>
      <text style={button} accessibility-element={true} accessibility-label={`Increase ${control.label}`} bindtap={() => adjust(1)}>+</text>
    </view>
    {control.rows.map((row, i) => <view key={i} style={{ flexDirection: 'row', gap: '8px' }}>
      <text style={{ flexGrow: 1, flexShrink: 1, fontSize: '15px', color: colors.text }}>{row.label}</text>
      <text style={{ flexShrink: 1, fontSize: '15px', fontWeight: '500', color: colors.bright }}>{(value * row.rate).toFixed(2)} {control.unit}</text>
    </view>)}
    {control.building ? <text style={{ color: colors.dim }}>Comparing...</text> : null}
  </view>
}

export function RichContent({ variant, payload, prompt, owner, thread }: RichProps) {
  const { colors } = useTheme()
  const [height, setHeight] = useState(variant === 'card' || variant === 'browser' ? 240 : 44)
  const { androidRichContent } = useInitData() as { androidRichContent?: boolean }
  const control = variant === 'card' && owner && thread && comparison(owner, thread, activityContent(payload))
  if (control) return <ScaleCard key={control.key} control={control} />
  if (!androidRichContent) return variant === 'markdown' ? <FormattedText value={payload} /> :
    <text style={{ color: colors.dim }}>{`${FALLBACK[variant] ?? 'Content'} is not available on this device.`}</text>
  return <frange-rich variant={variant} payload={payload} style={{ width: '100%', height: `${height}px` }}
    bindrichsize={({ detail }) => {
      if (detail.height > 0 && detail.height !== height) {
        setHeight(detail.height)
      }
    }}
    bindrichprompt={({ detail }) => { if (variant === 'card' && detail.text?.trim()) prompt?.(detail.text) }} />
}
