import { useCallback, useState } from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ChatScreen, TOP_H } from '../components/chat/ChatScreen'
import { HistoryList } from '../components/HistoryList'
import { usePairing } from '../lib/pairing-context'
import { colors, spacing, typography } from '../lib/theme'

const newId = () => `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
const SIDEBAR = 272
const WIDE = 940

/** One screen: the chat, plus the conversation list as a sidebar when there is room. */
export default function Index() {
  const { t } = useLocalSearchParams<{ t?: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { pairing } = usePairing()
  const { width } = useWindowDimensions()
  const wide = width >= WIDE
  const [draftId, setDraftId] = useState(newId)
  const [version, setVersion] = useState(0)
  const [createdId, setCreatedId] = useState<string | null>(null)

  const threadId = t ?? draftId
  const isDraft = !t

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
      onOpenHistory={wide ? undefined : () => router.push('/sessions')}
      onOpenSettings={() => router.push('/settings')}
    />
  )

  if (!wide) return chat

  return (
    <View style={styles.row}>
      <View style={[styles.sidebar, { paddingTop: insets.top }]}>
        <Text style={styles.brand}>Hermes</Text>
        <HistoryList activeId={t ?? createdId ?? undefined} version={version} onSelect={open} onNew={newChat} />
      </View>
      <View style={styles.main}>{chat}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  sidebar: { width: SIDEBAR, borderRightWidth: 1, borderRightColor: colors.border },
  brand: { ...typography.heading, color: colors.textDim, paddingHorizontal: spacing.lg, height: TOP_H, lineHeight: TOP_H },
  main: { flex: 1 },
})
