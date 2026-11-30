import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { normalizeBaseUrl, savePairing } from '../lib/pairing'
import { bridge } from '../lib/bridge'
import { usePairing } from '../lib/pairing-context'
import { colors, spacing, typography } from '../lib/theme'

/** Deep link target: hermescompanion://pair?host=<host:port>&token=<token> (QR or camera app). */
export default function Pair() {
  const { host, token } = useLocalSearchParams<{ host?: string; token?: string }>()
  const router = useRouter()
  const { setPairing } = usePairing()
  const [failed, setFailed] = useState<string | null>(null)

  const pairing = useMemo(() => {
    const baseUrl = host ? normalizeBaseUrl(String(host)) : null
    return baseUrl && token ? { baseUrl, token: String(token), pairedAt: 0 } : null
  }, [host, token])

  useEffect(() => {
    if (!pairing) return
    let live = true
    bridge.health(pairing)
      .then(async () => {
        const saved = { ...pairing, pairedAt: Date.now() }
        await savePairing(saved)
        if (!live) return
        setPairing(saved)
        router.replace('/')
      })
      .catch(() => live && setFailed(`Couldn’t reach ${pairing.baseUrl}. Is the bridge running and on the same network?`))
    return () => { live = false }
  }, [pairing, router, setPairing])

  const error = !pairing ? 'This pairing link is incomplete.' : failed
  return (
    <View style={styles.root}>
      {error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.textDim} />}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  error: { ...typography.small, color: colors.error, textAlign: 'center' },
})
