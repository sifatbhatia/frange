import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HistoryList } from '../components/HistoryList'
import { ComposeIcon } from '../components/Icons'
import { TOP_H } from '../components/chat/ChatScreen'
import { colors, spacing, typography } from '../lib/theme'

/** Conversation list as its own screen, for phones. */
export default function SessionsScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={10}><Text style={styles.back}>Back</Text></Pressable>
        <Pressable onPress={() => router.dismissTo('/')} hitSlop={10} style={styles.iconBtn} accessibilityLabel="New chat">
          <ComposeIcon color={colors.textDim} />
        </Pressable>
      </View>
      <HistoryList onSelect={id => router.dismissTo({ pathname: '/', params: { t: id } })} />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.sidebar },
  top: { height: TOP_H, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.xl - 2 },
  back: { ...typography.body, fontSize: 16, color: colors.textDim },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
})
