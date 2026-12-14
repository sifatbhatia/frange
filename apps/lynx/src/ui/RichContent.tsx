import { useInitData, useState } from '@lynx-js/react'
import { FormattedText } from './Transcript.js'
import { useTheme } from './theme.js'

interface RichProps {
  variant: 'markdown' | 'card' | 'media' | 'browser'
  payload: string
  prompt?: (text: string) => void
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

export function RichContent({ variant, payload, prompt }: RichProps) {
  const { colors } = useTheme()
  const [height, setHeight] = useState(variant === 'card' || variant === 'browser' ? 240 : 44)
  const { androidRichContent } = useInitData() as { androidRichContent?: boolean }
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
