/**
 * Live voice typing (.docs/voice-typing.md → Live text): words show while you
 * talk, about a second behind. Pure and clock-free; the page feeds it mic
 * frames and a tick, and gives it a way to transcribe.
 *
 * Every second or so the phrase you're in is sent as a *guess* (partial: the
 * daemon skips it if it's busy). When you pause, the phrase is cut and sent
 * once more as *final*, in order, with the text before it as context; its
 * words settle. Phrases stay short, so each pass stays fast however long you
 * talk. Stopping sends the last phrase as final.
 *
 * desktop/src/mini.html carries a plain-JS copy between `<live-dictation>`
 * markers (its sandboxed page can't import modules); test/voice-live.test.ts
 * runs the same scenarios against both.
 */
import { toPcm16 } from './models.js'

export type LiveTranscribe = (pcm: ArrayBuffer, o: { partial: boolean; context: string }) => Promise<{ text: string; skipped?: boolean }>

export type LiveDeps = {
  /** The mic's sample rate. */
  rate: number
  transcribe: LiveTranscribe
  /** Settled words, and the guess after them. Either can be ''. */
  onUpdate: (final: string, guess: string) => void
  onError: (message: string) => void
}

/** Tuning, in seconds unless named otherwise. */
export const LIVE = {
  /** A guess at most this often. */
  guessEvery: 0.9,
  /** A phrase needs this much audio before its first guess. */
  minGuess: 0.5,
  /** Quiet this long after speech cuts the phrase. */
  pause: 0.6,
  /** A phrase with speech this short is a cough, not words: no final pass for it alone. */
  minSpeech: 0.25,
  /** No pause in this long: cut anyway, so passes stay short. */
  maxPhrase: 20,
  /** Leading silence kept before speech starts. */
  lead: 0.3,
  /** Speech: louder than this many times the noise floor, and than `minLevel`. */
  overFloor: 2.5,
  minLevel: 0.012,
}

/** Splits the stream into phrases at pauses. Positions are sample indexes. */
export class Segmenter {
  start = 0
  pos = 0
  speech = 0
  private quiet = 0
  private floor = LIVE.minLevel / LIVE.overFloor

  constructor(private rate: number) {}

  isSpeech(rms: number): boolean {
    return rms > Math.max(LIVE.minLevel, this.floor * LIVE.overFloor)
  }

  /** One frame of `n` samples at loudness `rms`. Returns where to cut the phrase, if here. */
  push(rms: number, n: number): number | null {
    const loud = this.isSpeech(rms)
    // The floor follows quiet frames down at once and drifts up slowly, so a fan or a room is learned.
    this.floor = rms < this.floor ? rms : this.floor + (rms - this.floor) * 0.02 * (loud ? 0.1 : 1)
    this.pos += n
    if (loud) {
      this.speech += n
      this.quiet = 0
    } else this.quiet += n
    const r = this.rate
    if (!this.speech) {
      // Nothing said yet: keep only a little leading silence, so the guesses stay short.
      if (this.pos - this.start > LIVE.lead * r * 2) this.start = this.pos - Math.floor(LIVE.lead * r)
      return null
    }
    const len = this.pos - this.start
    if (this.quiet >= LIVE.pause * r || len >= LIVE.maxPhrase * r) {
      const cut = this.pos - Math.floor(Math.min(this.quiet, LIVE.pause * r) / 2)
      const said = this.speech >= LIVE.minSpeech * r
      this.start = cut
      this.speech = 0
      this.quiet = this.pos - cut
      return said ? cut : null
    }
    return null
  }
}

type Phrase = { id: number; final: string | null; guess: string }

export class LiveDictation {
  private frames: Float32Array[] = []
  /** The sample index of frames[0]. */
  private base = 0
  private seg: Segmenter
  private phrases: Phrase[] = []
  private nextId = 1
  private cur: Phrase
  /** Where the current phrase starts (samples), for its guesses. */
  private curStart = 0
  private sinceGuess = 0
  private guessing = false
  private finals: Promise<void> = Promise.resolve()
  private pendingFinals = 0
  private done = false

