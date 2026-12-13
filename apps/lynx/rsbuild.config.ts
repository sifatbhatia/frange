import { defineConfig } from '@rsbuild/core'
import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin'

// One entry (`main`), mirrored by `LynxHost.swift` / the Android host, which both load
// "main.lynx" and pass a route in as init data.
export default defineConfig({
  source: {
    entry: {
      main: './src/index.tsx',
    },
  },
  plugins: [
    // enableNewGesture is required by @lynx-js/lynx-ui, whose components are built on main-thread
    // gesture scripts (Input keyboard avoidance, List, Sheet, SwipeAction).
    pluginReactLynx({ enableNewGesture: true }),
  ],
  environments: {
    lynx: {},
  },
})