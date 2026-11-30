import { useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRouter } from 'expo-router'
import { parsePairingPayload } from '../lib/pairing'
import { colors, spacing, typography } from '../lib/theme'

/** Scan the QR the bridge prints at startup. */
export default function Scan() {
  const router = useRouter()
  const [permission, request] = useCameraPermissions()
  const handled = useRef(false)

  const onScan = ({ data }: { data: string }) => {
    if (handled.current) return
    const pair = parsePairingPayload(data)
    if (!pair) return
    handled.current = true
    router.replace({ pathname: '/pair', params: { host: pair.baseUrl.replace(/^https?:\/\//, ''), token: pair.token } })
  }

  return (
    <View style={styles.root}>
      {!permission ? null : !permission.granted ? (
        <View style={styles.center}>
          <Text style={styles.text}>Camera access is needed to scan the pairing code.</Text>
          <Pressable onPress={request}><Text style={styles.link}>Allow camera</Text></Pressable>
        </View>
      ) : (
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScan} />
      )}
      <Pressable onPress={() => router.back()} style={styles.close} hitSlop={12}><Text style={styles.link}>Cancel</Text></Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xl },
  text: { ...typography.body, color: colors.text, textAlign: 'center' },
  link: { ...typography.body, color: colors.action },
  close: { position: 'absolute', bottom: 48, alignSelf: 'center', backgroundColor: 'rgba(16,15,15,0.7)', paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: 8 },
})
