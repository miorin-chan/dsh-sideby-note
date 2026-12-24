import React from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { StartedToolCallViewProps, ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { NS } from '../constants'
import type { MessageKey } from '../i18n/zh'
import { DisclosureRow, Glyph, InspectButton, TextShimmer } from './primitives'

export const SUMMARY_TOOL_NAME = 'save_sideby_summary'

type SummaryRowState = 'running' | 'ok' | 'retry' | 'error' | 'stopped'

export type SummaryToolSlotProps = Partial<ToolCallViewProps & PropsLocale<typeof NS>>

type SummaryToolRowProps = SummaryToolSlotProps & {
  say: (key: MessageKey) => string
}

const noop = () => undefined

function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return newline === -1 ? text : text.slice(0, newline)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function parseNoteText(argsRaw: string | undefined): string | null {
  if (!argsRaw) return null
  try {
    const parsed = asRecord(JSON.parse(argsRaw))
    if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) return parsed.text.trim()
  } catch {
    // Partial or malformed JSON while streaming or on rejected calls.
  }
  return null
}

function flattenResult(block: StartedToolCallViewProps['block']): string | null {
  if (!('kind' in block)) return null
  const parts: string[] = []
  for (const item of block.content) {
    parts.push(item.type === 'text' ? item.text : JSON.stringify(item, null, 2))
  }
  if (parts.length === 0 && block.error !== undefined) {
    parts.push(`${block.error.name}: ${block.error.code}`)
  }
  return parts.join('\n') || null
}

interface SummaryToolModel {
  readonly state: SummaryRowState
  readonly noteText: string | null
  readonly summary: string | null
  readonly resultText: string | null
}

function deriveSummaryModel(
  block: StartedToolCallViewProps['block'],
  label: (key: MessageKey) => string,
): SummaryToolModel {
  if (!('kind' in block)) {
    const live = typeof block.args?.text === 'function' ? block.args.text('text')?.trim() : ''
    const noteText = live || parseNoteText(block.argsRaw)
    return {
      state: 'running',
      noteText,
      summary: noteText ? firstLine(noteText) : null,
      resultText: null,
    }
  }
  const meta = asRecord(block.meta)
  const metaText = meta && typeof meta.text === 'string' && meta.text.trim() ? meta.text.trim() : null
  const metaOutcome = meta && (meta.outcome === 'saved' || meta.outcome === 'retry-save') ? meta.outcome : null
  const noteText = metaText ?? parseNoteText(block.call?.argsRaw)
  const rawOutput = flattenResult(block)
  const state: SummaryRowState = block.error?.code === 'interrupted'
    ? 'stopped'
    : block.isError
      ? 'error'
      : metaOutcome === 'retry-save' || (metaOutcome === null && rawOutput?.startsWith('Not saved.') === true)
        ? 'retry'
        : 'ok'
  if (state === 'stopped') {
    return {
      state,
      noteText,
      summary: label('tool.summary.stopped'),
      resultText: rawOutput ?? label('tool.summary.stopped'),
    }
  }
  if (state === 'error') {
    return {
      state,
      noteText,
      summary: rawOutput ? firstLine(rawOutput) : label('tool.summary.failed'),
      resultText: rawOutput ?? label('tool.summary.failed'),
    }
  }
  if (state === 'retry') {
    const retry = label('tool.summary.retry')
    return {
      state,
      noteText,
      summary: noteText ? `${retry} · ${firstLine(noteText)}` : retry,
      resultText: label('composer.summaryRetrySave'),
    }
  }
  return {
    state,
    noteText,
    summary: noteText ? firstLine(noteText) : label('tool.summary.saved'),
    resultText: label('tool.summary.saved'),
  }
}

function stateAnnouncement(state: SummaryRowState, label: (key: MessageKey) => string): string | null {
  switch (state) {
    case 'running': return label('tool.summary.running')
    case 'retry': return label('tool.summary.retry')
    case 'error': return label('tool.summary.failed')
    case 'stopped': return label('tool.summary.stopped')
    default: return null
  }
}

function ShimmerText({ text }: { text: string }) {
  return TextShimmer ? <TextShimmer>{text}</TextShimmer> : <>{text}</>
}

function RowSurface({
  title,
  running,
  open,
  expandable,
  onToggle,
  collapsedContent,
  children,
}: {
  title: string
  running: boolean
  open: boolean
  expandable: boolean
  onToggle: () => void
  collapsedContent?: React.ReactNode
  children?: React.ReactNode
}) {
  const leadingIcon = <Glyph name="IconListPenOutlineRegular" size={14} />
  if (DisclosureRow) {
    return (
      <DisclosureRow
        icon={leadingIcon}
        title={title}
        running={running}
        open={open}
        expandable={expandable}
        expandOnRowClick
        keepContentWhenOpen
        onToggle={onToggle}
        collapsedContent={collapsedContent}
      >
        {children}
      </DisclosureRow>
    )
  }
  return (
    <div>
      {expandable ? (
        <button
          type="button"
          className="dsh-an-toolFallback"
          aria-expanded={open}
          onClick={onToggle}
        >
          {leadingIcon}
          <span>{title}</span>
          {collapsedContent}
        </button>
      ) : (
        <div className="dsh-an-toolFallback">
          {leadingIcon}
          <span>{title}</span>
          {collapsedContent}
        </div>
      )}
      {open ? children : null}
    </div>
  )
}

