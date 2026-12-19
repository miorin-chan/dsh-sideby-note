/** DSH exposes the voice toolbar's primitives, but its full activity targets the chat draft. */
import React from 'react'
import type { VoiceRecordingHandle } from '@miorin/dsh-voice-dictation'
import type { VoiceView } from './useVoiceDictation'
import { PRIMITIVES, Tooltip, withTooltip } from './primitives'

const { Button, IconCloseOutlineRegular, IconMicrophoneOutlineRegular, IconStopFillRegular, StateDot } = PRIMITIVES
const { IconRefreshOutlineRegular, IconSparkleRegular, IconWarningTriangleOutlineRegular } = PRIMITIVES

type VoiceProps = {
  voice: VoiceView
  say: (key: string, vars?: Record<string, string | number>) => string
}

/** Keep the clock and live levels local so they never re-render the draft. */
function RecordingMeter({ recording, label }: { recording: VoiceRecordingHandle; label: string }) {
  const [seconds, setSeconds] = React.useState(0)
  const svgRef = React.useRef<SVGSVGElement>(null)
  React.useEffect(() => {
    const start = Date.now()
    const clock = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(clock)
  }, [])
  React.useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const bars = Array.from(svg.querySelectorAll('line')).reverse().map(element => ({ element, level: 0 }))
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame: number
    let previous = -Infinity
    const draw = (now: number) => {
      if (now - previous >= (reduced ? 250 : 50)) {
        previous = now
        let next = recording.amplitude()
        for (const bar of bars) {
          const prior = bar.level
          bar.level = next
          if (!reduced) next = prior
          const height = 1 + Math.min(1, bar.level * 5) * 17
          bar.element.setAttribute('y1', String(20 - height))
          bar.element.setAttribute('y2', String(20 + height))
        }
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [recording])
  return <>
    <span className="dsh-an-voiceTime">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
    <svg ref={svgRef} className="dsh-an-voiceWave" viewBox="0 0 320 40" preserveAspectRatio="none" role="img" aria-label={label}>
      {Array.from({ length: 40 }, (_, index) => <line key={index} x1={index * 8 + 4} x2={index * 8 + 4}
        y1="19" y2="21" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity={0.25 + index / 60} />)}
    </svg>
  </>
}

function VoiceFeedback({ voice, say }: VoiceProps) {
  const { state } = voice
  if (state.phase === 'review') {
    const { overflow } = state
    const cannotInsert = voice.disabled || (overflow !== undefined && overflow.remaining <= 0)
    return <>
      <span className="dsh-an-voiceNoticeText" role="status">
        {overflow ? say('voice.overflow', { count: overflow.over }) : say('voice.review')}
      </span>
      <Button type="button" size="sm" className="dsh-an-voiceAction" ref={cannotInsert ? undefined : voice.actionRef}
        disabled={cannotInsert} onClick={voice.insert}>
        {say(overflow ? 'voice.truncateInsert' : 'voice.insert')}
      </Button>
      <Button type="button" size="sm" className="dsh-an-voiceAction" ref={cannotInsert ? voice.actionRef : undefined}
        onClick={voice.copy}>{say('voice.copyFull')}</Button>
    </>
  }
  if (state.phase !== 'notice') return null
  const setup = state.message === 'voice.notReady'
  return <>
    <span className="dsh-an-voiceNoticeText" role="status">{say(state.message)}</span>
    {(!setup || voice.canOpenSettings) && <Button type="button" size="sm" className="dsh-an-voiceAction"
      ref={voice.actionRef} disabled={!setup && voice.disabled} onClick={setup ? voice.openSettings : voice.retry}>
      {say(setup ? 'voice.prepare' : 'voice.retry')}
    </Button>}
  </>
}

function RefinementTool({ voice, say }: VoiceProps) {
  const { refinement } = voice
  if (!refinement) return null
  const { kind, warning } = refinement
  const busy = kind === 'busy'
  const passive = kind === 'warning'
  const disabled = busy || passive || voice.disabled
  const label = say(`voice.refinement.${kind}`) + (warning && !passive ? ` · ${say('voice.refinement.warning')}` : '')
  let hint = label
  let accessibleLabel = label
  for (const { before, after } of refinement.items ?? []) {
    hint += `\n${before || '∅'} → ${after || '∅'}`
    accessibleLabel += ` · ${say('voice.refinement.before')} ${before || '∅'} · ${say('voice.refinement.after')} ${after || '∅'}`
  }
  // The host lacks undo/redo icons. Match the native composer’s dictation arrows and warning badge.
  const icon = kind === 'undo' || kind === 'redo' ? (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
      <path d="M7.5 3 3 7.5 7.5 12 M3 7.5h9a5 5 0 0 1 0 10H8" transform={kind === 'redo' ? 'translate(20 0) scale(-1 1)' : undefined}
        stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
      {warning && <circle cx="16" cy="3.25" r="3" fill="var(--dsw-alias-state-warn-primary)" />}
    </svg>
  ) : busy ? <StateDot state="ongoing" size={16} />
    : passive ? <IconWarningTriangleOutlineRegular size={18} />
    : kind === 'failed' ? <IconRefreshOutlineRegular size={18} /> : <IconSparkleRegular size={18} />
  const trigger = <Button type="button" size="sm" className="dsh-an-voiceRefinement" data-kind={kind}
    aria-label={accessibleLabel} title={Tooltip ? undefined : hint} aria-busy={busy} aria-disabled={disabled}
    disabled={voice.disabled && !passive} onMouseDown={event => event.preventDefault()}
    onClick={disabled ? undefined : voice.applyRefinement}>{icon}</Button>
  return Tooltip ? <Tooltip label={hint} side="top" align="end" portal gap={6} maxWidth={360} openOnClick={passive}>
    {trigger}
  </Tooltip> : trigger
}

export function VoiceTool({ voice, say }: VoiceProps) {
  const { state } = voice
  if (state.phase === 'idle') return <>
    {withTooltip(say('voice.action'),
      <Button type="button" size="sm" ref={voice.micRef} className="dsh-an-voiceMic"
        aria-label={say('voice.start')} disabled={voice.disabled}
        onMouseDown={event => event.preventDefault()} onClick={voice.start}>
        <IconMicrophoneOutlineRegular size={18} />
      </Button>,
    )}
    <RefinementTool voice={voice} say={say} />
  </>
  const feedback = state.phase === 'review' || state.phase === 'notice'
  const cancelLabel = say(state.phase === 'review' ? 'voice.discard'
    : state.phase !== 'notice' ? 'voice.cancel'
    : state.message === 'voice.failed' ? 'voice.discardAudio' : 'voice.close')
  return <div className={feedback ? 'dsh-an-voiceNotice' : 'dsh-an-voiceRow'} data-phase={state.phase}>
    {withTooltip(cancelLabel,
      <Button type="button" size="sm" className="dsh-an-voiceRound dsh-an-voiceCancel" ref={voice.cancelRef}
        aria-label={cancelLabel} onClick={voice.cancel}><IconCloseOutlineRegular size={14} /></Button>,
    )}
    {feedback ? <VoiceFeedback voice={voice} say={say} /> : state.phase === 'recording' ? <>
      {state.cloud && <span className="dsh-an-voiceCloud">{say('voice.actionCloud')}</span>}
      <RecordingMeter recording={state.recording} label={say('voice.recording')} />
      <Button type="button" size="sm" className="dsh-an-voiceRound dsh-an-voiceStop" ref={voice.actionRef}
        aria-label={say('voice.stop')} onClick={voice.stop}><IconStopFillRegular size={14} /></Button>
    </> : <span className="dsh-an-voiceState" role="status">
      <StateDot state="ongoing" />
      {say(state.phase === 'requesting' ? 'voice.requesting' : state.cloud ? 'voice.transcribingCloud' : 'voice.transcribing')}
    </span>}
  </div>
}
