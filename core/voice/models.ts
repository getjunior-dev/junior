/**
 * Voice typing (.docs/voice-typing.md): the speech models Junior can download,
 * and the pure rules around them. The engine is whisper.cpp
 * (@fugood/whisper.node, in the daemon); the models are ggml Whisper files
 * from the whisper.cpp model repo on Hugging Face, fetched only when you turn
 * voice typing on. Nothing here touches the disk or the network.
 */

export type VoiceModelId = 'base.en' | 'small.en' | 'large-v3-turbo'

export type VoiceModel = {
  id: VoiceModelId
  label: string
  /** One line for Settings: what you trade for the size. */
  note: string
  file: string
  bytes: number
  /** The file's sha256, checked after the download. */
  sha256: string
  /** English-only models ignore a language; turbo is multilingual and gets 'en'. */
  english: boolean
}

const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'

export const VOICE_MODELS: ReadonlyArray<VoiceModel> = [
  {
    id: 'base.en',
    label: 'Fast',
    note: 'Smallest download. Quick, but gets more names wrong.',
    file: 'ggml-base.en-q5_1.bin',
    bytes: 59_721_011,
    sha256: '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f',
    english: true,
  },
  {
    id: 'small.en',
    label: 'Balanced',
    note: 'Hears names and numbers well, about a second a sentence.',
    file: 'ggml-small.en-q5_1.bin',
    bytes: 190_098_681,
    sha256: 'bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30',
    english: true,
  },
  {
    id: 'large-v3-turbo',
    label: 'Best',
    note: 'Most accurate, and the biggest download. Slower on older Macs.',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    bytes: 574_041_195,
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    english: false,
  },
]

export const DEFAULT_VOICE_MODEL: VoiceModelId = 'small.en'

export const isVoiceModelId = (v: unknown): v is VoiceModelId => VOICE_MODELS.some((m) => m.id === v)

export function voiceModel(id: VoiceModelId): VoiceModel {
  return VOICE_MODELS.find((m) => m.id === id)!
}

export const voiceModelUrl = (m: VoiceModel) => HF + m.file

/** Audio the daemon takes: 16 kHz mono 16-bit PCM, at most this long. */
export const VOICE_SAMPLE_RATE = 16_000
export const VOICE_MAX_SECONDS = 180
export const VOICE_MAX_BYTES = VOICE_SAMPLE_RATE * 2 * VOICE_MAX_SECONDS

/** Whisper's prompt is ~224 tokens; keep the hint well under it. */
const HINT_MAX_CHARS = 400

/**
 * The words Junior expects to hear, as Whisper's prompt: the agent's name,
 * project and repo names, teammates. Whisper spells what it has seen in the
 * prompt, so "review twelve ninety from Bran" lands as written. Deduped, in
 * the order given (most likely first), cut to fit.
 */
export function voiceHint(words: ReadonlyArray<string | null | undefined>): string {
  const seen = new Set<string>()
  const out: string[] = []
  let len = 0
  for (const raw of words) {
    const w = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (!w || w.length > 60) continue
    const key = w.toLowerCase()
    if (seen.has(key)) continue
    const add = (out.length ? 2 : 0) + w.length
    if (len + add > HINT_MAX_CHARS) break
    seen.add(key)
    out.push(w)
    len += add
  }
  return out.length ? `${out.join(', ')}.` : ''
}

/** Whisper's markers for no speech, and stray noise captions, that never belong in a prompt box. */
const NOISE = /\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE|[^\]]*(?:music|noise|silence|applause|laugh)[^\]]*)\]|\((?:[^)]*(?:music|noise|silence|applause|laugh|inaudible|blank)[^)]*)\)|♪+/gi

/** What Whisper returned, as text for the box: noise markers gone, whitespace folded. */
export function cleanTranscript(raw: string): string {
  const t = raw.replace(NOISE, ' ').replace(/\s+/g, ' ').trim()
  // A lone "you" or "." is what Whisper hears in silence.
  if (/^(?:you|\.|thank you\.?|thanks for watching[.!]?)$/i.test(t)) return ''
  return t
}

/**
 * Where dictated text goes in a box: at the caret, spaced from its
 * neighbours, never doubling a space. Returns the new text and caret.
 */
export function insertDictation(text: string, caret: number, said: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(caret, text.length))
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const trail = after && !/^\s/.test(after) ? ' ' : ''
  const piece = lead + said + trail
  return { text: before + piece + after, caret: at + lead.length + said.length }
}

/** Float samples at `rate` → 16 kHz mono s16le, averaging each output sample's window. */
export function toPcm16(chunks: Float32Array[], rate: number): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const all = new Float32Array(total)
  let o = 0
  for (const c of chunks) {
    all.set(c, o)
    o += c.length
  }
  const ratio = rate / VOICE_SAMPLE_RATE
  const n = Math.floor(total / ratio)
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio)
    const b = Math.max(a + 1, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = a; j < b && j < total; j++) sum += all[j]
    const s = Math.max(-1, Math.min(1, sum / (b - a)))
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  return out.buffer
}
