import { useTheme } from './theme.js'

export interface SlashItem {
  text: string
  display?: string
  meta?: string
}

interface SlashMenuProps {
  items: SlashItem[]
  select: (item: SlashItem) => void
}

/** Completion rows floating above the composer; taps must land before the input's blur hides the menu. */
export function SlashMenu({ items, select }: SlashMenuProps) {
  const { colors } = useTheme()
  const visible = items.slice(0, 4)
  if (!visible.length) return null
  return <view style={{
    display: 'flex', width: '100%', backgroundColor: colors.raised, borderRadius: '18px', borderWidth: '1px', borderColor: colors.border,
    padding: '4px', marginBottom: '8px', flexDirection: 'column',
  }}>
    {visible.map((item, index) => (
      <view key={item.text} bindtap={() => select(item)} style={{
        display: 'flex', height: '44px', flexDirection: 'row', alignItems: 'center', paddingLeft: '14px', paddingRight: '14px',
        justifyContent: 'space-between', borderRadius: '13px', columnGap: '8px',
        ...(index ? { borderTopWidth: '1px', borderTopColor: colors.border } : {}),
      }}>
        <text text-maxline="1" style={{ color: colors.bright, fontSize: '15px', fontWeight: '500', flexShrink: 0,
          maxWidth: item.meta ? '60%' : '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.display || item.text}</text>
        {item.meta ? <text text-maxline="1" style={{ color: colors.dim, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          flexGrow: 1, flexBasis: '0px', minWidth: '0px', flexShrink: 1, textAlign: 'right' }}>{item.meta}</text> : null}
      </view>
    ))}
  </view>
}
