/**
 * Minimal microphone capture for the Sideby Note voice input.
 *
 * This is Sideby Note's own thin capture layer: it asks the browser for a
 * microphone stream, records it, and returns 16 kHz mono PCM16 WAV bytes for
 * `remote.speech.transcribe`. It registers no provider and downloads no model.
 *
 * Browser APIs are only touched inside methods so Node can import this module
 * for the pure `encodeWave` helper.
 */

const SAMPLE_RATE = 16000
const WAVE_HEADER_BYTES = 44

export type RecordingFailure =
  | 'unavailable'
  | 'permission'
  | 'deviceMissing'
  | 'empty'
  | 'cancelled'
  | 'interrupted'

const FAILURE_MESSAGES: Record<RecordingFailure, string> = {
  unavailable: 'Audio recording is unavailable',
  permission: 'Microphone permission was denied',
  deviceMissing: 'No microphone is available',
  empty: 'The recording is empty',
  cancelled: 'The recording was cancelled',
  interrupted: 'The recording was interrupted',
}

export class RecordingError extends Error {
  readonly kind: RecordingFailure

  constructor(kind: RecordingFailure) {
    super(FAILURE_MESSAGES[kind])
    this.name = 'RecordingError'
    this.kind = kind
  }
}

/** Encode Float32 samples as a 16 kHz mono PCM16 WAV file. */
export function encodeWave(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(WAVE_HEADER_BYTES + samples.length * 2)
  const view = new DataView(bytes.buffer)
  writeAscii(bytes, 0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  writeAscii(bytes, 8, 'WAVE')
  writeAscii(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(bytes, 36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]))
    const sample = Math.round(clamped * (clamped < 0 ? 0x8000 : 0x7fff))
    view.setInt16(WAVE_HEADER_BYTES + index * 2, sample, true)
  }
  return bytes
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    bytes[offset + index] = text.charCodeAt(index)
  }
}

interface BrowserScope {
  AudioContext?: typeof AudioContext
  webkitAudioContext?: typeof AudioContext
  MediaRecorder?: typeof MediaRecorder
  navigator?: Navigator
}

function browserScope(): BrowserScope {
  return globalThis as unknown as BrowserScope
}

function mediaDevices(): MediaDevices | undefined {
  return browserScope().navigator?.mediaDevices
}

function audioContextClass(): typeof AudioContext | undefined {
  const scope = browserScope()
  return scope.AudioContext ?? scope.webkitAudioContext
}

function recorderClass(): typeof MediaRecorder | undefined {
  return browserScope().MediaRecorder
}

function failureName(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('name' in error)) return undefined
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

function classifyStartFailure(error: unknown): RecordingFailure {
  switch (failureName(error)) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permission'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'NotReadableError':
      return 'deviceMissing'
    default:
      return 'unavailable'
  }
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // The track was already stopped.
    }
  }
}

function decodeAudio(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (buffer: AudioBuffer) => {
      if (settled) return
      settled = true
      resolve(buffer)
    }
    const failed = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }
    const pending = context.decodeAudioData(data, done, failed)
    if (pending && typeof pending.then === 'function') pending.then(done, failed)
  })
}

function limitSeconds(decoded: AudioBuffer, maxDurationSeconds: number): number {
  if (!Number.isFinite(maxDurationSeconds) || maxDurationSeconds <= 0) return decoded.duration
  return Math.min(decoded.duration, maxDurationSeconds)
}

