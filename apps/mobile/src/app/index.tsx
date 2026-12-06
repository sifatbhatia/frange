import { useCallback, useState } from 'react'
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ChatScreen, TOP_H } from '../components/chat/ChatScreen'
import { HistoryList } from '../components/HistoryList'
import { ComposeIcon, SidebarIcon } from '../components/Icons'
import { usePairing } from '../lib/pairing-context'
import { colors, spacing, typography } from '../lib/theme'

const newId = () => `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
const SIDEBAR = 300
const WIDE = 940

/** One screen: the chat, plus the conversation list as a collapsible sidebar when there is room. */
export default function Index() {
  const { t } = useLocalSearchParams<{ t?: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { pairing } = usePairing()
  const { width } = useWindowDimensions()
  const wide = width >= WIDE
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [draftId, setDraftId] = useState(newId)
  const [version, setVersion] = useState(0)
  const [createdId, setCreatedId] = useState<string | null>(null)

  const threadId = t ?? draftId
  const isDraft = !t
  const showSidebar = wide && sidebarOpen

  const newChat = useCallback(() => {
    setDraftId(newId())
    setCreatedId(null)
    setVersion(v => v + 1)
    router.replace('/')
  }, [router])

  const open = useCallback((id: string) => {
    setVersion(v => v + 1)
    router.replace({ pathname: '/', params: { t: id } })
  }, [router])

  const onActivity = useCallback(async () => {
    setVersion(v => v + 1)
    // Hermes swaps the first-words title for a short summary a moment after the reply; look again so it shows unprompted.
    setTimeout(() => setVersion(v => v + 1), 2500)
    setTimeout(() => setVersion(v => v + 1), 5000)
    if (!isDraft || !pairing) return
    // A draft becomes a real session on its first run: find its Hermes id to highlight it.
    try {
      const res = await fetch(`${pairing.baseUrl}/api/threads`, { headers: { authorization: `Bearer ${pairing.token}` } })
      const { threads } = (await res.json()) as { threads: { threadId: string; sessionId: string }[] }
      setCreatedId(threads.find(x => x.threadId === threadId)?.sessionId ?? null)
    } catch { /* highlight is cosmetic */ }
  }, [isDraft, pairing, threadId])

  const chat = (
    <ChatScreen
      key={threadId}
      threadId={threadId}
      isDraft={isDraft}
      onActivity={onActivity}
      onNewChat={newChat}
      onToggleSidebar={showSidebar ? undefined : wide ? () => setSidebarOpen(true) : () => router.push('/sessions')}
      onOpenSettings={() => router.push('/settings')}
    />
  )

  if (!wide) return chat

  return (
    <View style={styles.canvas}>
      <View style={styles.frame}>
        {showSidebar && (
          <View style={[styles.sidebar, { paddingTop: insets.top }]}>
            <View style={styles.sideTop}>
              <Pressable onPress={() => setSidebarOpen(false)} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Hide conversations">
                <SidebarIcon color={colors.textDim} />
              </Pressable>
              <Pressable onPress={newChat} hitSlop={10} style={styles.iconBtn} accessibilityLabel="New chat">
                <ComposeIcon color={colors.textDim} />
              </Pressable>
            </View>
            <View style={styles.sideList}>
              <HistoryList activeId={t ?? createdId ?? undefined} version={version} onSelect={open} onDeleted={id => { if (id === (t ?? createdId)) newChat() }} />
            </View>
            <Pressable onPress={() => router.push('/settings')} style={styles.profile} accessibilityLabel="Settings">
              <View style={styles.avatar}><Text style={styles.avatarText}>H</Text></View>
              <Text style={styles.profileName}>Interfrange</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.main}>{chat}</View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: colors.bg },
  frame: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.bg,
  },
  sidebar: { width: SIDEBAR, backgroundColor: colors.sidebar, borderRightWidth: 1, borderRightColor: colors.border },
  sideTop: { height: TOP_H, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl - 2 },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  sideList: { flex: 1 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl - 2, paddingVertical: spacing.lg },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.bgOverlay, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.small, color: colors.text },
  profileName: { ...typography.body, fontSize: 16.5, color: colors.text },
  main: { flex: 1 },
})
