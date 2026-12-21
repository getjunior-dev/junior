/**
 * Live voice typing (core/voice/live.ts): phrases cut at pauses, guesses
 * while you talk, finals in order with the text before as context. Every
 * scenario runs twice: against the module, and against the plain-JS copy
 * the mini chat carries (desktop/src/mini.html, between the
 * `<live-dictation>` markers), so the copy can't drift.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as core from '../core/voice/live.js'

type Impl = { LIVE: typeof core.LIVE; Segmenter: typeof core.Segmenter; LiveDictation: typeof core.LiveDictation }

function miniCopy(): Impl {
  const html = readFileSync(new URL('../desktop/src/mini.html', import.meta.url), 'utf8')
  const m = /\/\/ <live-dictation>([\s\S]*?)\/\/ <\/live-dictation>/.exec(html)
  assert.ok(m, 'mini.html has a <live-dictation> block')
  return new Function(`${m[1]}\nreturn { LIVE, Segmenter, LiveDictation }`)() as Impl
}

const IMPLS: Array<[string, Impl]> = [
  ['core', core],
  ['mini copy', miniCopy()],
]

const RATE = 48_000
const FRAME = 4800 // 0.1 s
const loud = () => Float32Array.from({ length: FRAME }, (_, i) => 0.2 * Math.sin(i / 7))
const quiet = () => new Float32Array(FRAME).fill(0.001)
const flush = () => new Promise((r) => setImmediate(r))

type Call = { partial: boolean; context: string; seconds: number }

function rig(impl: Impl, opts: { skipGuesses?: boolean } = {}) {
  const calls: Call[] = []
  const updates: Array<[string, string]> = []
  let finals = 0
  let guesses = 0
  const live = new impl.LiveDictation({
    rate: RATE,
    transcribe: async (pcm, o) => {
      calls.push({ partial: o.partial, context: o.context, seconds: pcm.byteLength / 32_000 })
      if (o.partial) return opts.skipGuesses ? { text: '', skipped: true } : { text: `guess${++guesses}` }
      return { text: `phrase${++finals}` }
    },
    onUpdate: (f, g) => updates.push([f, g]),
    onError: () => {},
  })
  /** Feed `secs` of audio, ticking after every frame like the page's timer. */
  const feed = async (kind: 'loud' | 'quiet', secs: number) => {
    for (let i = 0; i < Math.round(secs * 10); i++) {
      live.push(kind === 'loud' ? loud() : quiet())
      live.tick()
      await flush()
    }
  }
  return { live, calls, updates, feed }
}

for (const [name, impl] of IMPLS) {
  test(`${name}: segmenter cuts at a pause, ignores a cough, cuts a long phrase`, () => {
    const s = new impl.Segmenter(RATE)
    const cuts: number[] = []
    const push = (rms: number, secs: number) => {
      for (let i = 0; i < secs * 10; i++) {
        const c = s.push(rms, FRAME)
        if (c !== null) cuts.push(c)
      }
    }
    push(0.001, 1)
    push(0.1, 1)
    push(0.001, 1)
    assert.equal(cuts.length, 1)
    // Cut inside the pause: after the speech ended (2 s), before 2.6 s.
    assert.ok(cuts[0] > 2 * RATE && cuts[0] < 2.6 * RATE, `cut at ${cuts[0] / RATE}s`)
    push(0.1, 0.1) // a cough
    push(0.001, 1)
    assert.equal(cuts.length, 1)
    push(0.1, 21)
    assert.equal(cuts.length, 2)
  })

  test(`${name}: guesses while you talk, settles at the pause, finishes the last phrase`, async () => {
    const r = rig(impl)
    await r.feed('quiet', 0.5)
    await r.feed('loud', 1.5)
    assert.ok(r.calls.some((c) => c.partial), 'a guess went out while talking')
    const [settled, guess] = r.updates.at(-1)!
    assert.equal(settled, '')
    assert.match(guess, /^guess\d$/, 'the newest guess shows, nothing settled yet')
    await r.feed('quiet', 0.8)
    const firstFinal = r.calls.find((c) => !c.partial)!
    assert.ok(firstFinal, 'the pause settled the phrase')
    // The phrase is the speech plus a little silence either side, not the whole recording.
    assert.ok(firstFinal.seconds > 1.4 && firstFinal.seconds <= 2.4, `phrase was ${firstFinal.seconds}s`)
    assert.equal(r.updates.at(-1)![0], 'phrase1')
    await r.feed('loud', 1)
    const text = await r.live.finish()
    assert.equal(text, 'phrase1 phrase2')
    const lastFinal = r.calls.filter((c) => !c.partial).at(-1)!
    assert.equal(lastFinal.context, 'phrase1', 'a phrase gets the settled text before it')
    assert.deepEqual(r.updates.at(-1), ['phrase1 phrase2', ''])
  })

  test(`${name}: a skipped guess changes nothing; silence alone sends nothing`, async () => {
    const r = rig(impl, { skipGuesses: true })
    await r.feed('loud', 1.5)
    assert.ok(r.updates.every(([, g]) => g === ''))
    assert.equal(await r.live.finish(), 'phrase1')

    const q = rig(impl)
    await q.feed('quiet', 3)
    assert.equal(await q.live.finish(), '')
    assert.equal(q.calls.length, 0)
  })

  test(`${name}: only what's needed is held: leading silence is dropped from guesses`, async () => {
    const r = rig(impl)
    await r.feed('quiet', 5)
    await r.feed('loud', 1.2)
    const guess = r.calls.find((c) => c.partial)!
    assert.ok(guess.seconds < 1.8, `guess carried ${guess.seconds}s`)
  })
}
