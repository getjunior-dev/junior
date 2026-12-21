/**
 * Voice typing (.docs/voice-typing.md), as the page sees it: the daemon's
 * status (GET /api/voice), the setup verbs Settings → Voice uses, and the
 * recorder every mic button shares. The page records; the daemon's
 * whisper.cpp turns it into text on this Mac.
 *
 * The recorder takes raw samples off the mic (no codec, so every browser
 * and the phone agree), downsamples them to 16 kHz mono 16-bit PCM, and
 * posts that (core/voice/models.ts toPcm16). The mini chat
 * (desktop/src/mini.html) carries a copy, since its page can't import modules.
 */
import { useSyncExternalStore } from 'react'
import type { VoiceModelId, VoiceResponse, VoiceStatus, VoiceTranscribeResponse } from '../../shared/protocol.js'
import { VOICE_MAX_SECONDS } from '../../core/voice/models.js'
import { LiveDictation, type LiveTranscribe } from '../../core/voice/live.js'

let status: VoiceStatus | null = null
let loading: Promise<void> | null = null
let poll: ReturnType<typeof setTimeout> | null = null
const subs = new Set<() => void>()

function set(next: VoiceStatus) {
  status = next
  for (const fn of subs) fn()
  // While a model comes down, keep reading its progress.
  if (poll) clearTimeout(poll)
  poll = next.download && !next.download.error ? setTimeout(() => void refreshVoice(), 700) : null
}

export function refreshVoice(): Promise<void> {
  loading ??= fetch('/api/voice')
    .then((r) => r.json() as Promise<VoiceResponse>)
    .then((r) => {
      if (r.ok) set(r.status)
    })
    .catch(() => {
      // an older daemon, or none: no mic button work until it answers
    })
    .finally(() => (loading = null))
  return loading
}

/** null until the daemon answers. */
export function useVoice(): VoiceStatus | null {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn)
      if (!status) void refreshVoice()
      return () => subs.delete(fn)
    },
    () => status,
  )
}

async function post(action: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(`/api/voice/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    const r = (await res.json()) as VoiceResponse
    if (!r.ok) return r.error
    set(r.status)
    return null
  } catch {
    return 'Junior’s server didn’t answer. Restart it if it was just updated.'
  }
}

export const useVoiceModel = (model: VoiceModelId) => post('model', { model })
export const setVoiceOn = (on: boolean) => post('enabled', { on })
export const cancelVoiceDownload = () => post('cancel')
export const removeVoiceModel = (model: VoiceModelId) => post('remove', { model })
export const warmVoice = () => void fetch('/api/voice/warm', { method: 'POST' }).catch(() => {})

// ---- recording

export type Recording = {
  /** Stop listening; resolves with everything you said, settled. Empty when nothing was. */
  stop: () => Promise<string>
  /** Stop listening and throw the audio away. */
  cancel: () => void
}

export class MicError extends Error {}

/** One pass through the daemon: a live guess or a settled phrase. */
const transcribeLive: LiveTranscribe = async (pcm, { partial, context }) => {
  let r: VoiceTranscribeResponse
  try {
    const res = await fetch(`/api/voice/transcribe${partial ? '?partial=1' : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', ...(context ? { 'x-voice-context': encodeURIComponent(context) } : {}) },
      body: pcm,
    })
    r = (await res.json()) as VoiceTranscribeResponse
  } catch {
    throw new Error('Junior’s server didn’t answer.')
  }
  if (!r.ok) throw new Error(r.error)
  return { text: r.text, skipped: r.skipped }
}

export type RecordingHooks = {
  /** Loudness 0–1, a few times a second, for the button's ring. */
  onLevel?: (level: number) => void
  /** Live text while you talk (core/voice/live.ts): the settled words and the guess after them. */
  onUpdate?: (final: string, guess: string) => void
  /** The recording hit its cap. */
  onLimit?: () => void
  /** A phrase failed to settle (its guess stands in). */
  onError?: (message: string) => void
}

/** Start listening; words come through `onUpdate` while you talk. */
export async function startRecording(hooks: RecordingHooks = {}): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError('This browser can’t use the microphone here.')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (err) {
    const name = (err as { name?: string }).name
    throw new MicError(
      name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Junior can’t use the microphone. Allow it in System Settings → Privacy & Security → Microphone.'
        : name === 'NotFoundError'
          ? 'No microphone found.'
          : 'The microphone didn’t start.',
    )
  }
  warmVoice()
  const ctx = new AudioContext()
  const src = ctx.createMediaStreamSource(stream)
  // ScriptProcessor: deprecated, but it needs no worklet file, and works the same in every browser we run in.
  const proc = ctx.createScriptProcessor(4096, 1, 1)
  const live = new LiveDictation({
    rate: ctx.sampleRate,
    transcribe: transcribeLive,
    onUpdate: (f, g) => hooks.onUpdate?.(f, g),
    onError: (m) => hooks.onError?.(m),
  })
  let samples = 0
  let ended = false
  proc.onaudioprocess = (e) => {
    if (ended) return
    const d = new Float32Array(e.inputBuffer.getChannelData(0))
    live.push(d)
    samples += d.length
    if (hooks.onLevel) {
      let sum = 0
      for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i]
      hooks.onLevel(Math.min(1, Math.sqrt(sum / (d.length / 4)) * 6))
    }
    if (samples / ctx.sampleRate >= VOICE_MAX_SECONDS) hooks.onLimit?.()
  }
  src.connect(proc)
  proc.connect(ctx.destination)
  const ticker = setInterval(() => live.tick(), 250)

  const end = () => {
    if (ended) return
    ended = true
    clearInterval(ticker)
    proc.disconnect()
    src.disconnect()
    for (const t of stream.getTracks()) t.stop()
    void ctx.close()
  }
  return {
    cancel: end,
    stop: async () => {
      end()
      return live.finish()
    },
  }
}
