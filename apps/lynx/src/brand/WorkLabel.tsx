import { useEffect, useState } from '@lynx-js/react'
import { waves } from './companion.js'
import { useTheme } from '../ui/theme.js'
import { useReduceMotion } from './reduce-motion.js'
import './work.css'

export function Wave() {
  const { colors } = useTheme()
  const [wave, setWave] = useState(0)
  return <text accessibility-element={true} accessibility-label="Wave to Interfrange"
    style={{ color: colors.blue, lineHeight: '44px', fontSize: '15px', paddingLeft: '16px', paddingRight: '16px' }}
    bindtap={() => setWave(i => (i + 1) % waves.length)}>{waves[wave]}</text>
}

export function WorkLabel({ lines, rotate }: { lines: string[]; rotate: boolean }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * lines.length))
  const reduced = useReduceMotion()
  const line = lines[index % lines.length]
  useEffect(() => {
    if (!rotate || lines.length < 2 || reduced) return
    const timer = setInterval(() => setIndex(i => i + 1), 4000)
    return () => clearInterval(timer)
  }, [rotate, lines.length, reduced])
  const { colors } = useTheme()
  return <text key={line} className={reduced ? '' : 'work-face'} text-maxline="1"
    style={{ width: '100%', color: colors.dim, fontSize: '13px', lineHeight: '20px', textOverflow: 'ellipsis' }}>{line}</text>
}
