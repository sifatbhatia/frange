/**
 * Sandboxed renderer for `open-generative-ui` activities — the OpenIntelligentUI
 * contract: shared theme CSS + CDN importmap, the generated html/css/js running in
 * isolation, host callbacks sendPrompt/openLink/resize validated bridge-side.
 *
 * Native: react-native-webview with postMessage bridge. Web: iframe with srcdoc.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, StyleSheet, Platform, ActivityIndicator, Linking } from 'react-native'
import { colors, spacing, typography, radii } from '../../lib/theme'
import { useChatActions } from './chat-context'

interface Props {
  activityType: string
  content: Record<string, any>
}

const IMPORTMAP = {
  imports: {
    three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
    echarts: 'https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js',
    'chart.js': 'https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js',
  },
}

function buildDocument(content: Record<string, any>): string {
  const css = content.css ?? ''
  const html = content.html ?? ''
  const jsFunctions = content.jsFunctions ?? {}
  const jsExpressions = content.jsExpressions ?? {}
  const fns = Object.entries(jsFunctions)
    .map(([name, body]) => `window[${JSON.stringify(name)}] = ${body};`)
    .join('\n')
  const exprs = Object.entries(jsExpressions)
    .map(([key, body]) => `try { window[${JSON.stringify(key)}] = (${body}); } catch (e) { console.error(e) }`)
    .join('\n')

  return `<!doctype html>
<html><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script type="importmap">${JSON.stringify(IMPORTMAP)}</script>
<style>
  html,body{margin:0;padding:0;background:transparent;color:#CECDC3;font-family:ui-sans-serif,system-ui,sans-serif}
  *{box-sizing:border-box}
  ${css}
</style>
</head><body>
${html}
<script>
function sendPrompt(text){ window.ReactNativeWebView ? window.ReactNativeWebView.postMessage(JSON.stringify({type:'sendPrompt',text})) : parent.postMessage({type:'sendPrompt',text}, '*') }
function openLink(url){ if(!/^https:\\/\\//.test(url)) return; window.ReactNativeWebView ? window.ReactNativeWebView.postMessage(JSON.stringify({type:'openLink',url})) : parent.postMessage({type:'openLink',url}, '*') }
function reportHeight(){ var h = document.body.scrollHeight; window.ReactNativeWebView ? window.ReactNativeWebView.postMessage(JSON.stringify({type:'resize',height:h})) : parent.postMessage({type:'resize',height:h}, '*') }
window.addEventListener('load', function(){ setTimeout(reportHeight, 60); setTimeout(reportHeight, 400) })
new ResizeObserver(reportHeight).observe(document.body)
${fns}
${exprs}
</script>
</body></html>`
}

export function GenerativeUIActivityView({ activityType, content }: Props) {
  const [height, setHeight] = useState<number>(typeof content.initialHeight === 'number' ? content.initialHeight : 240)
  const webviewRef = useRef<any>(null)
  const { sendPrompt } = useChatActions()
  const ready = content.status === 'ready' && (content.html || content.css)
  const errored = content.status === 'error'

  const doc = useMemo(() => (ready ? buildDocument(content) : ''), [ready, content])
  const frameRef = useRef<any>(null)

  const handle = useCallback((raw: unknown) => {
    try {
      const data = typeof raw === 'string' ? JSON.parse(raw) : (raw as any) ?? {}
      if (data.type === 'resize' && typeof data.height === 'number') {
        setHeight(Math.max(80, Math.min(data.height + 8, 1600)))
      } else if (data.type === 'openLink' && typeof data.url === 'string' && data.url.startsWith('https://')) {
        Linking.openURL(data.url)
      } else if (data.type === 'sendPrompt') {
        if (typeof data.text === 'string' && data.text.trim()) sendPrompt(data.text.trim().slice(0, 2000))
      }
    } catch { /* malformed frame */ }
  }, [sendPrompt])

  useEffect(() => {
    if (Platform.OS !== 'web') return
    const listener = (e: MessageEvent) => {
      if (e.source && e.source === frameRef.current?.contentWindow) handle(e.data)
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [handle])

  if (activityType !== 'open-generative-ui') return null

  if (errored) {
    return (
      <View style={styles.frame}>
        <Text style={styles.errorText}>generative UI failed to parse — the agent’s answer continues in text</Text>
      </View>
    )
  }

  if (!ready) {
    return (
      <View style={[styles.frame, { height: Math.min(height, 200) }, styles.center]}>
        <ActivityIndicator color={colors.action} />
        <Text style={styles.placeholder}>{content.placeholderMessages?.[0] ?? 'building interactive answer…'}</Text>
      </View>
    )
  }

  const onMessage = (event: any) => handle(event.nativeEvent?.data)

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.frame, { height }]}>
        <iframe
          ref={frameRef}
          title="generative-ui"
          sandbox="allow-scripts"
          srcDoc={doc}
          style={{ width: '100%', height: '100%', border: 'none', borderRadius: 4, background: 'transparent' }}
          onLoad={() => {}}
        />
      </View>
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native-only; must not load on web
  const WebView = require('react-native-webview').WebView
  return (
    <View style={[styles.frame, { height }]}>
      <WebView
        ref={webviewRef}
        originWhitelist={['about:blank']}
        source={{ html: doc, baseUrl: 'about:blank' }}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        allowsFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: radii.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'transparent',
    alignSelf: 'stretch',
    marginVertical: spacing.xs,
  },
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  placeholder: { ...typography.small, color: colors.textDim },
  errorText: { ...typography.small, color: colors.warn, padding: spacing.md },
})
