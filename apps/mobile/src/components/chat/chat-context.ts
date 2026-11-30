import { createContext, useContext } from 'react'

export interface ChatActions {
  /** Send a user message into the current conversation (used by generated UI). */
  sendPrompt: (text: string) => void
}

export const ChatActionsContext = createContext<ChatActions>({ sendPrompt: () => {} })

export const useChatActions = () => useContext(ChatActionsContext)
