import { useEffect, useState } from 'react'
import { StatusBar, View, ActivityIndicator, StyleSheet } from 'react-native'
import { Stack, useRouter, useSegments } from 'expo-router'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { CopilotKitProvider } from '@copilotkit/react-native/headless'
import { loadPairing, type Pairing } from '../lib/pairing'
import { runtimeUrl, authHeaders } from '../lib/bridge'
import { colors } from '../lib/theme'
import { PairingContext } from '../lib/pairing-context'

export default function RootLayout() {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [loaded, setLoaded] = useState(false)
  const router = useRouter()
  const segments = useSegments()

  useEffect(() => {
    loadPairing().then(p => {
      setPairing(p)
      setLoaded(true)
    })
  }, [])

  useEffect(() => {
    if (!loaded) return
    const onConnect = segments[0] === 'connect'
    if (!pairing && !onConnect) router.replace('/connect')
    else if (pairing && onConnect) router.replace('/')
  }, [loaded, pairing, segments])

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
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade' }} />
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
