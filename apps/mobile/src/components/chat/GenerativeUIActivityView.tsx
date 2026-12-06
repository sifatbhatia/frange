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
import { buildDocument } from '../../lib/card-document'

interface Props {
  activityType: string
  content: Record<string, any>
}

export function GenerativeUIActivityView({ activityType, content }: Props) {
  const [height, setHeight] = useState<number>(typeof content.initialHeight === 'number' ? content.initialHeight : 240)
  const webviewRef = useRef<any>(null)
  const [scriptError, setScriptError] = useState(false)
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
      } else if (data.type === 'cardError') {
        // The page-supplied message never reaches the UI — the flag alone is shown.
        setScriptError(true)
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
        <Text style={styles.errorText}>{typeof content.error === 'string' && content.error ? content.error : 'The interactive answer could not be rendered.'}</Text>
      </View>
    )
  }

  if (!ready) {
    return (
      <View style={[styles.frame, { height: Math.min(height, 200) }, styles.center]}>
        <ActivityIndicator color={colors.action} />
        <Text style={styles.placeholder}>{content.placeholderMessages?.[0] ?? 'Building card…'}</Text>
      </View>
    )
  }

  const onMessage = (event: any) => handle(event.nativeEvent?.data)

  const errorLine = scriptError ? (
    <Text style={styles.scriptErrorLine}>This card ran into a script error, so it may be incomplete.</Text>
  ) : null

  if (Platform.OS === 'web') {
    return (
      <View style={styles.frame}>
        <View style={{ height }}>
          <iframe
            ref={frameRef}
            title="generative-ui"
            sandbox="allow-scripts"
            srcDoc={doc}
            style={{ width: '100%', height: '100%', border: 'none', background: 'transparent' }}
            onLoad={() => {}}
          />
        </View>
        {errorLine}
      </View>
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native-only; must not load on web
  const WebView = require('react-native-webview').WebView
  return (
    <View style={styles.frame}>
      <View style={{ height }}>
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
      {errorLine}
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
    backgroundColor: 'transparent',
    alignSelf: 'stretch',
    marginVertical: spacing.xs,
  },
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  placeholder: { ...typography.small, color: colors.textDim },
  errorText: { ...typography.small, color: colors.warn, padding: spacing.md },
  scriptErrorLine: {
    fontSize: 12,
    color: colors.textFaint ?? colors.textDim,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
})
