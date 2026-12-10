/** Voice dictation state machine for the note composer: capture, transcribe, review and insert. */
import React from 'react'
import { copyText } from '../domain/clipboard'
import {
  RecordingError,
  type DraftRange,
  type InsertResult,
  type RecordingFailure,
  type SpeechSelection,
  type VoiceRecordingHandle,
  type VoiceRuntime,
} from '@miorin/dsh-voice-dictation'

export type VoicePhase = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'review' | 'notice'
export type VoiceSay = (key: string, vars?: Record<string, string | number>) => string

export interface VoiceAction { label: string; run: () => void; disabled?: boolean }
export interface VoiceNotice { text: string; sticky: boolean; actions: VoiceAction[] }

export interface PendingTranscript {
  text: string
  conflict: boolean
  over: number
  remaining: number
}

export interface VoiceView {
  phase: VoicePhase
  available: boolean
  active: boolean
  canStart: boolean
  blocksSubmit: boolean
  blocksRecall: boolean
  elapsed: string
  slow: boolean
  recording?: VoiceRecordingHandle
  notice?: VoiceNotice
  say: VoiceSay
  start: () => void
  stop: () => void
  cancel: () => void
  retry: () => void
  insert: () => void
  truncate: () => void
  copy: () => void
  discard: () => void
  closeNotice: () => void
  micRef: React.RefObject<HTMLButtonElement | null>
  cancelRef: React.RefObject<HTMLButtonElement | null>
  stopRef: React.RefObject<HTMLButtonElement | null>
  insertRef: React.RefObject<HTMLButtonElement | null>
}

interface VoiceDictationOptions {
  runtime: VoiceRuntime
  say: VoiceSay
  report: (kind: string) => void
  getDraft: () => string
  getRange: () => DraftRange
  insertText: (text: string, options?: { range?: DraftRange; truncate?: boolean }) => InsertResult | { kind: 'blocked' }
  focusDraft: () => void
  onActiveChange?: (active: boolean) => void
  disabled?: boolean
  sessionKey?: string
}

interface ActiveCapture {
  recording: VoiceRecordingHandle
  abort: AbortController
  generation: number
  snapshot: string
  range: DraftRange
  maxDurationSeconds: number
  maxAudioBytes: number
  selection: SpeechSelection
  startedAt: number
  audioBase64?: string
  timer?: number
  autoStop?: number
}

const READY_PHASES = new Set(['ready', 'standby', 'waking'])
const FAILURE_KEYS: Record<RecordingFailure, string> = {
  unavailable: 'voice.unsupported',
  permission: 'voice.permission',
  deviceMissing: 'voice.noDevice',
  empty: 'voice.empty',
  cancelled: '',
  interrupted: 'voice.interrupted',
}

/** Encode the PCM WAV for the existing JSON Remote carrier. */
function audioBase64(bytes: Uint8Array): string {
  let text = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(text)
}

