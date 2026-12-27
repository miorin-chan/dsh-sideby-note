import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')

test('the client consumes the mounted speech Remote and shared controls without an audio proxy', () => {
  assert.match(read('src/client/panel-chunk.ts'), /connectVoice\(ctx\)/)
  assert.match(read('src/client/ui/voice.ts'), /createVoiceControls\(React, PRIMITIVES, createPortal\)/)
  assert.doesNotMatch(read('client/client.js') + read('client/client.panel.js'), /\/api\/dictation-refine\/(transcribe|retry)/)
})
