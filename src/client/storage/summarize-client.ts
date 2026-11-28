/**
 * Browser client for the owner-only one-shot session summarize endpoint.
 *
 * Performs a single POST with no automatic retry: model calls are never
 * repeated silently on failure.
 */
import { HOST_SUMMARIZE_PATH, HOST_SUMMARIZE_TIMEOUT_MS, MAX_TEXT } from '../constants'
import { clampSummaryText } from '../domain/summarize'

export class SummarizeRequestError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 0) {
    super(message)
    this.name = 'SummarizeRequestError'
    this.code = code
    this.status = status
  }
}

export interface SummarizeRequestOptions {
  readonly locale?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

function createAbort(timeoutMs: number, upstream?: AbortSignal): { signal?: AbortSignal; done: () => void } {
  if (typeof AbortController !== 'function') return { signal: upstream, done: () => {} }
  const controller = new AbortController()
  const onUpstream = () => controller.abort(upstream?.reason)
  if (upstream?.aborted) {
    controller.abort(upstream.reason)
  } else {
    upstream?.addEventListener('abort', onUpstream, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer)
      upstream?.removeEventListener('abort', onUpstream)
    },
  }
}

async function readJson(response: Response): Promise<any> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

function failureOf(response: Response, body: any): SummarizeRequestError {
  const code = typeof body?.code === 'string' && body.code ? body.code : ''
  const message = typeof body?.message === 'string' && body.message ? body.message : `host answered ${response.status}`
  if (response.status === 401 || response.status === 403) {
    return new SummarizeRequestError(code || 'SUMMARIZE_FORBIDDEN', message, response.status)
  }
  if (response.status === 404) {
    return new SummarizeRequestError(code || 'SUMMARIZE_UNAVAILABLE', message, 404)
  }
  if (response.status === 409) {
    return new SummarizeRequestError(code || 'SUMMARIZE_SESSION_BUSY', message, 409)
  }
  if (response.status === 503) {
    return new SummarizeRequestError(code || 'SUMMARIZE_UNAVAILABLE', message, 503)
  }
  return new SummarizeRequestError(code || 'SUMMARIZE_FAILED', message, response.status)
}

/** Ask the host to summarize one session once and return a `MAX_TEXT`-bounded string. */
export async function requestSessionSummary(
  sessionId: string,
  options: SummarizeRequestOptions = {},
): Promise<string> {
  const abort = createAbort(options.timeoutMs ?? HOST_SUMMARIZE_TIMEOUT_MS, options.signal)
  let response: Response
  try {
    response = await fetch(HOST_SUMMARIZE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sessionId,
        ...(options.locale ? { locale: options.locale } : {}),
      }),
      ...(abort.signal === undefined ? {} : { signal: abort.signal }),
    })
  } catch (error) {
    const aborted = (error as { name?: string } | null)?.name === 'AbortError' || abort.signal?.aborted === true
    throw new SummarizeRequestError(
      aborted ? 'SUMMARIZE_ABORTED' : 'SUMMARIZE_UNREACHABLE',
      error instanceof Error ? error.message : 'summary request failed',
      0,
    )
  } finally {
    abort.done()
  }

  const body = await readJson(response)
  if (!response.ok) throw failureOf(response, body)
  if (body?.ok !== true || typeof body.summary !== 'string') {
    throw new SummarizeRequestError('SUMMARIZE_EMPTY_OUTPUT', 'host returned an invalid summary payload', response.status)
  }
  const summary = clampSummaryText(body.summary, MAX_TEXT)
  if (!summary) {
    throw new SummarizeRequestError('SUMMARIZE_EMPTY_OUTPUT', 'summary was empty', response.status)
  }
  return summary
}
