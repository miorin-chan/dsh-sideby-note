/** Plugin detail-page knobs (`plugins.bundle.config`) for `@miorin/dsh-sideby-note`. */
import React from 'react'
import { KnobRow, KnobsPanel } from '@miorin/dsh-plugin-knobs-ui'
import type { LocaleLike } from '../i18n'
import type { HeaderEntryPreference } from '../storage/prefs'
import { Glyph, icon, Switch } from './primitives'

export const PACKAGE_NAME = '@miorin/dsh-sideby-note'

export interface BundleSettingsProps {
  view: 'summary' | 'page'
  preference: HeaderEntryPreference
  say: (key: string) => string
  locale?: LocaleLike
}

export function BundleSettings({ view, preference, say, locale }: BundleSettingsProps) {
  const hidden = React.useSyncExternalStore(
    preference.subscribe,
    preference.getSnapshot,
    preference.getSnapshot,
  )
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

  const label = say('knobs.hideHeaderEntry')
  const toggle = () => { preference.setHidden(!hidden) }
  const control = Switch
    ? <Switch checked={hidden} onChange={next => { preference.setHidden(next) }} label={label} />
    : (
        <button
          type="button"
          role="switch"
          aria-checked={hidden}
          aria-label={label}
          onClick={toggle}
        />
      )

  return (
    <KnobsPanel
      scope={PACKAGE_NAME}
      heading={say('knobs.heading')}
      data-dsh-sideby-note-knobs=""
    >
      <KnobRow
        data-dsh-sideby-note-hide-header=""
        icon={icon('IconEyeOffOutlineMedium') ? <Glyph name="IconEyeOffOutlineMedium" size={16} /> : undefined}
        title={label}
        onTitleClick={toggle}
        description={say('knobs.hideHeaderEntryHint')}
        control={control}
      />
    </KnobsPanel>
  )
}
