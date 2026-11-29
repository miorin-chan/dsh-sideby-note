/** Runtime facade that binds voice input to the host `remote.speech` service. */

import type {
  RemoteResult,
  SpeechCatalog,
  SpeechRemote,
  SpeechRequest,
  SpeechTranscript,
} from './types.ts'
import { Recording } from './capture.ts'

function unavailable<T>(): RemoteResult<T> {
  return { ok: false, error: { code: 'unavailable', message: 'Voice input is unavailable' } }
}

export class VoiceRuntime {
  /** Assigned by the integration layer to open the host speech settings. */
  openSettings?: () => void

  private speech: SpeechRemote | null = null
  private listeners = new Set<() => void>()

  attach(speech: SpeechRemote): void {
    this.speech = speech
    this.notify()
  }

  detach(speech: SpeechRemote): void {
    if (this.speech !== speech) return
    this.speech = null
    this.notify()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Whether a speech service is attached; consumed by `useSyncExternalStore`. */
  getSnapshot(): boolean {
    return this.speech !== null
  }

  catalog(): Promise<RemoteResult<SpeechCatalog>> {
    const speech = this.speech
    if (!speech) return Promise.resolve(unavailable())
    return speech.catalog()
  }

  transcribe(
    request: SpeechRequest,
    signal?: AbortSignal,
  ): Promise<RemoteResult<SpeechTranscript>> {
    const speech = this.speech
    if (!speech) return Promise.resolve(unavailable())
    return speech.transcribe(request, signal)
  }

  createRecording(): Recording {
    return new Recording()
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export function createVoiceRuntime(): VoiceRuntime {
  return new VoiceRuntime()
}
