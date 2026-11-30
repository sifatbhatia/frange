import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import { colors, spacing, typography, radii } from '../lib/theme'
import { normalizeBaseUrl, savePairing, parsePairingPayload } from '../lib/pairing'
import { bridge } from '../lib/bridge'
import { usePairing } from '../lib/pairing-context'

type Status = { kind: 'idle' } | { kind: 'testing' } | { kind: 'error'; message: string }

export default function ConnectScreen() {
  const router = useRouter()
  const { setPairing } = usePairing()
  const [host, setHost] = useState('')
  const [token, setToken] = useState('')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  const connect = async () => {
    // QR payload paste supported in the host field.
    const qr = parsePairingPayload(host)
    const baseUrl = qr?.baseUrl ?? normalizeBaseUrl(host)
    const tok = qr?.token ?? token.trim()
    if (!baseUrl) {
      setStatus({ kind: 'error', message: 'Enter the bridge address, e.g. 192.168.1.20:8787' })
      return
    }
    if (!tok) {
      setStatus({ kind: 'error', message: 'Enter the token the bridge printed on startup' })
      return
    }
    setStatus({ kind: 'testing' })
    const pairing = { baseUrl, token: tok, pairedAt: Date.now() }
    try {
      const health = await bridge.health(pairing)
      if (!health.ok) throw new Error('bridge not healthy')
      await savePairing(pairing)
      setPairing(pairing)
      router.replace('/')
    } catch (e) {
      setStatus({ kind: 'error', message: `Could not reach the bridge: ${(e as Error).message}` })
    }
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Connect to your bridge</Text>
      <Text style={styles.blurb}>
        The bridge runs beside your Hermes gateway and pairs this app to it. Start it with{' '}
        <Text style={styles.mono}>pnpm --filter @hermes-companion/bridge start</Text> on the machine
        running Hermes, then enter the address and token it prints.
      </Text>

      <Text style={styles.label}>Bridge address</Text>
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
        placeholder="paste the pairing token"
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />

      {status.kind === 'error' && <Text style={styles.error}>{status.message}</Text>}

      <TouchableOpacity style={styles.button} onPress={connect} disabled={status.kind === 'testing'}>
        {status.kind === 'testing' ? (
          <ActivityIndicator color={colors.bg} />
        ) : (
          <Text style={styles.buttonText}>Connect</Text>
        )}
      </TouchableOpacity>

      <Text style={styles.hint}>
        Same network: use the machine's LAN IP. Remote gateway: run the bridge on the gateway host
        and use its public address or tunnel.
      </Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colors.bg },
  container: { padding: spacing.xl, gap: spacing.md, maxWidth: 520, width: '100%', alignSelf: 'center' },
  title: { ...typography.title, color: colors.text, marginTop: spacing.xl },
  blurb: { ...typography.small, color: colors.textDim, lineHeight: 20 },
  mono: { fontFamily: 'monospace', color: colors.accent },
  label: { ...typography.small, color: colors.textDim, marginTop: spacing.sm },
  input: {
    backgroundColor: colors.bgRaised,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 16,
  },
  error: { color: colors.error, ...typography.small },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  buttonText: { color: colors.bg, fontWeight: '700', fontSize: 16 },
  hint: { ...typography.small, color: colors.textFaint, marginTop: spacing.lg },
})
