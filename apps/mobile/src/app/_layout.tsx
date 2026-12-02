import { useEffect, useState } from 'react'
import { StatusBar, View, ActivityIndicator, StyleSheet } from 'react-native'
import { Stack, useRouter, useSegments } from 'expo-router'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { CopilotKitProvider } from '@copilotkit/react-native/headless'
import { loadPairing, savePairing, webAutoPair, type Pairing } from '../lib/pairing'
import { runtimeUrl, authHeaders } from '../lib/bridge'
import { colors } from '../lib/theme'
import { PairingContext } from '../lib/pairing-context'

export default function RootLayout() {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [loaded, setLoaded] = useState(false)
  const router = useRouter()
  const segments = useSegments()

  useEffect(() => {
    ;(async () => {
      try {
        const auto = webAutoPair()
        if (auto) await savePairing(auto)
        setPairing(auto ?? (await loadPairing()))
      } catch {
        setPairing(null)
      } finally {
        // Never stay on the loading screen: without a stored pairing the app shows the connect screen.
        setLoaded(true)
      }
    })()
  }, [])

  useEffect(() => {
    if (!loaded) return
    const open = segments[0] === 'connect' || segments[0] === 'scan' || segments[0] === 'pair'
    if (!pairing && !open) router.replace('/connect')
    else if (pairing && segments[0] === 'connect') router.replace('/')
  }, [loaded, pairing, segments, router])

  if (!loaded) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.textDim} />
      </View>
    )
  }

  const inner = (
    <PairingContext.Provider value={{ pairing, setPairing }}>
      <StatusBar barStyle="light-content" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade' }}>
        {/* These screens need the CopilotKit provider, which only exists once paired. Mounting them first (as the
            default route '/' does on a fresh install) throws "useCopilotKit must be used within CopilotKitProvider"
            and the app closes. */}
        <Stack.Protected guard={!!pairing} redirectTo="/connect">
          <Stack.Screen name="index" />
          <Stack.Screen name="sessions" />
          <Stack.Screen name="settings" />
        </Stack.Protected>
        <Stack.Screen name="connect" />
        <Stack.Screen name="scan" />
        <Stack.Screen name="pair" />
      </Stack>
    </PairingContext.Provider>
  )

  return (
    <GestureHandlerRootView style={styles.root}>
      {pairing ? (
        <CopilotKitProvider runtimeUrl={runtimeUrl(pairing)} headers={authHeaders(pairing)}>
          {inner}
        </CopilotKitProvider>
      ) : inner}
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  boot: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
})
