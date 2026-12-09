import './env.js'
import { loadConfig } from './config.js'
import { startServer } from './server.js'

process.on('uncaughtException', err => {
  console.error('[bridge] uncaughtException:', err)
})
process.on('unhandledRejection', err => {
  console.error('[bridge] unhandledRejection:', err)
})

const config = loadConfig()
startServer(config)
