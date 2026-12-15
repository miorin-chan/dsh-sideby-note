/** Plugin detail-page knobs (`plugins.bundle.config`) for `@miorin/dsh-sideby-note`. */
import React from 'react'
import type { SegmentedControlOption } from '@deepseek-ai/dsh-client-ui-primitives'
import { KnobRow, KnobsPanel } from '@miorin/dsh-plugin-knobs-ui'
import type { LocaleLike } from '../i18n'
import type { EntryPreference, PopoverPlacement, PopoverPlacementPreference } from '../storage/prefs'
import { Glyph, icon, SegmentedControl, Switch } from './primitives'

export const PACKAGE_NAME = '@miorin/dsh-sideby-note'

export interface BundleSettingsProps {
  view: 'summary' | 'page'
  headerPreference: EntryPreference
  composerPreference: EntryPreference
  placementPreference: PopoverPlacementPreference
  say: (key: string) => string
  locale?: LocaleLike
}

function HideEntryRow({ preference, label, description, ...attributes }: {
  preference: EntryPreference
  label: string
  description: string
}) {
  const descriptionId = React.useId()
  const hidden = React.useSyncExternalStore(
    preference.subscribe,
    preference.getSnapshot,
    preference.getSnapshot,
  )
  const toggle = () => { preference.setHidden(!hidden) }
  const hideControl = Switch
    ? <Switch checked={hidden} onChange={preference.setHidden} label={label} describedBy={descriptionId} />
    : (
        <button
          type="button"
          role="switch"
          aria-checked={hidden}
          aria-label={label}
          aria-describedby={descriptionId}
          onClick={toggle}
        />
      )

  return (
    <KnobRow
      {...attributes}
      icon={icon('IconEyeOffOutlineMedium') ? <Glyph name="IconEyeOffOutlineMedium" size={16} /> : undefined}
      title={label}
      onTitleClick={toggle}
      description={description}
      descriptionId={descriptionId}
      control={hideControl}
    />
  )
}

export function BundleSettings({
  view, headerPreference, composerPreference, placementPreference, say, locale,
}: BundleSettingsProps) {
  const placement = React.useSyncExternalStore(
    placementPreference.subscribe,
    placementPreference.getSnapshot,
    placementPreference.getSnapshot,
  )
  const placementId = React.useId()
  const subscribeLocale = React.useCallback((callback: () => void) => {
    if (locale && typeof locale.subscribe === 'function') return locale.subscribe(callback)
    return () => {}
  }, [locale])
  const readLocaleRevision = React.useCallback(() => {
    if (!locale) return 0
    try {
      const snapshot = typeof locale.getSnapshot === 'function'
        ? locale.getSnapshot()
        : locale.getLocale()
      return snapshot && typeof snapshot === 'object' ? snapshot.revision ?? 0 : 0
    } catch {
      return 0
    }
  }, [locale])
  React.useSyncExternalStore(subscribeLocale, readLocaleRevision, () => 0)

  if (view !== 'page') return null

  const placementLabel = say('knobs.popoverPlacement')
  const placementOptions: readonly SegmentedControlOption<PopoverPlacement>[] = [
    { value: 'right', label: say('knobs.placementRight') },
    { value: 'center', label: say('knobs.placementCenter') },
  ]
  const onFallbackKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const index = placementOptions.findIndex(option => option.value === placement)
    let nextIndex = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % placementOptions.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + placementOptions.length) % placementOptions.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = placementOptions.length - 1
    }
    if (nextIndex < 0) return
    event.preventDefault()
    const target = placementOptions[nextIndex]
    if (target && target.value !== placement) {
      placementPreference.setPlacement(target.value)
      document.getElementById(`${placementId}-${target.value}`)?.focus()
    }
  }
  const placementControl = SegmentedControl
    ? (
        <SegmentedControl
          id={placementId}
          value={placement}
          label={placementLabel}
          options={placementOptions}
          onChange={next => { placementPreference.setPlacement(next) }}
        />
      )
    : (
        <div role="tablist" aria-label={placementLabel}>
          {placementOptions.map(option => {
            const selected = option.value === placement
            return (
              <button
                key={option.value}
                id={`${placementId}-${option.value}`}
                type="button"
                role="tab"
                aria-selected={selected}
                data-value={option.value}
                tabIndex={selected ? 0 : -1}
                onClick={() => { if (!selected) placementPreference.setPlacement(option.value) }}
                onKeyDown={onFallbackKeyDown}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      )

  return (
    <KnobsPanel
      scope={PACKAGE_NAME}
      heading={say('knobs.heading')}
      data-dsh-sideby-note-knobs=""
    >
      <HideEntryRow
        data-dsh-sideby-note-hide-header=""
        preference={headerPreference}
        label={say('knobs.hideHeaderEntry')}
        description={say('knobs.hideHeaderEntryHint')}
      />
      <HideEntryRow
        data-dsh-sideby-note-hide-composer=""
        preference={composerPreference}
        label={say('knobs.hideComposerEntry')}
        description={say('knobs.hideComposerEntryHint')}
      />
      <KnobRow
        data-dsh-sideby-note-placement=""
        wrap="wide"
        icon={icon('IconWindowOutlineMedium') ? <Glyph name="IconWindowOutlineMedium" size={16} /> : undefined}
        title={placementLabel}
        description={say('knobs.popoverPlacementHint')}
        control={placementControl}
      />
    </KnobsPanel>
  )
}