async function renderWave(decoded: AudioBuffer, maxDurationSeconds: number): Promise<Uint8Array> {
  const seconds = limitSeconds(decoded, maxDurationSeconds)
  const frames = Math.max(1, Math.ceil(seconds * SAMPLE_RATE))
  const offline = new OfflineAudioContext(1, frames, SAMPLE_RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start(0)
  const rendered = await offline.startRendering()
  return encodeWave(rendered.getChannelData(0))
}

export class Recording {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private silence: GainNode | null = null
  private samples: Float32Array<ArrayBuffer> | null = null
  private onFailure: ((error: RecordingError) => void) | undefined
  private disposed = false
  private releasing: Promise<void> | null = null
  private starting: Promise<void> | null = null
  private finishing = false

  start(onFailure?: (error: RecordingError) => void): Promise<void> {
    if (this.disposed) return Promise.reject(new RecordingError('cancelled'))
    if (this.starting) return this.starting
    const task = this.begin(onFailure)
    this.starting = task
    task.then(
      () => {
        if (this.starting === task) this.starting = null
      },
      () => {
        if (this.starting === task) this.starting = null
      },
    )
    return task
  }

  async stop(maxDurationSeconds: number): Promise<Uint8Array> {
    if (this.disposed) throw new RecordingError('cancelled')
    const recorder = this.recorder
    if (!recorder) throw new RecordingError('empty')
    const chunks = this.chunks

    if (recorder.state !== 'inactive') {
      const stopped = new Promise<void>(resolve => {
        recorder.addEventListener('stop', () => resolve(), { once: true })
      })
      try {
        recorder.stop()
      } catch {
        // The recorder had already stopped; use the chunks collected so far.
      }
      await stopped
    }

    // A dispose() while stopping cancels this stop request.
    if (this.disposed) throw new RecordingError('cancelled')
    this.finishing = true

    // Release the microphone as soon as recording has finished.
    stopStream(this.stream)
    this.stream = null

    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
    if (blob.size === 0) {
      await this.dispose()
      throw new RecordingError('empty')
    }

    const context = this.context
    if (!context) {
      await this.dispose()
      throw new RecordingError('unavailable')
    }

    try {
      const decoded = await decodeAudio(context, await blob.arrayBuffer())
      if (decoded.length === 0) {
        await this.dispose()
        throw new RecordingError('empty')
      }
      const wave = await renderWave(decoded, maxDurationSeconds)
      await this.dispose()
      return wave
    } catch (error) {
      await this.dispose()
      if (error instanceof RecordingError) throw error
      throw new RecordingError('unavailable')
    }
  }

  amplitude(): number {
    const analyser = this.analyser
    const samples = this.samples
    if (!analyser || !samples) return 0
    analyser.getFloatTimeDomainData(samples)
    let total = 0
    for (const sample of samples) total += sample * sample
    return Math.sqrt(total / samples.length)
  }

  dispose(): Promise<void> {
    this.disposed = true
    this.onFailure = undefined
    if (!this.releasing) this.releasing = this.release()
    return this.releasing
  }

  private async begin(onFailure?: (error: RecordingError) => void): Promise<void> {
    if (this.disposed) throw new RecordingError('cancelled')
    if (this.recorder) return

    const devices = mediaDevices()
    const Recorder = recorderClass()
    const Context = audioContextClass()
    if (!devices || typeof devices.getUserMedia !== 'function' || !Recorder || !Context) {
      throw new RecordingError('unavailable')
    }

    this.onFailure = onFailure
    let stream: MediaStream
    try {
      stream = await devices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      })
    } catch (error) {
      this.onFailure = undefined
      if (this.disposed) throw new RecordingError('cancelled')
      throw new RecordingError(classifyStartFailure(error))
    }

    // The user may have cancelled while the permission prompt was open.
    if (this.disposed) {
      stopStream(stream)
      throw new RecordingError('cancelled')
    }
    this.stream = stream

    let context: AudioContext
    try {
      context = new Context()
    } catch {
      stopStream(stream)
      this.stream = null
      this.onFailure = undefined
      throw new RecordingError('unavailable')
    }
    this.context = context

    try {
      void context.resume().catch(() => undefined)
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      this.analyser = analyser
      this.samples = new Float32Array(analyser.fftSize)
      const source = context.createMediaStreamSource(stream)
      source.connect(analyser)
      // Keep the analyser pulled by the graph without routing the mic to speakers.
      const silence = context.createGain()
      silence.gain.value = 0
      analyser.connect(silence)
      silence.connect(context.destination)
      this.silence = silence
    } catch {
      await this.dispose()
      throw new RecordingError('unavailable')
    }

    const recorder = new Recorder(stream)
    const chunks: Blob[] = []
    this.chunks = chunks
    this.recorder = recorder
    recorder.addEventListener('dataavailable', event => {
      if (event.data && event.data.size > 0) chunks.push(event.data)
    })
    recorder.addEventListener('error', () => this.interrupt())
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => this.interrupt())
    }

    try {
      recorder.start()
    } catch {
      await this.dispose()
      throw new RecordingError('unavailable')
    }
  }

  private interrupt(): void {
    if (this.disposed || this.finishing) return
    const callback = this.onFailure
    this.onFailure = undefined
    void this.dispose().then(() => {
      callback?.(new RecordingError('interrupted'))
    })
  }

  private async release(): Promise<void> {
    const recorder = this.recorder
    this.recorder = null
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // The recorder was already stopping.
      }
    }
    this.chunks = []

    const stream = this.stream
    this.stream = null
    stopStream(stream)

    const analyser = this.analyser
    this.analyser = null
    this.samples = null
    const silence = this.silence
    this.silence = null
    try {
      analyser?.disconnect()
    } catch {
      // Already disconnected.
    }
    try {
      silence?.disconnect()
    } catch {
      // Already disconnected.
    }

    const context = this.context
    this.context = null
    if (context) {
      try {
        await context.close()
      } catch {
        // Already closed.
      }
    }
  }
}
