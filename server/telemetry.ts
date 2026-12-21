/**
 * Anonymous usage telemetry (TELEMETRY.md), daemon-wide. The daemon is the
 * only sender: Junior.app, the web UI, the phone and the mini chat all tell it
 * what happened and it decides. What may be sent is fixed by
 * core/telemetry/events.ts; this file adds the install id, the switches and
 * the local log of everything that went out.
 *
 * ~/.junior/telemetry.json  { id, enabled, lastVersion, activeDay }
 * ~/.junior/telemetry.log   one JSON line per event sent, newest last
 *
 * The PostHog project key comes from the release build (desktop/scripts/build.mjs
 * writes <pkg>/telemetry.json from POSTHOG_PROJECT_KEY) or JUNIOR_POSTHOG_KEY.
 * A build without one sends nothing.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PostHog } from 'posthog-node'
import type { TelemetryState } from '../shared/protocol.js'
import { clean, decide, localDay, type EventProps, type TelemetryEvent } from '../core/telemetry/events.js'
import { BUILD, VERSION } from './config.js'
import { JUNIOR_DIR, pkgDir } from './state.js'
import { log } from './log.js'

const FILE = path.join(JUNIOR_DIR, 'telemetry.json')
export const TELEMETRY_LOG = path.join(JUNIOR_DIR, 'telemetry.log')
const LOG_MAX = 512 * 1024
const DEFAULT_HOST = 'https://us.i.posthog.com'
export const TELEMETRY_DOC = 'https://github.com/getjunior-dev/junior/blob/main/TELEMETRY.md'

interface Stored {
  id: string
  enabled: boolean
  lastVersion?: string
  activeDay?: string
  /** firsts already counted (a source connected, a provider), kept here and never sent */
  once?: string[]
}

interface ProjectKey {
  key: string
  host: string
}

function projectKey(): ProjectKey | null {
  const env = process.env.JUNIOR_POSTHOG_KEY?.trim()
  if (env) return { key: env, host: process.env.JUNIOR_POSTHOG_HOST?.trim() || DEFAULT_HOST }
  const dir = pkgDir()
  if (!dir) return null
  try {
    const v = JSON.parse(readFileSync(path.join(dir, 'telemetry.json'), 'utf8')) as Partial<ProjectKey>
    return typeof v.key === 'string' && v.key.startsWith('phc_') ? { key: v.key, host: v.host || DEFAULT_HOST } : null
  } catch {
    return null
  }
}

const KEY = projectKey()
let stored: Stored | null = null
let client: PostHog | null = null

async function load(): Promise<Stored> {
  if (stored) return stored
  try {
    const v = JSON.parse(await readFile(FILE, 'utf8')) as Partial<Stored>
    if (typeof v.id === 'string' && v.id) {
      stored = { ...v, id: v.id, enabled: v.enabled !== false }
      return stored
    }
  } catch {
    // first run, or a file someone broke: start fresh
  }
  stored = { id: randomUUID(), enabled: true }
  await save()
  return stored
}

