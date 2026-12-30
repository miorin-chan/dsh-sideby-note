import React from 'react'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationSnapshot } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { isListedSession } from '@miorin/dsh-session-list/catalog'
import type { MessageKey } from '../i18n/zh'
import { STORE_READY_LISTENERS } from '../storage/events'
import { storageMode } from '../storage/state'
import { Glyph, Tooltip } from './primitives'

export const REPLY_ACTIONS_SLOT = 'conversation.chat.assistant-actions'

type ReplyActionProps = PropsRuntime<typeof REPLY_ACTIONS_SLOT>
type SessionHooks = Partial<Pick<ReplyActionProps, 'useSession' | 'useConversation'>>

function hasExchange(conversation: ConversationSnapshot): boolean {
  const chat = conversation.views.get('chat')
  return !!chat?.navigation.items().some(({ turn, prompt, response }) =>
    prompt && response && chat.timeline.turns.get(turn)?.end?.data.reason.kind === 'completed')
}

/** Whether the session is idle after at least one completed exchange. */
export function useSummarizable({ useSession, useConversation }: SessionHooks): boolean {
  const idle = useSession?.((session: SessionSnapshot) => session.openState === 'open' && !session.blank && !session.removed
    && !session.subagent && !session.running && !session.loadingOlder && !session.awaitingFirstTurn && !session.inbox.hasUnsettled)
  return useConversation?.(conversation => idle && hasExchange(conversation)) ?? false
}

/** A turn without reply text, such as the summary's own, leaves the button on the reply before it. */
function isLatestReply({ timeline: { turnOrder, turns } }: ChatSnapshot, messageId: ReplyActionProps['messageId']): boolean {
  for (let i = turnOrder.length - 1; i >= 0; i--) {
    const reply = turns.get(turnOrder[i]!)?.data.get('turn-tail')?.closing?.finalNode.messageId
    if (reply !== undefined) return reply === messageId
  }
  return false
}

function subscribeStorage(listener: () => void) {
  STORE_READY_LISTENERS.add(listener)
  return () => { STORE_READY_LISTENERS.delete(listener) }
}

interface SummaryActionProps extends ReplyActionProps {
  say(key: MessageKey): string
  /** Reports its own outcome and settles when the button may be used again. */
  summarize(sessionId: string): Promise<void>
}

/** Summarizes the conversation from the action row of its latest reply. */
export function SummaryAction(props: SummaryActionProps) {
  const { sessionId, messageId, useChat, useSessions, useWorkspaces } = props
  const latest = useChat(chat => isLatestReply(chat, messageId))
  const listed = useSessions(state => isListedSession(state.byId[sessionId]))
  const archived = useWorkspaces(state => state.archivedSessionIds.includes(sessionId))
  return latest && listed && !archived ? <SummaryButton {...props} /> : null
}

function SummaryButton({ sessionId, say, summarize, ...hooks }: SummaryActionProps) {
  const [busy, setBusy] = React.useState(false)
  const reasonId = React.useId()
  const hosted = React.useSyncExternalStore(subscribeStorage, () => storageMode() === 'host')
  const summarizable = useSummarizable(hooks)
  const unavailable = !busy && !(hosted && summarizable)
  const label = say('composer.summarize')
  const reason = say('composer.summaryUnavailable')
  // Like the native branch action, stay focusable so the tooltip can explain a refusal.
  const button = (
    <button
      type="button"
      className="dsh-an-replyAction"
      aria-label={label}
      aria-busy={busy || undefined}
      aria-disabled={busy || unavailable || undefined}
      aria-describedby={unavailable ? reasonId : undefined}
      data-action-ongoing={busy || undefined}
      data-unavailable={unavailable || undefined}
      onClick={busy || unavailable ? undefined : () => {
        setBusy(true)
        void summarize(sessionId).finally(() => setBusy(false))
      }}
    >
      <Glyph name="IconSparkleRegular" />
    </button>
  )
  return (
    <>
      {Tooltip
        ? <Tooltip label={unavailable ? reason : label} side="bottom" openOnClick={unavailable}>{button}</Tooltip>
        : button}
      {unavailable ? <span id={reasonId} className="dsh-an-srOnly">{reason}</span> : null}
    </>
  )
}
