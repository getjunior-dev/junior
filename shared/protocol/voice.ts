/**
 * Voice typing (.docs/voice-typing.md): GET /api/voice and the answers of its
 * POSTs. The recording itself goes up as raw 16 kHz mono 16-bit PCM to
 * POST /api/voice/transcribe and comes back as VoiceTranscribeResponse.
 */
import type { VoiceModelId } from '../../core/voice/models.js'

export type { VoiceModelId }

export type VoiceStatus = {
  /** Voice typing is on (Settings → Voice). */
  enabled: boolean
  /** The model in use, or the one that will be when it's turned on. */
  model: VoiceModelId
  /** Models downloaded to this Mac. */
  installed: VoiceModelId[]
  /** A recording would be heard now: on, the model is here, the engine runs on this machine. */
  ready: boolean
  /** A model on its way down, or the last download's failure. */
  download: { model: VoiceModelId; received: number; total: number; error?: string } | null
  /** Why voice typing can't run on this machine (an old macOS, a broken install). */
  unsupported?: string
}

export type VoiceResponse = { ok: true; status: VoiceStatus } | { ok: false; error: string }

/** `skipped`: a live guess the daemon had no time for (it was busy with another pass). */
export type VoiceTranscribeResponse = { ok: true; text: string; ms: number; skipped?: boolean } | { ok: false; error: string }
