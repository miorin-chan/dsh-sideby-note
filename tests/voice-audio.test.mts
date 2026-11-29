import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeWave } from '../src/client/voice/capture.ts'

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(bytes[offset + index])
  return text
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

test('encodeWave writes a 44-byte RIFF/WAVE header', () => {
  const wave = encodeWave(new Float32Array(0))
  const view = viewOf(wave)

  assert.equal(wave.length, 44)
  assert.equal(ascii(wave, 0, 4), 'RIFF')
  assert.equal(ascii(wave, 8, 4), 'WAVE')
  assert.equal(ascii(wave, 12, 4), 'fmt ')
  assert.equal(ascii(wave, 36, 4), 'data')

  assert.equal(view.getUint32(4, true), 36)
  assert.equal(view.getUint32(16, true), 16)
  assert.equal(view.getUint16(20, true), 1)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint32(28, true), 32000)
  assert.equal(view.getUint16(32, true), 2)
  assert.equal(view.getUint16(34, true), 16)
  assert.equal(view.getUint32(40, true), 0)
})

test('encodeWave sizes the data chunk from the sample count', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1])
  const wave = encodeWave(samples)
  const view = viewOf(wave)

  assert.equal(wave.length, 44 + samples.length * 2)
  assert.equal(view.getUint32(4, true), 36 + samples.length * 2)
  assert.equal(view.getUint32(40, true), samples.length * 2)
})

test('encodeWave clamps and rounds samples to 16-bit values', () => {
  const samples = new Float32Array([0, 0.25, 0.5, -0.25, -0.5, 1, -1, 1.5, -1.5])
  const wave = encodeWave(samples)
  const view = viewOf(wave)
  const expected = [0, 8192, 16384, -8192, -16384, 32767, -32768, 32767, -32768]

  for (let index = 0; index < samples.length; index += 1) {
    assert.equal(view.getInt16(44 + index * 2, true), expected[index])
  }
})

test('encodeWave stores 16-bit samples little-endian', () => {
  const wave = encodeWave(new Float32Array([1, -1]))
  assert.equal(wave[44], 0xff)
  assert.equal(wave[45], 0x7f)
  assert.equal(wave[46], 0x00)
  assert.equal(wave[47], 0x80)
})
