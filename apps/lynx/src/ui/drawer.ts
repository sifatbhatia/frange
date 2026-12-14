import { runOnBackground, runOnMainThread, useEffect, useMainThreadRef, useState } from '@lynx-js/react'
import type { MainThread } from '@lynx-js/types'
import { useReduceMotion } from '../brand/reduce-motion.js'

interface Drag {
  x: number
  y: number
  last: number
  time: number
  velocity: number
  start: number
  active: boolean
}

// Position is a fraction of the measured drawer width. Keep touch frames and
// the settling spring on Lynx's UI thread, even while history is being parsed.
export function useDrawer(open: boolean, blocked: boolean, change: (next: boolean) => void) {
  const reduced = useReduceMotion()
  const panel = useMainThreadRef<MainThread.Element | null>(null)
  const shade = useMainThreadRef<MainThread.Element | null>(null)
  const drag = useMainThreadRef<Drag | null>(null)
  const width = useMainThreadRef(0)
  const progress = useMainThreadRef(0)
  const epoch = useMainThreadRef(0)
  const [preview, setPreview] = useState(false)

  const draw = (fraction: number) => {
    'main thread'
    const p = Math.max(0, Math.min(1, fraction))
    progress.current = p
    panel.current?.setStyleProperty('transform', `translateX(${(p - 1) * 100}%)`)
    shade.current?.setStyleProperties({ opacity: `${p}`, transform: p ? 'translateX(0%)' : 'translateX(-100%)' })
  }

  const settle = (to: number, speed: number) => {
    'main thread'
    const ticket = ++epoch.current
    const start = Date.now()
    const delta = progress.current - to
    // Closed-form critically damped response. Carry release velocity into the
    // first frame and invalidate the old trajectory on a new drag.
    const tick = () => {
      'main thread'
      if (ticket !== epoch.current) return
      const t = (Date.now() - start) / 1000
      if (reduced || t >= 0.25 || Math.abs(delta) < 0.001) {
        draw(to)
        if (!to) runOnBackground(setPreview)(false)
        return
      }
      draw(to + (delta + (speed + 32 * delta) * t) * Math.exp(-32 * t))
      requestAnimationFrame(tick)
    }
    tick()
  }

  const goal = useMainThreadRef(-1)
  useEffect(() => {
    if (open) setPreview(true)
    runOnMainThread((target: number) => {
      'main thread'
      if (goal.current === target) return
      goal.current = target
      drag.current = null
      settle(target, 0)
    })(open ? 1 : 0)
  }, [open])

  const end = (cancelled: boolean) => {
    'main thread'
    const d = drag.current
    drag.current = null
    if (!d?.active) return
    const v = cancelled || Date.now() - d.time > 100 ? 0 : d.velocity
    const target = cancelled ? open : progress.current + v * 0.2 >= 0.5
    goal.current = target ? 1 : 0
    settle(goal.current, v)
    if (target !== open) runOnBackground(change)(target)
  }
  const start = (e: MainThread.TouchEvent) => {
    'main thread'
    if (blocked || !width.current || e.touches.length !== 1) { end(true); return }
    const { pageX: x, pageY: y } = e.touches[0]
    if (!open && x > Math.max(56, progress.current * width.current)) return
    drag.current = { x, y, last: x, time: Date.now(), start: progress.current, velocity: 0, active: false }
  }
  const move = (e: MainThread.TouchEvent) => {
    'main thread'
    const d = drag.current
    if (!d) return
    if (e.touches.length !== 1) { end(true); return }
    const { pageX: x, pageY: y } = e.touches[0]
    const dx = x - d.x
    if (!d.active) {
      if (Math.max(Math.abs(dx), Math.abs(y - d.y)) < 10) return
      if (Math.abs(dx) < Math.abs(y - d.y) * 1.5 || (!open && dx < 0) || (open && dx > 0)) {
        drag.current = null
        return
      }
      epoch.current++
      d.start = progress.current
      d.active = true
      if (!open) runOnBackground(setPreview)(true)
    }
    const now = Date.now()
    const v = (x - d.last) * 1000 / Math.max(8, now - d.time) / width.current
    d.velocity = d.velocity * 0.35 + v * 0.65
    d.last = x
    d.time = now
    draw(d.start + dx / width.current)
  }
  const release = () => { 'main thread'; end(false) }
  const cancel = () => { 'main thread'; end(true) }
  return { start, move, release, cancel, panel, shade, width, preview }
}
