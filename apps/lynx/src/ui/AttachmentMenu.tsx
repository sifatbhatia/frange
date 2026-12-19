import { light, useTheme } from './theme.js'
import { useReduceMotion } from '../brand/reduce-motion.js'

const actions = [
  { label: 'Camera', path: '<path d="M4 6.5h3L9 4h6l2 2.5h3a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/>' },
  { label: 'Gallery', path: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.7"/><path d="m4 18 4-4 2.5 2.5 5-6 5.5 6"/>' },
  { label: 'Files', path: '<path d="M2.5 6a2 2 0 0 1 2-2H10l2.5 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V6Z M3 10h18"/>' },
]

export function AttachmentMenu({ select }: { select: (source: string) => void }) {
  const { colors } = useTheme()
  const day = colors === light
  const reduced = useReduceMotion()
  return <view className={reduced ? '' : 'menu-in'} flatten={false} style={{ transformOrigin: '12% 100%', position: 'absolute', bottom: '82px', left: '16px', width: '194px', zIndex: 13,
    borderRadius: '20px', backgroundColor: colors.raised, borderColor: colors.border, borderWidth: '1px',
    boxShadow: day ? '0px 6px 22px rgba(42,36,22,0.15)' : '0px 6px 22px rgba(0,0,0,0.4)', padding: '6px' }}>
    {actions.map(({ label, path }, index) => (
      <view className={reduced ? '' : 'press'} key={label} accessibility-element={true} accessibility-label={label} bindtap={() => select(label.toLowerCase())}
        style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', height: '52px', paddingLeft: '12px', gap: '14px' }}>
        <svg style={{ width: '22px', height: '22px' }}
          content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colors.text}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`} />
        <text style={{ fontSize: '16px', color: colors.bright, lineHeight: '52px', flexGrow: 1,
          borderBottomColor: colors.border, borderBottomWidth: index === actions.length - 1 ? '0px' : '1px' }}>{label}</text>
      </view>
    ))}
  </view>
}
