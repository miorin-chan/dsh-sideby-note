/** The note composer's voice entry, capture row and one-line status. */
import React from 'react'
import type { VoiceRecordingHandle } from '@miorin/dsh-voice-dictation'
import type { VoiceNotice, VoicePhase, VoiceView } from './useVoiceDictation'
import { Glyph, PRIMITIVES, icon, withTooltip } from './primitives'

const h = React.createElement

/** The shared StateDot is the native in-progress marker; keep a text fallback for old hosts. */
const StateDot = typeof PRIMITIVES.StateDot === 'function' ? PRIMITIVES.StateDot : null

function MicGlyph() {
  return icon('IconMicrophoneOutlineRegular')
    ? h(Glyph, { name: 'IconMicrophoneOutlineRegular', size: 16 })
    : h('span', { 'aria-hidden': true }, '🎤')
}

function StopGlyph() {
  return icon('IconStopFillRegular')
    ? h(Glyph, { name: 'IconStopFillRegular', size: 14 })
    : h('span', { 'aria-hidden': true }, '■')
}

function CloseGlyph() {
  return icon('IconCloseOutlineRegular')
    ? h(Glyph, { name: 'IconCloseOutlineRegular', size: 14 })
    : h('span', { 'aria-hidden': true }, '×')
}

/** A native-state dot, or the local pulse when an older host lacks StateDot. */
function OngoingDot() {
  return StateDot ? h(StateDot, { state: 'ongoing' }) : h('span', { className: 'dsh-an-voiceDot', 'aria-hidden': true })
}

function VoiceWaveform({ recording }: { recording?: VoiceRecordingHandle }) {
  const svgRef = React.useRef<SVGSVGElement>(null)
  React.useEffect(() => {
    const svg = svgRef.current
    if (!svg) return undefined
    const lines = Array.from(svg.querySelectorAll('line'))
      .map(element => ({ element, level: 0 }))
    const reduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let previous = -Infinity
    const draw = (now: number) => {
      // Reduced motion keeps the measured level but removes the moving animation.
      if (!reduced && now - previous >= 50) {
        previous = now
        let next = recording?.amplitude() ?? 0
        for (const bar of lines) {
          const previousLevel = bar.level
          bar.level = next
          next = previousLevel
          const height = 1 + Math.min(1, bar.level * 5) * 17
          bar.element.setAttribute('y1', String(20 - height))
          bar.element.setAttribute('y2', String(20 + height))
        }
      }
      if (!reduced) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame) }
  }, [recording])
  return h('span', { className: 'dsh-an-voiceWave' },
    h('svg', {
      ref: svgRef,
      viewBox: '0 0 160 40',
      width: '100%',
      height: 20,
      preserveAspectRatio: 'none',
      'aria-hidden': true,
    },
    Array.from({ length: 16 }, (_, index) => h('line', {
      key: index,
      x1: index * 10 + 4,
      x2: index * 10 + 4,
      y1: 18,
      y2: 22,
      stroke: 'currentColor',
      strokeWidth: 3,
      strokeLinecap: 'round',
      opacity: 0.25 + index / 20,
    })),
    ),
  )
}

function VoiceMic({ voice, say }: { voice: VoiceView; say: VoiceView['say'] }) {
  const label = say('voice.action')
  return withTooltip(label, h('button', {
    type: 'button',
    ref: voice.micRef,
    className: 'dsh-an-attachBtn dsh-an-voiceMic',
    'aria-label': say('voice.start'),
    disabled: !voice.canStart,
    onMouseDown: (event: React.MouseEvent) => { event.preventDefault() },
    onClick: voice.start,
  }, h(MicGlyph)),
  )
}

function VoiceCaptureRow({ voice, say }: { voice: VoiceView; say: VoiceView['say'] }) {
  const cancel = h('button', {
    type: 'button',
    ref: voice.cancelRef,
    className: 'dsh-an-voiceRound dsh-an-voiceCancel',
    'aria-label': say('voice.cancel'),
    onClick: voice.cancel,
  }, h(CloseGlyph))
  if (voice.phase === 'recording') {
    return h('div', { className: 'dsh-an-voiceRow', 'data-phase': 'recording' },
      cancel,
      h('span', { className: 'dsh-an-voiceDot', 'aria-hidden': true }),
      h('span', { className: 'dsh-an-voiceTime', 'aria-label': say('voice.recording') }, voice.elapsed),
      h(VoiceWaveform, { recording: voice.recording }),
      h('span', { className: 'dsh-an-voiceSpacer' }),
      h('button', {
        type: 'button',
        ref: voice.stopRef,
        className: 'dsh-an-voiceRound dsh-an-voiceStop',
        'aria-label': say('voice.stop'),
        onClick: voice.stop,
      }, h(StopGlyph)),
    )
  }
  return h('div', { className: 'dsh-an-voiceRow', 'data-phase': voice.phase },
    cancel,
    h(OngoingDot),
    h('span', {
      className: 'dsh-an-voiceState',
      role: 'status',
      'aria-live': 'polite',
    }, say(voice.phase === 'transcribing'
      ? (voice.slow ? 'voice.stillTranscribing' : 'voice.transcribing')
      : 'voice.requesting')),
  )
}

function VoiceNoticeLine({ notice, insertRef }: { notice: VoiceNotice; insertRef: VoiceView['insertRef'] }) {
  return h('div', { className: 'dsh-an-voiceNotice', role: 'status', 'aria-live': 'polite' },
    h('span', { className: 'dsh-an-voiceNoticeText', title: notice.text }, notice.text),
    notice.actions.length > 0 && h('span', { className: 'dsh-an-voiceActions' },
      notice.actions.map((action, index) => h('button', {
        key: action.label,
        type: 'button',
        ref: index === 0 ? insertRef : undefined,
        className: 'dsh-an-voiceAction',
        disabled: action.disabled,
        onClick: action.run,
      }, action.label)),
    ),
  )
}

/** Render the capture row in place of the tool row, or the idle mic inside it. */
export function VoiceStatus({ voice, say }: { voice: VoiceView; say: VoiceView['say'] }) {
  return voice.notice ? h(VoiceNoticeLine, { notice: voice.notice, insertRef: voice.insertRef }) : null
}

export function VoiceTool({ voice, say }: { voice: VoiceView; say: VoiceView['say'] }) {
  return voice.phase === 'requesting' || voice.phase === 'recording' || voice.phase === 'transcribing'
    ? h(VoiceCaptureRow, { voice, say })
    : h(VoiceMic, { voice, say })
}

/** The capture row occupies the tool row; keep this export so ComposerForm can branch once. */
export function VoiceCapture({ voice, say }: { voice: VoiceView; say: VoiceView['say'] }) {
  return h(VoiceCaptureRow, { voice, say })
}

export type { VoiceNotice, VoicePhase }
