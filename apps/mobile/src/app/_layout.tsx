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
    const onConnectScreen = segments[0] === 'connect'
    if (!pairing && !onConnectScreen) {
      router.replace('/connect')
    } else if (pairing && onConnectScreen) {
      router.replace('/')
    }
  }, [loaded, pairing, segments])

  if (!loaded) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.action} size="large" />
      </View>
    )
  }

  const inner = (
    <PairingContext.Provider value={{ pairing, setPairing }}>
      <StatusBar barStyle="light-content" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '500' }, headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Hermes' }} />
        <Stack.Screen name="connect" options={{ title: 'Connect to bridge', presentation: 'modal' }} />
        <Stack.Screen name="sessions" options={{ title: 'Sessions' }} />
      </Stack>
    </PairingContext.Provider>
  )

  if (!pairing) {
    return <GestureHandlerRootView style={styles.root}>{inner}</GestureHandlerRootView>
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <CopilotKitProvider runtimeUrl={runtimeUrl(pairing)} headers={authHeaders(pairing)}>
        {inner}
      </CopilotKitProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  boot: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
})
