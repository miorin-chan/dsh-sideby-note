import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MessageKey } from '../i18n/zh'
import { requestHostRefresh, storageMode } from '../storage/state'

export type SummaryRequest = ReturnType<typeof createSummaryRequest>

function resolveSummaryFetch(): typeof fetch {
  const transport = (globalThis as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }).__DSH_TRANSPORT__
  return transport && typeof transport.fetch === 'function'
    ? transport.fetch.bind(transport)
    : globalThis.fetch.bind(globalThis)
}

/** Asks the host to summarize a session. The slash command and the reply button share
 * one instance, so either can finish a save that the other left behind. */
export function createSummaryRequest(canSummarize: (sessionId: string) => boolean, getLocaleId: () => string) {
  // The request behind each session's generated but unsaved summary.
  const retained = new Map<string, string>()
  return {
    available(sessionId: string, input: InputState | undefined): boolean {
      return storageMode() === 'host' && !input?.queue?.length && canSummarize(sessionId)
    },
    /** Settles with nothing once the note is saved, otherwise with the notice to show. */
    async send(sessionId: string, instruction: string, signal: AbortSignal): Promise<MessageKey | undefined> {
      const previous = retained.get(sessionId)
      const retryOnly = previous !== undefined && (!instruction || instruction === previous)
      let outcome: unknown
      try {
        const response = await resolveSummaryFetch()('/api/dsh-sideby-note/summary', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, instruction, retryOnly, locale: getLocaleId() }),
          signal,
        })
        outcome = response.ok ? (await response.json())?.outcome : 'busy'
      } catch {
        return 'composer.summaryUnavailable'
      }
      if (outcome === 'retry-save') {
        if (!retryOnly) retained.set(sessionId, instruction)
        return 'composer.summaryRetrySave'
      }
      if (outcome === 'retry-pending') return 'composer.summaryPending'
      // The host may still hold the summary when it was too busy to answer.
      if (outcome === 'busy') return 'composer.summaryUnavailable'
      retained.delete(sessionId)
      if (outcome === 'not-saved') return 'composer.summaryNotSaved'
      if (outcome !== 'saved') return 'composer.summaryUnavailable'
      if (!signal.aborted) requestHostRefresh()
      return undefined
    },
  }
}
