import type { Context } from '@deepseek-ai/cordis'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { withKnobsLabels, type KnobsLabelKey, type KnobsLocale } from '@miorin/dsh-plugin-knobs-ui'
import type { NS, PANEL_NS } from '../constants'
import { de } from './de'
import { en } from './en'
import { es } from './es'
import { fr } from './fr'
import { ja } from './ja'
import { pt } from './pt'
import { ru } from './ru'
import { zh, type MessageKey } from './zh'

/** Every text that shows without the panel. `./panel` adds those that load with it. */
export type StartupKey = MessageKey | KnobsLabelKey

/** The texts of one namespace in every DSH-official locale, in the shape `locale.register` expects. */
export type Dictionaries<Key extends string> = Readonly<Record<KnobsLocale, Readonly<Record<Key, string>>>>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-sideby-note': StartupKey
  }
}

/** Immutable locale snapshot; `active` is current, `id` and `locale` cover legacy test doubles. */
export interface LocaleSnapshotLike extends Partial<Pick<LocaleSnapshot, 'revision'>> {
  readonly active?: string
  readonly id?: string
  readonly locale?: string
}

/** Structural contract shared by `LocaleRuntime` and standalone locale test doubles. */
export interface LocaleLike {
  bind?(namespace: string): (key: string) => unknown
  register?(namespace: typeof NS | typeof PANEL_NS, dictionaries: Dictionaries<string>): (() => void) | void
  getLocale?(): LocaleSnapshotLike | string | null
  getSnapshot?(): LocaleSnapshotLike | null
  subscribe?(listener: () => void): () => void
}

export const MESSAGES: Dictionaries<MessageKey> = { zh, en, ja, es, fr, de, ru, pt }
export const DICT: Dictionaries<StartupKey> = withKnobsLabels(MESSAGES)

/** Interpolate `{name}` placeholders; an absent value leaves the placeholder alone. */
export function fill(template: string, vars?: Record<string, string | number | undefined>): string {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => {
    return vars && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match
  })
}

/**
 * Translate one namespace through the locale service, falling back to its bundled copy.
 * The key type covers exactly what `dictionaries` holds, so a part that loads at startup
 * cannot name a text that only arrives with the panel.
 */
export function makeSay<Key extends string>(
  ctx: Pick<Context, 'get'>,
  getLocaleId: () => string,
  namespace: string,
  dictionaries?: Dictionaries<Key>,
) {
  let boundService: LocaleLike | undefined
  let bound: ((key: string) => unknown) | null = null
  let hasSynced = false
  /**
   * Bind lazily and re-bind when the service identity changes: a client-plugin
   * reload can replace the locale service after this closure was created, and a
   * binding captured from the old one would silently stop translating.
   */
  const translate = () => {
    let locale: LocaleLike | undefined
    try {
      locale = ctx.get('locale')
    } catch {
      // A disposed plugin context may no longer resolve services; the bundled
      // dictionaries still answer, so treat it as "no service".
      return null
    }
    if (hasSynced && locale === boundService) return bound
    hasSynced = true
    boundService = locale
    bound = locale && typeof locale.bind === 'function' ? locale.bind(namespace) : null
    return bound
  }
  return (key: Key): string => {
    const boundTranslate = translate()
    if (boundTranslate) {
      try {
        const value = boundTranslate(key)
        if (typeof value === 'string' && value && value !== key) return value
      } catch {
        /* fall through */
      }
    }
    const language = String(getLocaleId()).split('-')[0].toLowerCase()
    // English is the complete bundle, so it is the last resort before the raw key:
    // a drifted dictionary shows English, never Chinese, to a non-Chinese reader.
    return dictionaries?.[language as KnobsLocale]?.[key] || dictionaries?.en[key] || key
  }
}
