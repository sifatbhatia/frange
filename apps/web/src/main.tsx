import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import './theme.css'

const root = createRoot(document.getElementById('root')!)
if (import.meta.env.BASE_URL === '/app/' && (window.top !== window.self || !window.isSecureContext)) {
  root.render(
    <main className="pairing">
      <div className="pairing-col">
        <h1>Pairing unavailable</h1>
        <p>Open Interfrange directly in a secure browser tab. Use HTTPS or the local preview on your PC.</p>
      </div>
    </main>,
  )
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}
