/** Keep dictation scoped to the note draft, including retries and late results. */
import React from 'react'
import {
  createVoiceDictation,
  encodeAudioBase64,
  insertTranscript,
  RecordingError,
  type DictationEditor,
  type DraftRange,
  type InsertResult,
  type RecordingFailure,
  type SpeechSelection,
  type VoiceRecordingHandle,
  type VoiceRuntime,
} from '@miorin/dsh-voice-dictation'
import { MAX_TEXT } from '../constants'
import { copyText } from '../domain/clipboard'
import type { MessageKey } from '../i18n/zh'
import { PRIMITIVES } from './primitives'

type VoiceMessage = Extract<MessageKey, `voice.${string}`>
type VoiceState =
  | { phase: 'idle' }
  | { phase: 'requesting' }
  | { phase: 'recording'; recording: VoiceRecordingHandle; cloud: boolean }
  | { phase: 'transcribing'; cloud: boolean }
  | { phase: 'review'; text: string; overflow?: Extract<InsertResult, { kind: 'overflow' }> }
  | { phase: 'notice'; message: VoiceMessage }

interface VoiceDictationOptions extends Pick<DictationEditor, 'getDraft' | 'insertText'> {
  runtime: VoiceRuntime
  workspaceId: string | null
  sessionId: string
  report: (kind: string, vars?: Record<string, string>) => void
  getRange: () => DraftRange
  onActiveChange?: (active: boolean) => void
  disabled: boolean
  closing?: boolean
}

interface ActiveCapture {
  recording: VoiceRecordingHandle
  abort: AbortController
  snapshot: string
  range: DraftRange
  maxDurationSeconds: number
  maxAudioBytes: number
  selection: SpeechSelection
  cloud: boolean
  audioBase64?: string
  autoStop?: number
}

const READY_PHASES = new Set(['ready', 'standby', 'waking'])
const FAILURE_KEYS: Record<Exclude<RecordingFailure, 'cancelled'>, VoiceMessage> = {
  unavailable: 'voice.unsupported',
  permission: 'voice.permission',
  deviceMissing: 'voice.noDevice',
  empty: 'voice.empty',
  interrupted: 'voice.interrupted',
}

/** Editing or selecting text can make room for a transcript that previously did not fit. */
function review(text: string, draft: string, range: DraftRange): VoiceState {
  const result = insertTranscript(draft, text, range, MAX_TEXT)
  return { phase: 'review', text, overflow: result.kind === 'overflow' ? result : undefined }
}

export type VoiceView = ReturnType<typeof useVoiceDictation>

