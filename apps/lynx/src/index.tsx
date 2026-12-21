import { root } from '@lynx-js/react'

import { App } from './App.js'

root.render(<App />)

// Keep the UI alive across the dev-server's hot reloads without remounting the whole tree (a
// remount would drop an open SSE stream, which is exactly what the spike is testing).
if (import.meta.webpackHot) {
  import.meta.webpackHot.accept()
}