function StartedRowBody({
  block,
  inspect,
  expanded,
  toggle,
  label,
}: {
  block: StartedToolCallViewProps['block']
  inspect?: () => void
  expanded: boolean
  toggle: () => void
  label: (key: MessageKey) => string
}) {
  const model = deriveSummaryModel(block, label)
  const expandable = Boolean(model.noteText || model.resultText || inspect)
  const open = expanded && expandable
  const status = stateAnnouncement(model.state, label)
  const resultTone = model.state === 'error'
    ? 'error'
    : model.state === 'stopped' || model.state === 'retry'
      ? 'warn'
      : 'muted'

  return (
    <div className="dsh-an-toolRow" data-inspect-scope="" data-tool={SUMMARY_TOOL_NAME} data-state={model.state}>
      {status ? <span className="dsh-an-srOnly">{status}</span> : null}
      <RowSurface
        title={label('tool.summary.title')}
        running={model.state === 'running'}
        open={open}
        expandable={expandable}
        onToggle={toggle}
        collapsedContent={model.summary ? (
          <>
            <span className="dsh-an-toolSep" data-shimmer-decoration="" aria-hidden="true" />
            <span className="dsh-an-toolSummary" data-state={model.state}>
              <ShimmerText text={model.summary} />
            </span>
          </>
        ) : undefined}
      >
        <div className="dsh-an-toolBody">
          {model.noteText || model.resultText ? (
            <div className="dsh-an-toolCard">
              {model.noteText ? (
                <div className="dsh-an-toolSection">
                  <span className="dsh-an-toolLabel">{label('tool.summary.note')}</span>
                  <p className="dsh-an-toolValue">{model.noteText}</p>
                </div>
              ) : null}
              {model.resultText ? (
                <div className="dsh-an-toolSection">
                  <span className="dsh-an-toolLabel">{label('tool.summary.result')}</span>
                  <p className="dsh-an-toolValue" data-tone={resultTone}>{model.resultText}</p>
                </div>
              ) : null}
            </div>
          ) : null}
          {inspect ? (
            InspectButton ? (
              <InspectButton label={label('tool.summary.inspect')} onClick={inspect} />
            ) : (
              <button type="button" className="dsh-an-mini" onClick={inspect}>
                {label('tool.summary.inspect')}
              </button>
            )
          ) : null}
        </div>
      </RowSurface>
    </div>
  )
}

function HostDisclosureRow({
  useDisclosure,
  block,
  inspect,
  label,
}: {
  useDisclosure: NonNullable<ToolCallViewProps['useDisclosure']>
  block: StartedToolCallViewProps['block']
  inspect?: () => void
  label: (key: MessageKey) => string
}) {
  const { expanded, toggle } = useDisclosure()
  return <StartedRowBody block={block} inspect={inspect} expanded={expanded} toggle={toggle} label={label} />
}

function LocalDisclosureRow({
  block,
  inspect,
  label,
}: {
  block: StartedToolCallViewProps['block']
  inspect?: () => void
  label: (key: MessageKey) => string
}) {
  const [expanded, setExpanded] = React.useState(false)
  const toggle = React.useCallback(() => setExpanded(value => !value), [])
  return <StartedRowBody block={block} inspect={inspect} expanded={expanded} toggle={toggle} label={label} />
}

/** Localized `tool.call.toolview` row for `save_sideby_summary`. */
export function SummaryToolRow({ phase, block, inspect, useDisclosure, t, say }: SummaryToolRowProps) {
  const label = React.useCallback((key: MessageKey) => {
    const localized = typeof t === 'function' ? t(key) : undefined
    return typeof localized === 'string' && localized && localized !== key ? localized : say(key)
  }, [t, say])

  if (phase === 'preparing' || !block) {
    return (
      <div className="dsh-an-toolRow" data-tool={SUMMARY_TOOL_NAME} data-state="preparing">
        <span className="dsh-an-srOnly">{label('tool.summary.preparing')}</span>
        <RowSurface
          title={label('tool.summary.title')}
          running
          open={false}
          expandable={false}
          onToggle={noop}
        />
      </div>
    )
  }

  const started = block as StartedToolCallViewProps['block']
  return typeof useDisclosure === 'function'
    ? <HostDisclosureRow useDisclosure={useDisclosure} block={started} inspect={inspect} label={label} />
    : <LocalDisclosureRow block={started} inspect={inspect} label={label} />
}
