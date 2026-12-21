import { isVoiceModelId, voiceHint, VOICE_MAX_BYTES } from '../../core/voice/models.js'
import type { VoiceResponse, VoiceStatus, VoiceTranscribeResponse } from '../../shared/protocol.js'
import { listChannels } from '../channels.js'
import { errText } from '../errors.js'
import { userFirstName } from '../junior-ops.js'
import { log } from '../log.js'
import { sameOrigin } from '../remote.js'
import { cancelVoiceDownload, removeVoiceModel, setVoiceEnabled, transcribe, useVoiceModel, voiceStatus, warmVoice } from '../voice.js'
import type { WorkspaceRuntime } from '../workspace/runtime.js'
import type { ScopedCtx } from './ctx.js'
import { readJsonBody } from './http-util.js'
import { track } from '../telemetry.js'

/**
 * Voice typing (server/voice.ts). Daemon-wide state, but scoped routes: the
 * transcription's hint is this workspace's names.
 *
 *   GET  /api/voice                 status
 *   POST /api/voice/model {model}   turn on with this model (downloads it)
 *   POST /api/voice/enabled {on}    on / off, keeping the model
 *   POST /api/voice/cancel          stop a download
 *   POST /api/voice/remove {model}  delete a downloaded model
 *   POST /api/voice/warm            load the engine ahead of a recording
 *   POST /api/voice/transcribe      raw 16 kHz mono s16le PCM → text; ?partial=1 for a live guess
 *                                   (skipped while busy), x-voice-context: the text before it
 *
 * Changing the setup is local only (it downloads hundreds of MB to this Mac);
 * a paired phone can record and transcribe.
 */
export async function voiceRoutes({ req, url, json, rt, access }: ScopedCtx): Promise<boolean> {
  if (!url.pathname.startsWith('/api/voice')) return false
  const reply = (status: number, body: VoiceResponse) => json(status, body)
  if (url.pathname === '/api/voice' && req.method === 'GET') {
    reply(200, { ok: true, status: await voiceStatus() })
    return true
  }
  if (req.method !== 'POST') return false
  if (!sameOrigin(req, access)) {
    json(403, { ok: false, error: 'cross-origin requests are not accepted' })
    return true
  }
  const action = url.pathname.slice('/api/voice/'.length)

  if (action === 'transcribe') {
    let body: VoiceTranscribeResponse
    try {
      const pcm = await readRaw(req, VOICE_MAX_BYTES + 1024)
      if (pcm.length < 3200) body = { ok: true, text: '', ms: 0 } // under 0.1 s: nothing said
      else {
        const hint = await hintFor(rt).catch(() => '')
        const context = decodeURIComponent(String(req.headers['x-voice-context'] ?? '')).slice(-300)
        const partial = url.searchParams.get('partial') === '1'
        body = { ok: true, ...(await transcribe(pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm, hint, { partial, context })) }
        if (!partial) track('feature_used', { name: 'voice' })
      }
    } catch (err) {
      log('warn', 'voice', 'transcribe failed', { err: errText(err) })
      body = { ok: false, error: errText(err) }
    }
    json(body.ok ? 200 : 400, body)
    return true
  }
  if (action === 'warm') {
    void warmVoice()
    reply(200, { ok: true, status: await voiceStatus() })
    return true
  }

  let status: VoiceStatus
  try {
    if (access !== 'local') throw new Error('set up voice typing on the Mac')
    const raw = (await readJsonBody(req, 10_000).catch(() => null)) as Record<string, unknown> | null
    if (action === 'model') {
      if (!isVoiceModelId(raw?.model)) throw new Error('unknown voice model')
      status = await useVoiceModel(raw.model)
    } else if (action === 'enabled') {
      status = await setVoiceEnabled(raw?.on === true)
    } else if (action === 'cancel') {
      status = await cancelVoiceDownload()
    } else if (action === 'remove') {
      if (!isVoiceModelId(raw?.model)) throw new Error('unknown voice model')
      status = await removeVoiceModel(raw.model)
    } else return false
  } catch (err) {
    reply(400, { ok: false, error: errText(err) })
    return true
  }
  reply(200, { ok: true, status })
  return true
}

/** The names this workspace is likely to hear: the agent, you, projects and repos, channels. */
async function hintFor(rt: WorkspaceRuntime): Promise<string> {
  const projects = await rt.store.projects.list()
  const channels = await listChannels(rt).catch(() => [])
  const repoNames = projects.flatMap((p) => (p.repo ? [p.repo.split('/').pop()] : []))
  return voiceHint([
    rt.persona.name,
    'Junior',
    await userFirstName(),
    ...projects.map((p) => p.name),
    ...repoNames,
    ...channels.map((c) => c.title),
    'PR',
  ])
}

function readRaw(req: import('node:http').IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    req.on('data', (c: Buffer) => {
      if (done) return
      size += c.length
      if (size > limit) {
        done = true
        reject(new Error('the recording is too long (3 minutes at most)'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!done) resolve(Buffer.concat(chunks))
    })
    req.on('error', (e) => {
      if (!done) reject(e)
    })
  })
}