async function save(): Promise<void> {
  if (!stored) return
  await mkdir(JUNIOR_DIR, { recursive: true })
  const tmp = `${FILE}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(stored, null, 2) + '\n')
  await rename(tmp, FILE)
}

function verdict(s: Stored) {
  return decide(process.env, BUILD, !!KEY, s.enabled)
}

/** Off for a reason that isn't the user's switch (env, CI, a checkout, no key): don't even touch the file. */
const blocked = () => !decide(process.env, BUILD, !!KEY, true).sending

function ph(): PostHog | null {
  if (!KEY) return null
  client ??= new PostHog(KEY.key, { host: KEY.host, flushAt: 20, flushInterval: 30_000, disableGeoip: true })
  return client
}

async function writeLog(line: object): Promise<void> {
  try {
    const st = await stat(TELEMETRY_LOG).catch(() => null)
    if (st && st.size > LOG_MAX) await rename(TELEMETRY_LOG, `${TELEMETRY_LOG}.1`)
    await appendFile(TELEMETRY_LOG, JSON.stringify(line) + '\n')
  } catch {
    // the log is for the user to read; failing to write it never stops Junior
  }
}

async function send(event: TelemetryEvent, props: Record<string, unknown>): Promise<void> {
  if (blocked()) return
  const s = await load()
  if (!verdict(s).sending) return
  const allowed = clean(event, props)
  const c = ph()
  if (!allowed || !c) return
  const properties = {
    ...allowed,
    app_version: VERSION,
    channel: BUILD.channel,
    os: 'macos',
    os_version: os.release(),
    arch: process.arch,
    // anonymous: no person profile; the client sends no location and the
    // project discards IPs (TELEMETRY.md)
    $process_person_profile: false,
  }
  c.capture({ distinctId: s.id, event, properties })
  await writeLog({ at: new Date().toISOString(), event, properties: { ...allowed, app_version: VERSION } })
}

/** Send one event, if telemetry is on. Never throws, never waits on the network. */
export function track<E extends TelemetryEvent>(event: E, props: EventProps<E> = {} as EventProps<E>): void {
  send(event, props as Record<string, unknown>).catch((err) => log('warn', 'telemetry', 'send failed', { err: String(err) }))
}

/**
 * Send `event` the first time `key` is seen on this Mac, never again: a
 * source or provider connecting, not every probe that finds it. The key
 * stays in telemetry.json; only the event and its props go out.
 */
export function trackOnce<E extends TelemetryEvent>(key: string, event: E, props: EventProps<E> = {} as EventProps<E>): void {
  if (blocked()) return
  void (async () => {
    const s = await load()
    if (!verdict(s).sending || s.once?.includes(key)) return
    s.once = [...(s.once ?? []), key]
    await save()
    track(event, props)
  })().catch(() => {})
}

/** Someone used Junior today: at most one app_active per local day. */
export function markActive(surface: 'app' | 'web' | 'phone' | 'mini'): void {
  if (blocked()) return
  void (async () => {
    const s = await load()
    if (!verdict(s).sending) return
    const day = localDay(new Date())
    if (s.activeDay === day) return
    s.activeDay = day
    await save()
    track('app_active', { surface })
  })().catch(() => {})
}

/** At boot: app_installed on a new install id, app_updated when the version moved. */
export async function telemetryBoot(): Promise<void> {
  if (blocked()) return
  try {
    const fresh = !(await stat(FILE).catch(() => null))
    const s = await load()
    if (!verdict(s).sending) return
    if (fresh) track('app_installed')
    else if (s.lastVersion && s.lastVersion !== VERSION) track('app_updated', { from: s.lastVersion, to: VERSION })
    if (s.lastVersion !== VERSION) {
      s.lastVersion = VERSION
      await save()
    }
  } catch (err) {
    log('warn', 'telemetry', 'boot failed', { err: String(err) })
  }
}

export async function telemetryState(): Promise<TelemetryState> {
  const s = await load()
  const v = verdict(s)
  return {
    enabled: s.enabled,
    sending: v.sending,
    reason: v.sending ? null : v.reason,
    installId: s.id,
    log: TELEMETRY_LOG,
    doc: TELEMETRY_DOC,
  }
}

/** The user's switch. Turning it off sends nothing about being turned off. */
export async function setTelemetryEnabled(enabled: boolean): Promise<TelemetryState> {
  const s = await load()
  s.enabled = enabled
  await save()
  log('info', 'telemetry', enabled ? 'turned on' : 'turned off')
  return telemetryState()
}

/** The newest events sent, newest first, for Settings → Privacy. */
export async function recentTelemetry(limit = 200): Promise<string[]> {
  const text = await readFile(TELEMETRY_LOG, 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).slice(-limit).reverse()
}

/** Flush what is queued, for at most `ms`, before the daemon exits. */
export async function telemetryShutdown(ms = 1500): Promise<void> {
  if (!client) return
  await Promise.race([client.shutdown().catch(() => {}), new Promise((r) => setTimeout(r, ms))])
}
