/**
 * Voice typing (.docs/voice-typing.md), daemon-wide: the downloaded speech
 * model and the whisper.cpp engine that turns a recording into text. One
 * engine for every surface: the web UI, the mini chat and a paired phone all
 * record where you are and post the audio here, so the speech never leaves
 * this Mac.
 *
 * Files: `<JUNIOR_HOME>/voice/voice.json` ({ enabled, model }) and the models
 * under `<JUNIOR_HOME>/voice/models/`. The engine loads on first use and
 * lets go after a while unused, so an idle daemon doesn't hold the model.
 */
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  DEFAULT_VOICE_MODEL,
  VOICE_MODELS,
  cleanTranscript,
  isVoiceModelId,
  voiceModel,
  voiceModelUrl,
  type VoiceModelId,
} from '../core/voice/models.js'
import type { VoiceStatus } from '../shared/protocol.js'
import { errText } from './errors.js'
import { log } from './log.js'
import { JUNIOR_DIR } from './state.js'

const VOICE_DIR = path.join(JUNIOR_DIR, 'voice')
const MODELS_DIR = path.join(VOICE_DIR, 'models')
const CONFIG = path.join(VOICE_DIR, 'voice.json')
/** Let go of the model after this long without a recording. */
const IDLE_MS = 15 * 60_000

type Config = { enabled: boolean; model: VoiceModelId }

type Download = { model: VoiceModelId; received: number; total: number; error?: string; abort?: AbortController }

type WhisperCtx = {
  transcribeData: (pcm: ArrayBuffer, opts: Record<string, unknown>) => { promise: Promise<{ result: string }> }
  release: () => Promise<void>
}

let download: Download | null = null
let engine: { model: VoiceModelId; ctx: Promise<WhisperCtx> } | null = null
let idleTimer: NodeJS.Timeout | null = null
/** One recording at a time: whisper.cpp's context isn't re-entrant. */
let queue: Promise<unknown> = Promise.resolve()
/** Why the engine can't load on this machine, once we've found out. */
let engineError: string | null = null

const modelPath = (id: VoiceModelId) => path.join(MODELS_DIR, voiceModel(id).file)

async function readConfig(): Promise<Config> {
  try {
    const raw = JSON.parse(await fs.readFile(CONFIG, 'utf8')) as Partial<Config>
    return { enabled: raw.enabled === true, model: isVoiceModelId(raw.model) ? raw.model : DEFAULT_VOICE_MODEL }
  } catch {
    return { enabled: false, model: DEFAULT_VOICE_MODEL }
  }
}

async function writeConfig(c: Config) {
  await fs.mkdir(VOICE_DIR, { recursive: true })
  await fs.writeFile(CONFIG, JSON.stringify(c, null, 2) + '\n')
}

async function installed(): Promise<VoiceModelId[]> {
  const out: VoiceModelId[] = []
  for (const m of VOICE_MODELS) {
    try {
      if ((await fs.stat(modelPath(m.id))).size === m.bytes) out.push(m.id)
    } catch {
      // not downloaded
    }
  }
  return out
}

/** What Settings and every mic button read. `ready` = a recording would be heard. */
export async function voiceStatus(): Promise<VoiceStatus> {
  const cfg = await readConfig()
  const have = await installed()
  const unsupported = unsupportedReason()
  return {
    enabled: cfg.enabled,
    model: cfg.model,
    installed: have,
    ready: cfg.enabled && have.includes(cfg.model) && !unsupported && !engineError,
    download: download ? { model: download.model, received: download.received, total: download.total, error: download.error } : null,
    unsupported: unsupported ?? engineError ?? undefined,
  }
}

/** The engine ships for macOS 15+ on Apple Silicon and Intel, and Windows/Linux x64/arm64. */
function unsupportedReason(): string | null {
  if (process.platform === 'darwin') {
    const major = Number(os.release().split('.')[0])
    // Darwin 24 = macOS 15.
    if (major && major < 24) return 'Voice typing needs macOS 15 or later.'
  }
  return null
}

/**
 * Turn voice typing on with a model: download it if it isn't here (in the
 * background; voiceStatus reports progress), then it's the one in use.
 */
export async function useVoiceModel(id: VoiceModelId): Promise<VoiceStatus> {
  const unsupported = unsupportedReason()
  if (unsupported) throw new Error(unsupported)
  const cfg = await readConfig()
  await writeConfig({ enabled: true, model: id })
  if (cfg.model !== id) await dropEngine()
  if (!(await installed()).includes(id) && download?.model !== id) {
    download?.abort?.abort()
    void fetchModel(id)
  }
  return voiceStatus()
}

export async function setVoiceEnabled(enabled: boolean): Promise<VoiceStatus> {
  const cfg = await readConfig()
  await writeConfig({ ...cfg, enabled })
  if (!enabled) {
    download?.abort?.abort()
    await dropEngine()
  } else if (!(await installed()).includes(cfg.model) && !download) {
    void fetchModel(cfg.model)
  }
  return voiceStatus()
}

export async function cancelVoiceDownload(): Promise<VoiceStatus> {
  download?.abort?.abort()
  download = null
  return voiceStatus()
}