export function useVoiceDictation(options: VoiceDictationOptions) {
  const { runtime, disabled, closing, onActiveChange } = options
  const latest = React.useRef(options)
  latest.current = options
  const [dictation] = React.useState(() => createVoiceDictation({
    getDraft: () => latest.current.getDraft(),
    insertText: (text, insertion) => latest.current.insertText(text, insertion),
    maxLength: MAX_TEXT,
    onOverflow: over => latest.current.report('refinementOverflow', { count: String(over) }),
  }))
  const refinement = React.useSyncExternalStore(dictation.subscribe, dictation.getSnapshot)
  React.useLayoutEffect(() => dictation.sync())
  const { available, canOpenSettings } = React.useSyncExternalStore(runtime.subscribe, runtime.getSnapshot)
  const [state, setState] = React.useState<VoiceState>({ phase: 'idle' })
  const active = state.phase !== 'idle'
  const running = state.phase === 'requesting' || state.phase === 'recording' || state.phase === 'transcribing'
  const ownsDraft = running || state.phase === 'review'
  const activeRef = React.useRef<ActiveCapture | undefined>(undefined)
  const generation = React.useRef(0)
  const micRef = React.useRef<HTMLButtonElement>(null)
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  const actionRef = React.useRef<HTMLButtonElement>(null)

  const release = React.useCallback(() => {
    generation.current++
    dictation.clear()
    const current = activeRef.current
    activeRef.current = undefined
    if (!current) return
    window.clearTimeout(current.autoStop)
    current.abort.abort()
    void current.recording.dispose().catch(() => undefined)
  }, [dictation])

  const reset = React.useCallback(() => {
    release()
    setState({ phase: 'idle' })
  }, [release])

  const cancel = React.useCallback(() => {
    reset()
    requestAnimationFrame(() => micRef.current?.focus({ preventScroll: true }))
  }, [reset])

  const notice = (message: VoiceMessage) => setState({ phase: 'notice', message })
  const captureFailed = (failure: unknown) => {
    release()
    const kind = failure instanceof RecordingError ? failure.kind : 'unavailable'
    if (kind === 'cancelled') setState({ phase: 'idle' })
    else notice(FAILURE_KEYS[kind])
  }

  const insert = (text: string, range?: DraftRange, truncate = false) => {
    const result = dictation.insert(text, { range, truncate })
    switch (result.kind) {
      case 'inserted':
        // The draft writer restores selection and focus. The toolbar is free immediately.
        setState({ phase: 'idle' })
        break
      case 'overflow':
        setState({ phase: 'review', text, overflow: result })
        break
      case 'blocked':
        setState({ phase: 'review', text })
        break
      case 'empty':
        notice('voice.empty')
    }
  }

  async function transcribe(current: ActiveCapture) {
    if (!current.audioBase64) return
    let result: Awaited<ReturnType<VoiceRuntime['transcribe']>>
    try {
      result = await dictation.transcribe(runtime, {
        audioBase64: current.audioBase64,
        providerId: current.selection.providerId,
        language: current.selection.language,
      }, current.abort.signal)
    } catch {
      if (current === activeRef.current) notice('voice.failed')
      return
    }
    if (current !== activeRef.current) return
    if (!result.ok) {
      notice('voice.failed')
      return
    }
    // stop() has released the microphone. Only a failed recognition needs the audio for retry.
    activeRef.current = undefined
    const text = result.value.text.trim()
    const draft = latest.current.getDraft()
    if (!text) notice('voice.empty')
    else if (draft !== current.snapshot) setState(review(text, draft, latest.current.getRange()))
    else insert(text, current.range)
  }

  async function stop() {
    const current = activeRef.current
    if (!current || current.autoStop === undefined) return
    window.clearTimeout(current.autoStop)
    current.autoStop = undefined
    setState({ phase: 'transcribing', cloud: current.cloud })
    try {
      const bytes = await current.recording.stop(current.maxDurationSeconds)
      if (current !== activeRef.current) return
      if (bytes.byteLength > current.maxAudioBytes) {
        activeRef.current = undefined
        notice('voice.tooLarge')
        return
      }
      current.audioBase64 = encodeAudioBase64(bytes)
    } catch (error) {
      if (current === activeRef.current) captureFailed(error)
      return
    }
    await transcribe(current)
  }

  async function start() {
    if (!available || latest.current.disabled || activeRef.current) return
    dictation.clear()
    const run = ++generation.current
    const snapshot = latest.current.getDraft()
    const range = latest.current.getRange()
    setState({ phase: 'requesting' })
    let catalog: Awaited<ReturnType<VoiceRuntime['catalog']>>
    try {
      catalog = await runtime.catalog()
    } catch {
      if (run === generation.current) notice('voice.disconnected')
      return
    }
    if (run !== generation.current) return
    if (!catalog.ok) {
      notice('voice.disconnected')
      return
    }
    const { providers, selection, maxDurationSeconds, maxAudioBytes } = catalog.value
    const provider = providers.find(item => item.id === selection.providerId)
    if (!provider || !READY_PHASES.has(provider.preparation.phase)) {
      notice('voice.notReady')
      return
    }
    const recording = runtime.createRecording()
    const current: ActiveCapture = {
      recording, abort: new AbortController(), snapshot, range, selection,
      maxDurationSeconds, maxAudioBytes, cloud: provider.location === 'cloud',
    }
    activeRef.current = current
    try {
      await recording.start(failure => {
        if (activeRef.current === current) captureFailed(failure)
      })
      if (current !== activeRef.current) return
      current.autoStop = window.setTimeout(stop, maxDurationSeconds * 1000)
      setState({ phase: 'recording', recording, cloud: current.cloud })
    } catch (error) {
      if (current === activeRef.current) captureFailed(error)
    }
  }

  React.useLayoutEffect(() => {
    setState(previous => previous.phase === 'idle' ? previous : { phase: 'idle' })
    return release
  }, [closing, available, release, options.workspaceId, options.sessionId])

  React.useLayoutEffect(() => {
    onActiveChange?.(active)
  }, [active, onActiveChange])

  React.useEffect(() => {
    if (!active) return
    const target = actionRef.current
    const button = target && !target.disabled ? target : cancelRef.current
    button?.focus({ preventScroll: true })
  }, [active, state.phase])

  React.useEffect(() => {
    if (!active) return
    const composition = PRIMITIVES.observeComposition?.(document)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return
      if (composition?.guards(event) ?? (event.isComposing || event.keyCode === 229)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
    }
    // Hiding the page cancels work in progress, but keeps completed results until dismissed.
    const onVisibility = () => { if (document.hidden && running) reset() }
    const onBlur = () => { if (activeRef.current?.autoStop !== undefined) reset() }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    return () => {
      composition?.dispose()
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
    }
  }, [active, running, cancel, reset])

  return {
    state, active, available, canOpenSettings, disabled,
    refinement, clear: dictation.clear,
    applyRefinement: () => { void dictation.apply() },
    blocksSubmit: ownsDraft,
    blocksRecall: ownsDraft,
    micRef, cancelRef, actionRef,
    start, stop, cancel,
    updateReview: state.phase === 'review' ? (node: HTMLTextAreaElement) => {
      setState(review(state.text, node.value, { start: node.selectionStart, end: node.selectionEnd }))
    } : undefined,
    openSettings: () => runtime.openSettings(),
    retry: () => {
      const current = activeRef.current
      if (!current) return start()
      setState({ phase: 'transcribing', cloud: current.cloud })
      return transcribe(current)
    },
    insert: () => {
      if (state.phase === 'review') insert(state.text, undefined, Boolean(state.overflow))
    },
    copy: () => {
      if (state.phase === 'review') {
        void copyText(state.text).then(ok => latest.current.report(ok ? 'copied' : 'copyFailed'))
      }
    },
  }
}
