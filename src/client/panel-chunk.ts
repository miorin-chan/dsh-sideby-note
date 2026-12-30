/**
 * What only the notes panel needs: its component, texts, styles and voice input.
 *
 * `scripts/build.mts` builds this module into `client/client.panel.js`, which runs when the
 * panel is first shown.
 */
import type { Context } from '@deepseek-ai/cordis'
import { connectVoice } from '@miorin/dsh-voice-dictation'
import { PANEL_NS } from './constants'
import { fill, makeSay } from './i18n'
import { PANEL_DICT, type PanelMessageKey } from './i18n/panel'
import CSS from './styles/panel.css?inline'
import { attachmentCSS } from './ui/AttachmentList'
import { MemoPopover } from './ui/MemoPopover'

/** The panel for one activation of the plugin. The caller registers its texts and adds its styles. */
export function createPanel(ctx: Pick<Context, 'effect' | 'get' | 'inject' | 'serial'>, getLocaleId: () => string) {
  const say = makeSay(ctx, getLocaleId, PANEL_NS, PANEL_DICT)
  return {
    MemoPopover,
    dictionaries: PANEL_DICT,
    styles: `${attachmentCSS}\n${CSS}`,
    say: (key: PanelMessageKey, vars?: Record<string, string | number | undefined>) => fill(say(key), vars),
    voiceRuntime: connectVoice(ctx),
  }
}