  constructor(private deps: LiveDeps) {
    this.seg = new Segmenter(deps.rate)
    this.cur = this.phrase()
  }

  private phrase(): Phrase {
    const p = { id: this.nextId++, final: null, guess: '' }
    this.phrases.push(p)
    return p
  }

  /** One mic frame. */
  push(frame: Float32Array) {
    if (this.done) return
    this.frames.push(frame)
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
    const cut = this.seg.push(Math.sqrt(sum / Math.max(1, frame.length)), frame.length)
    this.sinceGuess += frame.length
    if (cut !== null) this.settle(cut)
    else if (!this.seg.speech) {
      // Silence before the phrase's first word: start it where the segmenter does.
      this.curStart = this.seg.start
      this.trim(this.curStart)
      // A cough the segmenter let go: its guess goes too.
      if (this.cur.guess) {
        this.cur.guess = ''
        this.emit()
      }
    }
  }

  /** Called a few times a second: maybe send a guess for the phrase you're in. */
  tick() {
    const r = this.deps.rate
    if (this.done || this.guessing || this.pendingFinals > 0) return
    if (!this.seg.speech || this.sinceGuess < LIVE.guessEvery * r) return
    if (this.seg.pos - this.curStart < LIVE.minGuess * r) return
    const p = this.cur
    this.guessing = true
    this.sinceGuess = 0
    const pcm = toPcm16([this.slice(this.curStart, this.seg.pos)], r)
    this.deps
      .transcribe(pcm, { partial: true, context: this.context() })
      .then((res) => {
        if (res.skipped || p.final !== null) return
        p.guess = res.text
        this.emit()
      })
      .catch(() => {
        // a guess that fails is just a missed guess
      })
      .finally(() => {
        this.guessing = false
      })
  }

  /** Stop: the last phrase goes final. Resolves with everything you said. */
  async finish(): Promise<string> {
    if (!this.done) {
      this.done = true
      if (this.seg.speech >= LIVE.minSpeech * this.deps.rate) this.settle(this.seg.pos)
      else if (!this.cur.final) this.cur.final = ''
    }
    await this.finals
    this.emit()
    return this.finalText()
  }

  private settle(cut: number) {
    const p = this.cur
    const pcm = toPcm16([this.slice(this.curStart, cut)], this.deps.rate)
    this.curStart = cut
    this.cur = this.phrase()
    this.trim(cut)
    this.sinceGuess = 0
    this.pendingFinals++
    this.finals = this.finals.then(async () => {
      try {
        const res = await this.deps.transcribe(pcm, { partial: false, context: this.context() })
        p.final = res.text
      } catch (err) {
        p.final = p.guess
        this.deps.onError((err as Error).message)
      } finally {
        this.pendingFinals--
        this.emit()
      }
    })
    this.emit()
  }

  /** The settled text before the phrases still waiting: Whisper's context for the next pass. */
  private context(): string {
    return this.finalText().slice(-200)
  }

  private finalText(): string {
    const out: string[] = []
    for (const p of this.phrases) {
      if (p.final === null) break
      if (p.final) out.push(p.final)
    }
    return out.join(' ')
  }

  private emit() {
    const guess: string[] = []
    let settled = true
    for (const p of this.phrases) {
      if (settled && p.final !== null) continue
      settled = false
      const t = p.final ?? p.guess
      if (t) guess.push(t)
    }
    this.deps.onUpdate(this.finalText(), guess.join(' '))
  }

  /** Samples [from, to), from the frames still held. */
  private slice(from: number, to: number): Float32Array {
    const out = new Float32Array(Math.max(0, to - from))
    let at = this.base
    for (const f of this.frames) {
      const a = Math.max(from, at)
      const b = Math.min(to, at + f.length)
      if (b > a) out.set(f.subarray(a - at, b - at), a - from)
      at += f.length
      if (at >= to) break
    }
    return out
  }

  /** Drop frames wholly before `upTo`: they're settled or silence. */
  private trim(upTo: number) {
    while (this.frames.length && this.base + this.frames[0].length <= upTo) {
      this.base += this.frames[0].length
      this.frames.shift()
    }
  }
}
