/** The panel's texts: its own, and those it shares with the parts that load at startup. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { MESSAGES, type Dictionaries } from '..'
import type { MessageKey } from '../zh'
import { de } from './de'
import { en as panelEnglish } from './en'
import { es } from './es'
import { fr } from './fr'
import { ja } from './ja'
import { pt } from './pt'
import { ru } from './ru'
import { zh, type PanelKey } from './zh'

export type PanelMessageKey = MessageKey | PanelKey

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-sideby-note.panel': PanelMessageKey
  }
}

const baseEnglish = MESSAGES.en

export const PANEL_DICT: Dictionaries<PanelMessageKey> = {
  zh: { ...MESSAGES.zh, ...zh },
  en: { ...baseEnglish, ...panelEnglish },
  ja: { ...MESSAGES.ja, ...ja },
  es: { ...MESSAGES.es, ...es },
  fr: { ...MESSAGES.fr, ...fr },
  de: { ...MESSAGES.de, ...de },
  ru: { ...MESSAGES.ru, ...ru },
  pt: { ...MESSAGES.pt, ...pt },
}