function elapsedText(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function clearTimers(current: ActiveCapture): void {
  if (current.timer !== undefined) window.clearInterval(current.timer)
  if (current.autoStop !== undefined) window.clearTimeout(current.autoStop)
  current.timer = undefined
  current.autoStop = undefined
}

export function useVoiceDictation(options: VoiceDictationOptions): VoiceView {
  const { runtime, say, report, getDraft, getRange, insertText, focusDraft, onActiveChange, disabled = false, sessionKey } = options
  const [phase, setPhase] = React.useState<VoicePhase>('idle')
  const [elapsedMs, setElapsedMs] = React.useState(0)
  const [slow, setSlow] = React.useState(false)
  const [recording, setRecording] = React.useState<VoiceRecordingHandle>()
  const [pending, setPending] = React.useState<PendingTranscript>()
  const [notice, setNotice] = React.useState<VoiceNotice>()
  const subscribe = React.useCallback((listener: () => void) => runtime.subscribe(listener), [runtime])
  const readAvailable = React.useCallback(() => runtime.getSnapshot().available, [runtime])
  const available = React.useSyncExternalStore(subscribe, readAvailable, readAvailable)

  const phaseRef = React.useRef(phase)
  phaseRef.current = phase
  const activeRef = React.useRef<ActiveCapture | undefined>(undefined)
  const generationRef = React.useRef(0)
  const sessionRef = React.useRef(sessionKey)
  const mountedRef = React.useRef(true)
  const micRef = React.useRef<HTMLButtonElement>(null)
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  const stopRef = React.useRef<HTMLButtonElement>(null)
  const insertRef = React.useRef<HTMLButtonElement>(null)
  const getDraftRef = React.useRef(getDraft)
  const getRangeRef = React.useRef(getRange)
  const insertTextRef = React.useRef(insertText)
  const focusDraftRef = React.useRef(focusDraft)
  const sayRef = React.useRef(say)
  const reportRef = React.useRef(report)
  const disabledRef = React.useRef(disabled)
  const activeChangeRef = React.useRef(onActiveChange)
  getDraftRef.current = getDraft
  getRangeRef.current = getRange
  insertTextRef.current = insertText
  focusDraftRef.current = focusDraft
  sayRef.current = say
  reportRef.current = report
  disabledRef.current = disabled
  activeChangeRef.current = onActiveChange

  const releaseActive = (current: ActiveCapture) => {
    clearTimers(current)
    current.abort.abort()
    void current.recording.dispose().catch(() => undefined)
  }

  const dropActive = () => {
    const current = activeRef.current
    activeRef.current = undefined
    if (current) releaseActive(current)
  }

  const reset = (focus: boolean) => {
    generationRef.current++
    const current = activeRef.current
    activeRef.current = undefined
    if (current) releaseActive(current)
    setRecording(undefined)
    setElapsedMs(0)
    setPending(undefined)
    setNotice(undefined)
    setPhase('idle')
    if (focus) {
      requestAnimationFrame(() => {
        if (mountedRef.current) micRef.current?.focus({ preventScroll: true })
      })
    }
  }

  const showNotice = (text: string, actions: VoiceAction[] = [], sticky = true) => {
    setNotice({ text, actions, sticky })
    setPhase('notice')
  }

  const retryStart = () => {
    setNotice(undefined)
    setPhase('idle')
    void start()
  }

  const showFailure = (failure: RecordingError) => {
    if (failure.kind === 'cancelled') {
      reset(false)
      return
    }
    showNotice(sayRef.current(FAILURE_KEYS[failure.kind]), [
      { label: sayRef.current('voice.retry'), run: retryStart },
    ])
  }

  const showEmpty = () => {
    dropActive()
    setPending(undefined)
    showNotice(sayRef.current('voice.empty'), [
      { label: sayRef.current('voice.retry'), run: retryStart },
    ])
  }

  const finishInserted = (count: number) => {
    const current = activeRef.current
    activeRef.current = undefined
    if (current) clearTimers(current)
    setRecording(undefined)
    setPending(undefined)
    setPhase('notice')
    setNotice({ text: sayRef.current('voice.inserted', { count }), sticky: false, actions: [] })
    requestAnimationFrame(() => {
      if (mountedRef.current) focusDraftRef.current()
    })
  }

  const showReview = (next: PendingTranscript) => {
    setPending(next)
    setPhase('review')
    const actions: VoiceAction[] = next.over > 0
      ? [
          {
            label: sayRef.current('voice.truncateInsert'),
            run: () => {
              const result = insertTextRef.current(next.text, { truncate: true })
              handleInsertResult(result, next.text)
            },
            disabled: next.remaining <= 0,
          },
          {
            label: sayRef.current('voice.copyFull'),
            run: () => {
              void copyText(next.text).then(ok => reportRef.current(ok ? 'copied' : 'copyFailed'))
            },
          },
          { label: sayRef.current('voice.discard'), run: () => { setPending(undefined); reset(true) } },
        ]
      : [
          {
            label: sayRef.current('voice.insert'),
            run: () => {
              const result = insertTextRef.current(next.text)
              handleInsertResult(result, next.text)
            },
          },
          {
            label: sayRef.current('voice.copyFull'),
            run: () => {
              void copyText(next.text).then(ok => reportRef.current(ok ? 'copied' : 'copyFailed'))
            },
          },
          { label: sayRef.current('voice.discard'), run: () => { setPending(undefined); reset(true) } },
        ]
    setNotice({
      text: next.over > 0
        ? sayRef.current('voice.overflow', { count: next.over })
        : sayRef.current('voice.review', { count: next.text.length }),
      actions,
      sticky: true,
    })
  }

  const handleInsertResult = (result: InsertResult | { kind: 'blocked' }, text: string) => {
    if (result.kind === 'inserted') {
      finishInserted(result.inserted.trim().length)
      return
    }
    if (result.kind === 'overflow') {
      showReview({ text, conflict: false, over: result.over, remaining: result.remaining })
      return
    }
    if (result.kind === 'blocked') {
      reportRef.current('recallBlocked')
      return
    }
    showEmpty()
  }

  async function transcribeCurrent(current: ActiveCapture): Promise<void> {
    if (!current.audioBase64) return
    setPhase('transcribing')
    try {
      const result = await runtime.transcribe({
        audioBase64: current.audioBase64,
        providerId: current.selection.providerId,
        language: current.selection.language,
      }, current.abort.signal)
      if (current.generation !== generationRef.current) return
      if (!result.ok) {
        showNotice(sayRef.current('voice.failed'), [{
          label: sayRef.current('voice.retry'),
          run: () => {
            setNotice(undefined)
            setPhase('transcribing')
            void transcribeCurrent(current)
          },
        }])
        return
      }
      const text = result.value.text.trim()
      if (!text) {
        showEmpty()
        return
      }
      if (getDraftRef.current() !== current.snapshot) {
        showReview({ text, conflict: true, over: 0, remaining: 0 })
        return
      }
      const inserted = insertTextRef.current(text, { range: current.range })
      handleInsertResult(inserted, text)
    } catch (error) {
      if (current.generation !== generationRef.current || current.abort.signal.aborted) return
      showNotice(sayRef.current('voice.failed'), [{
        label: sayRef.current('voice.retry'),
        run: () => {
          setNotice(undefined)
          setPhase('transcribing')
          void transcribeCurrent(current)
        },
      }])
    }
  }

  async function stop(): Promise<void> {
    const current = activeRef.current
    if (!current || phaseRef.current !== 'recording') return
    clearTimers(current)
    setPhase('transcribing')
    try {
      const bytes = await current.recording.stop(current.maxDurationSeconds)
      if (current.generation !== generationRef.current) return
      if (bytes.byteLength > current.maxAudioBytes) {
        dropActive()
        showNotice(sayRef.current('voice.tooLarge'), [{
          label: sayRef.current('voice.retry'),
          run: retryStart,
        }])
        return
      }
      current.audioBase64 = audioBase64(bytes)
      await transcribeCurrent(current)
    } catch (error) {
      if (current.generation !== generationRef.current) return
      if (error instanceof RecordingError && error.kind === 'cancelled') return
      dropActive()
      showFailure(error instanceof RecordingError ? error : new RecordingError('empty'))
    } finally {
      if (current.generation === generationRef.current) setRecording(undefined)
    }
  }

  async function start(): Promise<void> {
    if (!available || disabledRef.current) return
    const currentPhase = phaseRef.current
    if (currentPhase !== 'idle' && currentPhase !== 'notice') return
    dropActive()
    const run = ++generationRef.current
    setNotice(undefined)
    setPending(undefined)
    setPhase('requesting')
    let catalog
    try {
      catalog = await runtime.catalog()
    } catch {
      if (run !== generationRef.current) return
      showNotice(sayRef.current('voice.disconnected'), [{ label: sayRef.current('voice.retry'), run: retryStart }])
      return
    }
    if (run !== generationRef.current) return
    if (!catalog.ok) {
      showNotice(sayRef.current('voice.disconnected'), [{ label: sayRef.current('voice.retry'), run: retryStart }])
      return
    }
    const provider = catalog.value.providers.find(item => item.id === catalog.value.selection.providerId)
    if (!provider || !READY_PHASES.has(provider.preparation.phase)) {
      const canOpenSettings = runtime.getSnapshot().canOpenSettings
      showNotice(sayRef.current('voice.notReady'), canOpenSettings
        ? [{ label: sayRef.current('voice.prepare'), run: () => runtime.openSettings() }]
        : [])
      return
    }
    const capture = runtime.createRecording()
    const active: ActiveCapture = {
      recording: capture,
      abort: new AbortController(),
      generation: run,
      snapshot: getDraftRef.current(),
      range: getRangeRef.current(),
      maxDurationSeconds: catalog.value.maxDurationSeconds,
      maxAudioBytes: catalog.value.maxAudioBytes,
      selection: catalog.value.selection,
      startedAt: Date.now(),
    }
    activeRef.current = active
    setRecording(capture)
    try {
      await capture.start(failure => {
        if (run !== generationRef.current || activeRef.current !== active) return
        activeRef.current = undefined
        void active.recording.dispose().catch(() => undefined)
        setRecording(undefined)
        showFailure(failure)
      })
      if (run !== generationRef.current || activeRef.current !== active) return
      active.startedAt = Date.now()
      setElapsedMs(0)
      setPhase('recording')
      active.timer = window.setInterval(() => {
        if (activeRef.current === active) setElapsedMs(Date.now() - active.startedAt)
      }, 250)
      active.autoStop = window.setTimeout(() => { void stop() }, active.maxDurationSeconds * 1000)
    } catch (error) {
      if (run !== generationRef.current) return
      if (error instanceof RecordingError && error.kind === 'cancelled') {
        reset(false)
        return
      }
      activeRef.current = undefined
      void active.recording.dispose().catch(() => undefined)
      setRecording(undefined)
      showFailure(error instanceof RecordingError ? error : new RecordingError('unavailable'))
    }
  }

  const cancel = () => reset(true)
  const discard = () => { setPending(undefined); reset(true) }
  const closeNotice = () => reset(true)
  const retry = () => {
    const current = activeRef.current
    if (current?.audioBase64) {
      setNotice(undefined)
      setPhase('transcribing')
      void transcribeCurrent(current)
      return
    }
    retryStart()
  }

  React.useEffect(() => {
    activeChangeRef.current?.(phase !== 'idle')
  }, [phase])

  React.useEffect(() => {
    if (!available && phaseRef.current !== 'idle') reset(false)
  }, [available])

  React.useEffect(() => {
    if (phase !== 'notice' || !notice || notice.sticky) return undefined
    const timer = window.setTimeout(() => {
      setNotice(undefined)
      setPhase('idle')
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [phase, notice])

  React.useEffect(() => {
    if (sessionRef.current === sessionKey) return
    sessionRef.current = sessionKey
    reset(false)
  }, [sessionKey])

  React.useEffect(() => {
    if (phase !== 'transcribing') {
      setSlow(false)
      return undefined
    }
    const timer = window.setTimeout(() => setSlow(true), 10000)
    return () => window.clearTimeout(timer)
  }, [phase])

  React.useEffect(() => {
    if (phase === 'recording') {
      requestAnimationFrame(() => {
        if (mountedRef.current) stopRef.current?.focus({ preventScroll: true })
      })
    } else if (phase === 'transcribing' || phase === 'requesting') {
      requestAnimationFrame(() => {
        if (mountedRef.current) cancelRef.current?.focus({ preventScroll: true })
      })
    } else if (phase === 'review') {
      requestAnimationFrame(() => {
        if (mountedRef.current) insertRef.current?.focus({ preventScroll: true })
      })
    }
  }, [phase])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return
      if (phaseRef.current === 'idle') return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      reset(true)
    }
    const onVisibility = () => {
      if (document.hidden) reset(false)
    }
    const onBlur = () => {
      if (phaseRef.current === 'recording') reset(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  React.useEffect(() => () => {
    mountedRef.current = false
    generationRef.current++
    const current = activeRef.current
    activeRef.current = undefined
    if (current) releaseActive(current)
  }, [])

  return {
    phase,
    available,
    active: phase !== 'idle',
    canStart: available && !disabled && (phase === 'idle' || phase === 'notice'),
    blocksSubmit: phase === 'requesting' || phase === 'recording' || phase === 'transcribing' || phase === 'review',
    blocksRecall: phase === 'requesting' || phase === 'recording' || phase === 'transcribing' || phase === 'review',
    elapsed: elapsedText(elapsedMs),
    slow,
    recording,
    notice,
    say,
    start: () => { void start() },
    stop: () => { void stop() },
    cancel,
    retry,
    insert: () => {
      if (!pending) return
      handleInsertResult(insertTextRef.current(pending.text), pending.text)
    },
    truncate: () => {
      if (!pending) return
      handleInsertResult(insertTextRef.current(pending.text, { truncate: true }), pending.text)
    },
    copy: () => {
      if (!pending) return
      void copyText(pending.text).then(ok => reportRef.current(ok ? 'copied' : 'copyFailed'))
    },
    discard,
    closeNotice,
    micRef,
    cancelRef,
    stopRef,
    insertRef,
  }
}
