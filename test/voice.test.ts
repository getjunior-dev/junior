/**
 * Voice typing's pure rules (core/voice/models.ts): the model catalog, the
 * hint Whisper gets, cleaning what it hears, and where dictated text lands
 * in the box. Plus the page's downsampler (toPcm16).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_VOICE_MODEL,
  VOICE_MODELS,
  cleanTranscript,
  insertDictation,
  isVoiceModelId,
  voiceHint,
  toPcm16,
  voiceModelUrl,
} from '../core/voice/models.js'

test('catalog: the default is listed, ids are unique, every file is a pinned ggml download', () => {
  assert.ok(isVoiceModelId(DEFAULT_VOICE_MODEL))
  assert.equal(new Set(VOICE_MODELS.map((m) => m.id)).size, VOICE_MODELS.length)
  for (const m of VOICE_MODELS) {
    assert.match(m.sha256, /^[0-9a-f]{64}$/)
    assert.ok(m.bytes > 10_000_000)
    assert.match(voiceModelUrl(m), /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/main\/ggml-.+\.bin$/)
  }
  assert.equal(isVoiceModelId('tiny'), false)
})

test('hint: names in order, deduped case-blind, blanks and long junk dropped', () => {
  assert.equal(voiceHint(['Junior', 'junior', '', null, 'Samar', 'junior-dev', 'x'.repeat(80)]), 'Junior, Samar, junior-dev.')
  assert.equal(voiceHint([]), '')
})

test('hint: cut to fit Whisper’s prompt', () => {
  const words = Array.from({ length: 200 }, (_, i) => `project-${i}`)
  const h = voiceHint(words)
  assert.ok(h.length <= 401)
  assert.ok(h.startsWith('project-0, project-1'))
})

test('clean: noise markers go, silence reads as nothing', () => {
  assert.equal(cleanTranscript(' Review PR 1290 from Bran. '), 'Review PR 1290 from Bran.')
  assert.equal(cleanTranscript('[BLANK_AUDIO]'), '')
  assert.equal(cleanTranscript(' you'), '')
  assert.equal(cleanTranscript('(upbeat music) Ship it [MUSIC]'), 'Ship it')
  assert.equal(cleanTranscript('Thank you, Junior.'), 'Thank you, Junior.')
})

test('insert: at the caret, spaced from neighbours, caret after the words', () => {
  assert.deepEqual(insertDictation('', 0, 'hello'), { text: 'hello', caret: 5 })
  assert.deepEqual(insertDictation('fix', 3, 'the test'), { text: 'fix the test', caret: 12 })
  assert.deepEqual(insertDictation('fix ', 4, 'it'), { text: 'fix it', caret: 6 })
  assert.deepEqual(insertDictation('a b', 1, 'and'), { text: 'a and b', caret: 5 })
  assert.deepEqual(insertDictation('ab', 99, 'c'), { text: 'ab c', caret: 4 })
})

test('downsample: 48 kHz floats → 16 kHz s16, a third as many samples, clipped', () => {
  const a = new Float32Array(4800).fill(0.5)
  const b = new Float32Array(4800).fill(2) // clips
  const pcm = new Int16Array(toPcm16([a, b], 48_000))
  assert.equal(pcm.length, 3200)
  assert.equal(pcm[0], Math.trunc(0.5 * 0x7fff))
  assert.equal(pcm[3199], 0x7fff)
})
