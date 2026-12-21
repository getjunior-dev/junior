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
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE, toPcm16 } from '../../core/voice/models.js'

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
  /** Stop listening and get the text. Empty when nothing was said. */
  stop: () => Promise<string>
  /** Stop listening and throw the audio away. */
  cancel: () => void
}

export class MicError extends Error {}

/**
 * Start listening. `onLevel` gets the loudness (0–1) a few times a second
 * for the button's ring; `onLimit` fires when the recording hits its cap.
 */
export async function startRecording(onLevel?: (level: number) => void, onLimit?: () => void): Promise<Recording> {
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
  const chunks: Float32Array[] = []
  let samples = 0
  let ended = false
  proc.onaudioprocess = (e) => {
    if (ended) return
    const d = e.inputBuffer.getChannelData(0)
    chunks.push(new Float32Array(d))
    samples += d.length
    if (onLevel) {
      let sum = 0
      for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i]
      onLevel(Math.min(1, Math.sqrt(sum / (d.length / 4)) * 6))
    }
    if (samples / ctx.sampleRate >= VOICE_MAX_SECONDS) onLimit?.()
  }
  src.connect(proc)
  proc.connect(ctx.destination)

  const end = () => {
    if (ended) return
    ended = true
    proc.disconnect()
    src.disconnect()
    for (const t of stream.getTracks()) t.stop()
    void ctx.close()
  }
  return {
    cancel: end,
    stop: async () => {
      const rate = ctx.sampleRate
      end()
      const pcm = toPcm16(chunks, rate)
      if (pcm.byteLength < VOICE_SAMPLE_RATE * 2 * 0.3) return '' // a tap, not a sentence
      let r: VoiceTranscribeResponse
      try {
        const res = await fetch('/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm })
        r = (await res.json()) as VoiceTranscribeResponse
      } catch {
        throw new Error('Junior’s server didn’t answer.')
      }
      if (!r.ok) throw new Error(r.error)
      return r.text
    },
  }
}
