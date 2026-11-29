/** Shapes exposed by the host `remote.speech` Cordis service (DSH 0.2.2-rc.5). */

export interface SpeechProviderView {
  id: string
  name: string
  location: 'host-local' | 'cloud'
  languages: readonly string[]
  preparation: { phase: string }
}

export interface SpeechSelection {
  providerId: string
  language: string
}

export interface SpeechCatalog {
  providers: readonly SpeechProviderView[]
  selection: SpeechSelection
  maxAudioBytes: number
  maxDurationSeconds: number
}

export interface SpeechTranscript {
  text: string
  audioSeconds: number
  inferenceSeconds: number
}

export interface SpeechRequest {
  audioBase64: string
  providerId?: string
  language?: string
}

export type RemoteResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code?: string; message: string } }

export interface SpeechRemote {
  catalog(): Promise<RemoteResult<SpeechCatalog>>
  transcribe(request: SpeechRequest, signal?: AbortSignal): Promise<RemoteResult<SpeechTranscript>>
}
