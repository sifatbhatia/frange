import { useMemo } from 'react'
import { ChatScreen } from '../components/chat/ChatScreen'

/** The active thread — v1 keeps one continuing conversation per device. */
export default function Index() {
  const threadId = useMemo(() => 'main', [])
  return <ChatScreen threadId={threadId} />
}