/** Delete a downloaded model. The one in use can go too; voice typing then waits for a download. */
export async function removeVoiceModel(id: VoiceModelId): Promise<VoiceStatus> {
  if (engine?.model === id) await dropEngine()
  await fs.rm(modelPath(id), { force: true })
  await fs.rm(modelPath(id) + '.part', { force: true })
  const cfg = await readConfig()
  if (cfg.model === id && cfg.enabled) await writeConfig({ ...cfg, enabled: false })
  return voiceStatus()
}

async function fetchModel(id: VoiceModelId) {
  const m = voiceModel(id)
  const abort = new AbortController()
  const d: Download = { model: id, received: 0, total: m.bytes, abort }
  download = d
  const part = modelPath(id) + '.part'
  try {
    await fs.mkdir(MODELS_DIR, { recursive: true })
    log('info', 'voice', 'downloading model', { model: id, bytes: m.bytes })
    const res = await fetch(voiceModelUrl(m), { signal: abort.signal, redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`)
    const hash = createHash('sha256')
    const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>)
    body.on('data', (chunk: Buffer) => {
      d.received += chunk.length
      hash.update(chunk)
    })
    await pipeline(body, createWriteStream(part))
    if (d.received !== m.bytes || hash.digest('hex') !== m.sha256) throw new Error('the download was damaged — try again')
    await fs.rename(part, modelPath(id))
    log('info', 'voice', 'model ready', { model: id })
    if (download === d) download = null
    // Warm the engine so the first recording doesn't wait for the model to load.
    const cfg = await readConfig()
    if (cfg.enabled && cfg.model === id) void loadEngine(id).catch(() => {})
  } catch (err) {
    await fs.rm(part, { force: true }).catch(() => {})
    if (abort.signal.aborted) {
      if (download === d) download = null
      return
    }
    log('warn', 'voice', 'model download failed', { model: id, err: errText(err) })
    d.error = errText(err)
    d.abort = undefined
  }
}

function loadEngine(id: VoiceModelId): Promise<WhisperCtx> {
  if (engine?.model === id) return engine.ctx
  const ctx = (async () => {
    let mod: { initWhisper: (o: { filePath: string; useGpu?: boolean }) => Promise<WhisperCtx> }
    try {
      mod = (await import('@fugood/whisper.node')) as unknown as typeof mod
    } catch (err) {
      engineError = 'The voice engine is missing from this install.'
      log('error', 'voice', 'engine failed to load', { err: errText(err) })
      throw new Error(engineError)
    }
    const t = Date.now()
    const c = await mod.initWhisper({ filePath: modelPath(id), useGpu: true })
    log('info', 'voice', 'engine loaded', { model: id, ms: Date.now() - t })
    return c
  })()
  engine = { model: id, ctx }
  ctx.catch(() => {
    if (engine?.ctx === ctx) engine = null
  })
  return ctx
}

async function dropEngine() {
  const e = engine
  engine = null
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  if (e) await e.ctx.then((c) => c.release()).catch(() => {})
}

function touchIdle() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => void dropEngine(), IDLE_MS)
  idleTimer.unref()
}

/** Warm the engine ahead of a recording (the mic was pressed): loading can take seconds the first time. */
export async function warmVoice(): Promise<void> {
  const cfg = await readConfig()
  if (!cfg.enabled || !existsSync(modelPath(cfg.model))) return
  touchIdle()
  await loadEngine(cfg.model).catch(() => {})
}

/**
 * After the daemon starts, load the engine once in the background. The first
 * load by a new node binary compiles the GPU shaders (~17 s on an M-series
 * Mac; ~150 ms once macOS has cached them), and that must not land on your
 * first recording after an update. It lets go after the idle wait as usual.
 */
export function warmVoiceAtBoot(delayMs = 30_000) {
  setTimeout(() => void warmVoice().catch(() => {}), delayMs).unref()
}

/** A pass is running: a guess that arrives now is skipped, not queued. */
let busy = 0

/**
 * A recording (16 kHz mono 16-bit PCM) to text. `hint` is Whisper's prompt:
 * the names Junior expects (core/voice/models.ts voiceHint). Live typing
 * (core/voice/live.ts) sends `partial` guesses while you talk, skipped when
 * a pass is already running, and `context`, the settled text before this
 * phrase, so a phrase reads on from the last.
 */
export function transcribe(
  pcm: Buffer,
  hint: string,
  o: { partial?: boolean; context?: string } = {},
): Promise<{ text: string; ms: number; skipped?: boolean }> {
  if (o.partial && busy) return Promise.resolve({ text: '', ms: 0, skipped: true })
  busy++
  const run = queue.then(async () => {
    const cfg = await readConfig()
    if (!cfg.enabled) throw new Error('Voice typing is off. Turn it on in Settings → Voice.')
    if (!existsSync(modelPath(cfg.model))) throw new Error('The voice model is still downloading.')
    touchIdle()
    const ctx = await loadEngine(cfg.model)
    const t = Date.now()
    const ab = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer
    const prompt = [hint, o.context?.trim()].filter(Boolean).join(' ')
    const { result } = await ctx.transcribeData(ab, {
      language: 'en',
      temperature: 0,
      ...(prompt ? { prompt } : {}),
    }).promise
    const ms = Date.now() - t
    if (!o.partial) log('info', 'voice', 'transcribed', { model: cfg.model, seconds: +(pcm.length / 32_000).toFixed(1), ms })
    return { text: cleanTranscript(result), ms }
  })
  queue = run.catch(() => {})
  return run.finally(() => {
    busy--
  })
}
