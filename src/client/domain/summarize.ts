/** Pure gating and normalization rules for one-shot session summarization. */
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationSnapshot, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MAX_TEXT } from '../constants'

type InputStateWithQuotes = InputState & {
  readonly quotes?: readonly unknown[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Clamp a summary to the real `MAX_TEXT` UTF-16 code-unit limit used by note
 * storage (`items.ts` and `host/normalize.ts`), without splitting a surrogate
 * pair.
 */
export function clampSummaryText(raw: string, maxLength: number = MAX_TEXT): string {
  const normalized = raw.replace(/\r\n?/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim()
  if (!normalized || maxLength <= 0) return ''
  if (normalized.length <= maxLength) return normalized
  let end = maxLength
  const last = normalized.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return normalized.slice(0, Math.max(0, end)).trimEnd()
}

/**
 * True only when the composer has no text (not even whitespace), no reference
 * chips, no quotes, no attachments, no slash command claim, and no queued turns.
 */
export function isComposerCompletelyEmpty(state: InputStateWithQuotes | undefined): boolean {
  if (!state || typeof state !== 'object') return false
  if (state.phase !== 'plain') return false
  if (state.claim !== undefined) return false
  if (state.draft !== '') return false
  if (Array.isArray(state.attachmentIds) && state.attachmentIds.length > 0) return false
  if (Array.isArray(state.occurrences) && state.occurrences.length > 0) return false
  if (Array.isArray(state.quotes) && state.quotes.length > 0) return false
  if (Array.isArray(state.queue) && state.queue.length > 0) return false
  return true
}

/** True when the session inbox projection holds any queued or steering messages. */
export function hasQueuedInbox(inbox: unknown): boolean {
  if (!isRecord(inbox)) return false
  const nextTurn = inbox['next-turn']
  const nextStep = inbox['next-step']
  return (Array.isArray(nextTurn) && nextTurn.length > 0)
    || (Array.isArray(nextStep) && nextStep.length > 0)
}

/** True when the turn-boundary projection reports an open turn. */
export function hasOpenTurn(turnBoundary: unknown): boolean {
  return isRecord(turnBoundary)
    && turnBoundary.openTurnStartSeq !== null
    && turnBoundary.openTurnStartSeq !== undefined
}

/**
 * True only for an ordinary (non-subagent), non-blank, open, idle session with
 * no pending submissions and no history loading in progress.
 */
export function isOrdinaryIdleSession(session: Partial<SessionSnapshot> | undefined): boolean {
  if (!session || typeof session !== 'object') return false
  if (session.removed) return false
  if (session.blank) return false
  if (session.subagent !== null && session.subagent !== undefined) return false
  if (session.openState !== 'open') return false
  if (session.running) return false
  if (session.awaitingFirstTurn) return false
  if (session.loadingOlder) return false
  if (session.historyLoadStatus === 'loading') return false
  if (Array.isArray(session.pendingSubmissions) && session.pendingSubmissions.length > 0) return false
  return true
}

function hasVisibleTextInBlocks(blocks: unknown): boolean {
  if (!Array.isArray(blocks)) return false
  for (const block of blocks) {
    if (!isRecord(block)) continue
    if (block.kind !== 'text' && block.type !== 'text') continue
    if (typeof block.text === 'string' && block.text.trim().length > 0) return true
  }
  return false
}

function isRealUserNode(node: Record<string, unknown>): boolean {
  const kind = node.kind
  const role = node.role
  if (kind !== 'user' && kind !== 'steering' && role !== 'user') return false
  if (isRecord(node.source) && typeof node.source.kind === 'string' && node.source.kind !== 'user') {
    return false
  }
  if (hasVisibleTextInBlocks(node.content) || hasVisibleTextInBlocks(node.blocks)) return true
  return typeof node.text === 'string' && node.text.trim().length > 0
}

function isVisibleAssistantNode(node: Record<string, unknown>): boolean {
  const kind = node.kind
  const role = node.role
  if (kind !== 'assistant' && role !== 'assistant') return false
  if (hasVisibleTextInBlocks(node.blocks) || hasVisibleTextInBlocks(node.content)) return true
  return typeof node.text === 'string' && node.text.trim().length > 0
}

/** Use the published ChatSnapshot's ordered legacy records and exact Turn ends. */
export function chatRoundSignature(chat: unknown): string {
  if (!isRecord(chat) || !isRecord(chat.legacy) || !isRecord(chat.timeline)) return ''
  if (chat.legacy.partial || !Array.isArray(chat.legacy.nodes)) return ''
  const { turns, turnOrder } = chat.timeline
  if (!(turns instanceof Map) || !Array.isArray(turnOrder)) return ''

  const firstHumanByTurn = new Map<number, number>()
  const lastReplyByTurn = new Map<number, number>()
  const humanSeqs = chat.legacy.nodes.flatMap(node =>
    isRecord(node) && typeof node.seq === 'number' && isRealUserNode(node) ? [node.seq] : [])
  for (const node of chat.legacy.nodes) {
    if (!isRecord(node) || node.interrupted || typeof node.seq !== 'number' || typeof node.turn !== 'number'
      || !isVisibleAssistantNode(node)) continue
    lastReplyByTurn.set(node.turn, Math.max(lastReplyByTurn.get(node.turn) ?? -1, node.seq))
  }
  // Walk in timeline order once. User records carry seq, but do not carry a turn field.
  let humanIndex = 0
  humanSeqs.sort((left, right) => left - right)
  for (const number of turnOrder) {
    const turn = turns.get(number)
    const start = turn?.start?.seq
    const end = turn?.end?.seq
    if (typeof start !== 'number' || typeof end !== 'number' || turn.end.data.reason.kind !== 'completed') continue
    while (humanIndex < humanSeqs.length && humanSeqs[humanIndex] <= start) humanIndex += 1
    const firstHuman = humanSeqs[humanIndex]
    if (firstHuman !== undefined && firstHuman < end) firstHumanByTurn.set(number, firstHuman)
  }
  for (let index = turnOrder.length - 1; index >= 0; index -= 1) {
    const number = turnOrder[index]
    const human = firstHumanByTurn.get(number)
    const reply = lastReplyByTurn.get(number)
    const end = turns.get(number)?.end?.seq
    if (human !== undefined && reply !== undefined && reply > human && reply < end) return `${number}:${end}`
  }
  return ''
}

/** Extract the chat view snapshot from a `ConversationSnapshot`, when present. */
export function conversationRoundSignature(conversation: Partial<ConversationSnapshot> | undefined): string {
  if (!conversation || typeof conversation !== 'object') return ''
  const views = conversation.views as { get?: (target: string) => unknown } | undefined
  if (typeof views?.get !== 'function') return ''
  return chatRoundSignature(views.get('chat'))
}
