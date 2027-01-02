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
/** Jump to another active conversation without writing the draft. */
export const IconJump = () => icon('IconRightUpOutlineRegular')
  ? h(Glyph, { name: 'IconRightUpOutlineRegular', size: 14 })
  // @deepseek-ai/dsh-client-ui-primitives 0.4.1-alpha.2, right-up-outline (MIT).
  : h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
      h('path', {
        d: 'M11.7256 2.77441C12.5538 2.77469 13.2256 3.44616 13.2256 4.27441V10.1416H12.2256V4.27441C12.2256 3.99844 12.0015 3.77469 11.7256 3.77441H5.7207V2.77441H11.7256Z',
        fill: 'currentColor',
      }),
      h('path', {
        vectorEffect: 'non-scaling-stroke',
        d: 'M2.77441 13.2255L12.3756 3.62427',
        stroke: 'currentColor',
        strokeWidth: 1.3,
      }))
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

// @deepseek-ai/dsh-client-ui-primitives 0.4.1-alpha.2, link-outline (MIT).
const LINK_OUTLINE_PATHS = [
  'M6.59961 9.40051C6.82779 9.6334 7.10015 9.81842 7.40074 9.94472C7.70132 10.071 8.02409 10.1361 8.35013 10.1361C8.67618 10.1361 8.99894 10.071 9.29953 9.94472C9.60011 9.81842 9.87247 9.6334 10.1007 9.40051L12.9015 6.59967C13.3658 6.13541 13.6266 5.50572 13.6266 4.84915C13.6266 4.19258 13.3658 3.56289 12.9015 3.09863C12.4372 2.63436 11.8075 2.37354 11.151 2.37354C10.4944 2.37354 9.86472 2.63436 9.40045 3.09863L9.05034 3.44873',
  'M9.40051 6.59959C9.17233 6.3667 8.89997 6.18169 8.59939 6.05538C8.2988 5.92907 7.97603 5.86401 7.64999 5.86401C7.32395 5.86401 7.00118 5.92907 6.70059 6.05538C6.40001 6.18169 6.12765 6.3667 5.89946 6.59959L3.09863 9.40043C2.63436 9.8647 2.37354 10.4944 2.37354 11.151C2.37354 11.8075 2.63436 12.4372 3.09863 12.9015C3.56289 13.3657 4.19258 13.6266 4.84915 13.6266C5.50572 13.6266 6.13541 13.3657 6.59967 12.9015L6.94978 12.5514',
] as const
const WORKSPACE_BADGE_FOLDER = 'M8.6 10.3C8.6 9.86 8.96 9.5 9.4 9.5H11.05L11.85 10.35H14.3C14.74 10.35 15.1 10.71 15.1 11.15V14C15.1 14.44 14.74 14.8 14.3 14.8H9.4C8.96 14.8 8.6 14.44 8.6 14V10.3Z'

function LinkOutlineSvg({ size }: { size: number }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    LINK_OUTLINE_PATHS.map((d, index) => h('path', {
      key: index,
      vectorEffect: 'non-scaling-stroke',
      d,
      stroke: 'currentColor',
      strokeWidth: 1.35,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    })))
}

/**
 * Draw the binding icon family using the same chain body:
 * intact chain (session), chain with masked bottom-right folder badge (workspace), or slashed chain (none).
 */
export function BindingGlyph({ size, level }: { size: number; level: BindingLevel }) {
  const maskId = React.useId()
  if (level === 'workspace') {
    return h('span', {
      className: 'dsh-an-sessionGlyph',
      'aria-hidden': true,
      'data-binding-glyph': 'workspace',
    }, h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
      h('defs', null, h('mask', { id: maskId },
        h('rect', { width: 16, height: 16, fill: 'white' }),
        h('path', { d: WORKSPACE_BADGE_FOLDER, fill: 'black', stroke: 'black', strokeWidth: 2.8, strokeLinejoin: 'round' }),
      )),
      h('g', { mask: `url(#${maskId})` }, LINK_OUTLINE_PATHS.map((d, index) => h('path', {
        key: index,
        vectorEffect: 'non-scaling-stroke',
        d,
        stroke: 'currentColor',
        strokeWidth: 1.35,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))),
      h('path', {
        d: WORKSPACE_BADGE_FOLDER,
        stroke: 'currentColor',
        strokeWidth: 1.25,
        strokeLinejoin: 'round',
        vectorEffect: 'non-scaling-stroke',
      }),
    ))
  }
  return h('span', {
    className: 'dsh-an-sessionGlyph',
    'aria-hidden': true,
    'data-binding-glyph': level,
    'data-chain': level === 'none' ? 'slashed' : 'intact',
  }, icon('IconLinkOutlineRegular') ? h(Glyph, { name: 'IconLinkOutlineRegular', size }) : h(LinkOutlineSvg, { size }))
}

/** Wrap one icon-only control in the shared tooltip; a bare button when absent. */
export function withTooltip(label: string, node: React.ReactElement, options: { disabled?: boolean } = {}) {
  if (!Tooltip) return node
  return h(Tooltip, { label, side: 'top', portal: true, gap: 6, disabled: options.disabled, children: node as TooltipAnchor })
}
