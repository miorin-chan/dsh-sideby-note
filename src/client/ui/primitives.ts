/**
 * Shared glyphs and the tooltip wrapper.
 *
 * Glyphs come from the product icon set; this plugin draws none of its own, so
 * stroke weight, optical size and currentColor stay consistent with the shell.
 * Tooltip and Toast are the seeded primitives — the bundle keeps them external.
 */
import React from 'react'
import * as PRIMITIVES_NS from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BindingLevel } from '../domain/binding'

const h = React.createElement

type IconComponent = React.ComponentType<IconProps>
type TooltipAnchor = React.ComponentProps<typeof PRIMITIVES_NS.Tooltip>['children']
const PRIMITIVE_TABLE: Readonly<Record<string, unknown>> = PRIMITIVES_NS

const isComponent = (value: unknown): boolean =>
  typeof value === 'function' || (typeof value === 'object' && value !== null && '$$typeof' in value)

export const PRIMITIVES = PRIMITIVES_NS
export const Tooltip = isComponent(PRIMITIVES.Tooltip) ? PRIMITIVES.Tooltip : null
export const Toast = isComponent(PRIMITIVES.Toast) ? PRIMITIVES.Toast : null
export const Switch = isComponent(PRIMITIVES.Switch) ? PRIMITIVES.Switch : null
export const SegmentedControl = isComponent(PRIMITIVES.SegmentedControl) ? PRIMITIVES.SegmentedControl : null
export const DisclosureRow = isComponent(PRIMITIVES.DisclosureRow) ? PRIMITIVES.DisclosureRow : null
export const InspectButton = isComponent(PRIMITIVES.InspectButton) ? PRIMITIVES.InspectButton : null
export const TextShimmer = isComponent(PRIMITIVES.TextShimmer) ? PRIMITIVES.TextShimmer : null
/** The menu of the workspace pickers, and the button that loads the panel again after a failure. */
export const { Button, Menu } = PRIMITIVES
export const icon = (name: string): IconComponent | null => {
  const candidate = PRIMITIVE_TABLE[name]
  return typeof candidate === 'function' ? (candidate as IconComponent) : null
}

/**
 * Glyphs come from the shared product icon set; this plugin draws none of
 * its own, so stroke weight, optical size and currentColor stay consistent
 * with the surrounding shell.
 */
export function Glyph(props: { name: string; size?: number; className?: string }) {
  const Component = icon(props.name)
  if (!Component) return null
  return h(Component, { size: props.size, className: props.className })
}

export const IconInsert = () => h(Glyph, { name: 'IconListPenOutlineRegular', size: 14 })
export const IconCopy = () => h(Glyph, { name: 'IconCopyOutlineRegular', size: 14 })
export const IconArchive = () => h(Glyph, { name: 'IconArchiveOutlineRegular', size: 14 })
export const IconUnarchive = () => h(Glyph, { name: 'IconUnarchiveOutlineRegular', size: 14 })
/**
 * Rewind is the product refresh arc mirrored to run counter-clockwise (↺):
 * the set has no undo glyph, and flipping keeps the shell's stroke and size.
 */
export const IconRewind = () => h(Glyph, { name: 'IconRefreshOutlineRegular', size: 14, className: 'dsh-an-glyphFlip' })
/** Curved-left undo arrow used exclusively to reset progressive copy state on a row. */
export const IconUndo = () => h('svg', {
  width: 14,
  height: 14,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}, h('path', { d: 'M5.75 2.5 2.5 5.75 5.75 9M2.5 5.75h7.25a3.75 3.75 0 0 1 0 7.5H6' }))

export const IconChevron = () => h(Glyph, { name: 'IconChevronRightOutlineRegular', size: 12 })
export const IconEmpty = () => h(Glyph, { name: 'IconChecklistOutlineRegular', size: 18 })
export const IconClose = () => h(Glyph, { name: 'IconCloseOutlineRegular', size: 14 })

/** Draw the glyph for a binding level: intact chain (session), folder (workspace), or slashed chain (none). */
export function BindingGlyph({ size, level }: { size: number; level: BindingLevel }) {
  if (level === 'workspace') {
    return h('span', {
      className: 'dsh-an-sessionGlyph',
      'aria-hidden': true,
      'data-binding-glyph': 'workspace',
    }, icon('IconFolderOpenOutlineRegular') ? h(Glyph, { name: 'IconFolderOpenOutlineRegular', size }) : '📁')
  }
  return h('span', {
    className: 'dsh-an-sessionGlyph',
    'aria-hidden': true,
    'data-binding-glyph': level,
    'data-chain': level === 'none' ? 'slashed' : 'intact',
  }, icon('IconLinkOutlineRegular') ? h(Glyph, { name: 'IconLinkOutlineRegular', size }) : '🔗')
}

/** Wrap one icon-only control in the shared tooltip; a bare button when absent. */
export function withTooltip(label: string, node: React.ReactElement, options: { disabled?: boolean } = {}) {
  if (!Tooltip) return node
  return h(Tooltip, { label, side: 'top', portal: true, gap: 6, disabled: options.disabled, children: node as TooltipAnchor })
}
