import { useEffect, useRef, useState } from 'react'
import { Dialog } from './Controls.js'

export function RemoteScanner({ close, found }: { close: () => void; found: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const preview = video.current!
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    let stream: MediaStream | undefined
    let timer: number
    let stopped = false
    function stop() {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach(t => t.stop())
      preview.srcObject = null
    }
    async function start() {
      const { default: decode } = await import('jsqr')
      if (stopped || !context) return
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
      if (stopped) return stop()
      preview.srcObject = stream
      await preview.play()
      const scan = () => {
        if (stopped) return
        const w = preview.videoWidth, h = preview.videoHeight
        const side = Math.min(w, h)
        if (side && preview.readyState >= 2) {
          const size = Math.min(720, side)
          canvas.width = canvas.height = size
          context.drawImage(preview, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size)
          const result = decode(context.getImageData(0, 0, size, size).data, size, size)
          if (result) { stop(); found(result.data); return }
        }
        timer = window.setTimeout(scan, 160)
      }
      scan()
    }
    void start().catch(() => {
      if (!stopped) setError('Camera unavailable. Allow camera access, or scan with the phone camera and open the link in your browser.')
      stop()
    })
    const hide = () => { if (document.hidden) { stop(); close() } }
    document.addEventListener('visibilitychange', hide)
    return () => { stop(); document.removeEventListener('visibilitychange', hide) }
  }, [])
  return <Dialog title="Scan pairing code" close={close} className="remote-camera">
    {error ? <p role="alert">{error}</p> : <>
      <video ref={video} muted playsInline autoPlay />
      <p>Point the camera at the OpenTunnel code on your PC.</p>
    </>}
  </Dialog>
}
