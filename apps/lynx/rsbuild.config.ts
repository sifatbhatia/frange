import { defineConfig } from '@rsbuild/core'
import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin'
import { LynxTemplatePlugin } from '@lynx-js/template-webpack-plugin'

/**
 * Turns on the page config that lets `fetch` hand back a readable streaming body. Without it a
 * run's event stream only arrives when the whole reply is finished (or, with the deprecated
 * `useStreaming` flag, is parsed as a private chunk format and fails as "malformed response").
 * The React plugin has no option for it, so it is set where the bundle is encoded.
 */
const streamingFetch = {
  name: 'frange:streaming-fetch',
  setup(api: { modifyBundlerChain(fn: (chain: any) => void): void }) {
    api.modifyBundlerChain((chain) => {
      chain.plugin('frange:streaming-fetch').use(
        class {
          apply(compiler: any) {
            compiler.hooks.thisCompilation.tap('frange:streaming-fetch', (compilation: any) => {
              LynxTemplatePlugin.getLynxTemplatePluginHooks(compilation).beforeEncode.tap('frange:streaming-fetch', (args) => {
                args.encodeData.sourceContent.config.enableFetchAPIStandardStreaming = true
                return args
              })
            })
          }
        },
      )
    })
  },
}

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
    streamingFetch,
  ],
  environments: {
    lynx: {},
  },
})
