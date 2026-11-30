import { StyleSheet, Text, Pressable, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HistoryList } from '../components/HistoryList'
import { colors, spacing, typography } from '../lib/theme'

export default function SessionsScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={10}><Text style={styles.back}>Back</Text></Pressable>
        <Text style={styles.title}>History</Text>
        <View style={{ width: 32 }} />
      </View>
      <HistoryList
        onSelect={id => router.dismissTo({ pathname: '/', params: { t: id } })}
        onNew={() => router.dismissTo('/')}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  back: { ...typography.small, color: colors.textDim },
  title: { ...typography.heading, color: colors.textDim },
})
