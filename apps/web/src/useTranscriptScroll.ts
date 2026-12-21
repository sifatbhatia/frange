import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export function useTranscriptScroll(segments: readonly unknown[], cachedView = false) {
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const previousTop = useRef(0)
  const [away, setAway] = useState(false)
  const follow = useCallback(() => {
    pinned.current = true
    setAway(false)
    const el = scroller.current
    if (el) {
      el.scrollTop = el.scrollHeight
      previousTop.current = el.scrollTop
    }
  }, [])
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    // A programmatic scroll event may arrive after another token has added
    // height. Only an actual upward move should turn following off.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 4) pinned.current = true
    else if (el.scrollTop < previousTop.current - .5) pinned.current = false
    previousTop.current = el.scrollTop
    setAway(!pinned.current)
  }
  // The live transcript gets its own initial page after a cached preview.
  // Reattach to that new element even when both copies are nonempty.
  const populated = segments.length > 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const pin = () => {
      if (!pinned.current) return
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) el.scrollTop = el.scrollHeight
      previousTop.current = el.scrollTop
    }
    pin()
    const observer = new ResizeObserver(pin)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [populated, cachedView])
  return { scroller, follow, away, onScroll }
}
