import { useState } from 'react'
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors, measure, radii, spacing, typography } from '../lib/theme'
import { normalizeBaseUrl, parsePairingPayload, savePairing, webOrigin } from '../lib/pairing'
import { bridge } from '../lib/bridge'
import { usePairing } from '../lib/pairing-context'

export default function ConnectScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { setPairing } = usePairing()
  const [host, setHost] = useState(webOrigin())
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    // A pasted pairing link (hermescompanion://pair?…) fills both fields at once.
    const link = parsePairingPayload(host)
    const baseUrl = link?.baseUrl ?? normalizeBaseUrl(host)
    const tok = link?.token ?? token.trim()
    if (!baseUrl) return setError('Enter the bridge address, like 192.168.1.20:8787.')
    if (!tok) return setError('Enter the token the bridge printed.')
    setBusy(true)
    setError(null)
    const pairing = { baseUrl, token: tok, pairedAt: Date.now() }
    try {
      await bridge.health(pairing)
      // /health is open; prove the token against an authenticated route before saving.
      await bridge.sessions(pairing, { limit: 1 })
      await savePairing(pairing)
      setPairing(pairing)
      router.replace('/')
    } catch (e) {
      const status = (e as { status?: number }).status
      setError(status === 401 ? 'That token isn’t right.' : `Couldn’t reach ${baseUrl}. Check the address and that the bridge is running.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, { paddingTop: insets.top + spacing.xxl }]} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Interfrange</Text>
      <Text style={styles.blurb}>Connect to the bridge running next to your Hermes gateway.</Text>

      {Platform.OS !== 'web' && (
        <Pressable onPress={() => router.push('/scan')} style={styles.scan}>
          <Text style={styles.action}>Scan the QR code</Text>
        </Pressable>
      )}

      <Text style={styles.label}>Address</Text>
      <TextInput
        style={styles.input}
        value={host}
        onChangeText={setHost}
        placeholder="192.168.1.20:8787"
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />

      <Text style={styles.label}>Token</Text>
      <TextInput
        style={styles.input}
        value={token}
        onChangeText={setToken}
        placeholder="printed by the bridge"
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        onSubmitEditing={connect}
      />

      {!!error && <Text style={styles.error}>{error}</Text>}

      <View style={styles.row}>
        <Pressable onPress={connect} disabled={busy} hitSlop={8}>
          {busy ? <ActivityIndicator color={colors.textDim} /> : <Text style={styles.action}>Connect</Text>}
        </Pressable>
      </View>

      <Text style={styles.hint}>
        On the machine running Hermes: <Text style={styles.mono}>pnpm start</Text>. Away from home, reach it over Tailscale or a tunnel — the token is the only lock.
      </Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colors.bg },
  container: { padding: spacing.xl, gap: spacing.md, maxWidth: measure, width: '100%', alignSelf: 'center' },
  title: { ...typography.title, fontSize: 28, color: colors.text },
  blurb: { ...typography.body, color: colors.textDim, marginBottom: spacing.lg },
  scan: { paddingVertical: spacing.sm },
  label: { ...typography.small, color: colors.textFaint, marginTop: spacing.sm },
  input: {
    ...typography.body,
    color: colors.textBright,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderStrong,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  error: { ...typography.small, color: colors.error },
  row: { flexDirection: 'row', paddingTop: spacing.lg },
  action: { ...typography.body, color: colors.action },
  hint: { ...typography.small, color: colors.textFaint, marginTop: spacing.xl, lineHeight: 21 },
  mono: { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, monospace' }), color: colors.textDim },
})
