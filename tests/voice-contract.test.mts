import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')
const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
const VOICE_KEYS = [
  'voice.action', 'voice.actionCloud', 'voice.start', 'voice.stop', 'voice.cancel', 'voice.requesting',
  'voice.recording', 'voice.transcribing', 'voice.transcribingCloud', 'voice.review',
  'voice.insert', 'voice.truncateInsert', 'voice.copyFull', 'voice.overflow',
  'voice.discard', 'voice.discardAudio', 'voice.retry', 'voice.prepare', 'voice.notReady', 'voice.disconnected',
  'voice.permission', 'voice.noDevice', 'voice.unsupported', 'voice.interrupted',
  'voice.empty', 'voice.failed', 'voice.tooLarge', 'voice.close',
  'voice.refinement.refine', 'voice.refinement.busy', 'voice.refinement.failed',
  'voice.refinement.undo', 'voice.refinement.redo', 'voice.refinement.warning',
  'voice.refinement.before', 'voice.refinement.after', 'voice.refinement.overflow',
]

test('voice copy is complete in all eight DSH languages', () => {
  for (const locale of LOCALES) {
    const source = read(`src/client/i18n/${locale}.ts`)
    for (const key of VOICE_KEYS) assert.match(source, new RegExp(`"${key}":`), `${locale} is missing ${key}`)
    assert.match(source, /"voice\.overflow": "[^"]*\{count\}/, `${locale} must explain overflow`)
    assert.match(source, /"voice\.refinement\.overflow": "[^"]*\{count\}/, `${locale} must explain refinement overflow`)
    assert.doesNotMatch(source, /"voice\.inserted"|"voice\.review": "[^"]*\{count\}/)
  }
})

test('the mic sits after the binding and attachment buttons and before Add', () => {
  const form = read('src/client/ui/ComposerForm.ts')
  const tools = form.slice(form.indexOf("className: 'dsh-an-composerTools'"))
  const binding = tools.indexOf('noteBinding && withTooltip')
  const attach = tools.indexOf('withTooltip(attachLabel')
  const mic = tools.indexOf('voice?.available && h(VoiceTool')
  const add = tools.indexOf('withTooltip(addLabel')
  assert.ok(binding >= 0 && attach > binding && mic > attach && add > mic, 'voice must lead the Add action')
  assert.equal(form.match(/h\(VoiceTool,/g)?.length, 1, 'the same toolbar owns every voice phase')
  assert.doesNotMatch(form, /VoiceStatus/)
})

test('the client consumes the mounted speech Remote without importing DSH internals', () => {
  const entry = read('src/client/index.ts')
  assert.match(entry, /ctx\.inject\?\.\(\['remote\.speech'\]/)
  assert.match(entry, /scope\.get\('remote\.speech'\)/)
  assert.doesNotMatch(entry, /\b(?:ctx|scope)\.remote\b/)
  const tree = ['src/client/index.ts', 'src/client/ui/useVoiceDictation.ts']
    .map(read).join('\n')
  assert.doesNotMatch(tree, /from ['"]@deepseek-ai\/dsh-experimental-/)
  assert.doesNotMatch(tree, /from ['"]@deepseek-ai\/dsh-api-gateway/)
  assert.doesNotMatch(tree, /dsh\.voice-input\.microphone/)
})

test('voice cancels before the panel Escape and blocks recall while it owns the draft', () => {
  const popover = read('src/client/ui/MemoPopover.ts')
  assert.match(popover, /usePanelEscape\(props\.closing \? undefined : props\.onClose, \(\) => voiceActive\)/)
  assert.match(popover, /if \(voice\.blocksRecall\) \{\s*report\('recallBlocked'\)/)
  const voice = read('src/client/ui/useVoiceDictation.ts')
  assert.match(voice, /visibilitychange/)
  assert.match(voice, /window\.addEventListener\('blur'/)
  assert.match(voice, /event\.key !== 'Escape'/)
})

test('voice text only reaches the draft through the existing persistence path', () => {
  const draft = read('src/client/ui/useComposerDraft.ts')
  assert.match(draft, /insertDraftText/)
  assert.match(draft, /insertTranscript\(draftRef\.current\.add, text, range, MAX_TEXT/)
  assert.match(draft, /writeDraftText\(result\.text\)/)
  assert.match(draft, /saveDraft\(value/)
  const form = read('src/client/ui/ComposerForm.ts')
  assert.match(form, /voiceBusy && event\.key === 'Enter'/)
  assert.match(form, /destinationPending \|\| storageInUse \|\| busy \|\| voiceBusy/)
})

test('the voice row uses shared icons, pill radii and semantic tokens', () => {
  const controls = read('src/client/ui/VoiceControls.tsx')
  assert.match(controls, /IconMicrophoneOutlineRegular/)
  assert.match(controls, /IconStopFillRegular/)
  assert.match(controls, /openOnClick=\{passive\}/, 'standalone advisories open on touch')
  assert.match(controls, /<StateDot state="ongoing"/)
  assert.match(controls, /<Button type="button" size="sm"/)
  assert.doesNotMatch(controls, /<button\b|h\('button'/)
  const css = read('src/client/styles/panel.css')
  const start = css.indexOf('── 4b 语音输入')
  const end = css.indexOf('── 5 分区与列表')
  const voice = css.slice(start, end)
  assert.match(voice, /\.dsh-an-voiceMic\{/)
  assert.match(voice, /\.dsh-an-voiceRound[^{]*\{[^}]*border-radius:var\(--an-radius-pill\)/)
  assert.doesNotMatch(voice, /border-radius:\s*50%/)
  assert.doesNotMatch(voice, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
})
