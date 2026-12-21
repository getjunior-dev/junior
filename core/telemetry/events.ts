/**
 * Anonymous usage telemetry: the whole list of what Junior may send.
 *
 * Every event and every property it may carry is named here, and each value
 * is an enum, a version or a bucket: never free text. `clean()` drops anything
 * else, so a prompt, a path, a repo name or an error message can't leave the
 * Mac even if a call site passes one by mistake. TELEMETRY.md is this file in
 * prose; change both together.
 */

export const PROVIDERS = ['claude', 'codex', 'gemini', 'grok', 'other'] as const
export const DURATIONS = ['<1m', '1-5m', '5-15m', '15-60m', '>1h'] as const

type Spec = readonly string[] | 'version' | 'model'

export const EVENTS = {
  // installs and active users
  app_installed: {},
  app_active: { surface: ['app', 'web', 'phone', 'mini'] },
  app_updated: { from: 'version', to: 'version' },
  // activation
  onboarding_step: { step: ['meet', 'team', 'setup', 'done'] },
  account_signed_up: {},
  provider_connected: { provider: PROVIDERS },
  source_connected: { kind: ['github', 'slack', 'linear', 'mcp'] },
  // core use
  thread_started: { started_by: ['user', 'junior', 'routine'], provider: PROVIDERS, model: 'model' },
  turn_finished: { outcome: ['done', 'error'], duration: DURATIONS, provider: PROVIDERS },
  message_sent: { where: ['dm', 'channel', 'thread', 'chat', 'mini'] },
  handoff: { kind: ['my_pr', 'review', 'other'] },
  // retention features
  routine_created: { mode: ['thread', 'scan'] },
  routine_enabled: { mode: ['thread', 'scan'] },
  routine_run: { outcome: ['reported', 'nothing_new', 'error'], mode: ['thread', 'scan'] },
  channel_created: {},
  feature_used: { name: ['voice', 'mini_chat', 'browser', 'ultracode'] },
} as const satisfies Record<string, Record<string, Spec>>

export type TelemetryEvent = keyof typeof EVENTS

type Value<S> = S extends readonly (infer V)[] ? V : string
export type EventProps<E extends TelemetryEvent> = { [K in keyof (typeof EVENTS)[E]]?: Value<(typeof EVENTS)[E][K]> }

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/
// Model ids from the public families only: a custom model's name stays home.
const MODEL_RE = /^(claude|gpt|o\d|gemini|grok|codex|composer|sonnet|opus|haiku|fable)[a-z0-9.\-]{0,40}$/i

/** The properties `event` may carry, nothing else; null for an unknown event. */
export function clean(event: string, props: Record<string, unknown> = {}): Record<string, string> | null {
  if (!Object.hasOwn(EVENTS, event)) return null
  const spec = EVENTS[event as TelemetryEvent] as Record<string, Spec>
  const out: Record<string, string> = {}
  for (const [key, allowed] of Object.entries(spec)) {
    const v = props[key]
    if (typeof v !== 'string') continue
    if (allowed === 'version') {
      if (VERSION_RE.test(v)) out[key] = v
    } else if (allowed === 'model') {
      out[key] = MODEL_RE.test(v) ? v.toLowerCase() : 'other'
    } else if (allowed.includes(v)) {
      out[key] = v
    }
  }
  return out
}

/** A run's length as one of five buckets, never the exact time. */
export function durationBucket(ms: number): (typeof DURATIONS)[number] {
  const m = ms / 60_000
  return m < 1 ? '<1m' : m < 5 ? '1-5m' : m < 15 ? '5-15m' : m < 60 ? '15-60m' : '>1h'
}

/** Junior's provider ids as the telemetry enum. */
export function providerOf(id: string | null | undefined): (typeof PROVIDERS)[number] {
  if (!id || id === 'claude') return 'claude'
  if (id === 'codex') return 'codex'
  if (id === 'gemini') return 'gemini'
  if (id === 'grok' || id === 'cursor') return 'grok'
  return 'other'
}

export type OffReason = 'env' | 'ci' | 'dev' | 'no-key' | 'user'

/**
 * Whether this daemon sends, and if not, why. Env wins over everything
 * (JUNIOR_TELEMETRY=0, DO_NOT_TRACK=1), then CI, then a checkout (dev data,
 * tests, the demo server) unless JUNIOR_TELEMETRY=1 asks for it, then a build
 * with no project key (a fork, a local build), then the user's own switch.
 */
export function decide(
  env: Record<string, string | undefined>,
  build: { surface: string },
  hasKey: boolean,
  userEnabled: boolean,
): { sending: true } | { sending: false; reason: OffReason } {
  const flag = env.JUNIOR_TELEMETRY?.trim().toLowerCase()
  if (flag === '0' || flag === 'false' || flag === 'off') return { sending: false, reason: 'env' }
  const dnt = env.DO_NOT_TRACK?.trim()
  if (dnt && dnt !== '0' && dnt.toLowerCase() !== 'false') return { sending: false, reason: 'env' }
  const forced = flag === '1' || flag === 'true' || flag === 'on'
  if (!forced && env.CI) return { sending: false, reason: 'ci' }
  if (!forced && build.surface === 'checkout') return { sending: false, reason: 'dev' }
  if (!hasKey) return { sending: false, reason: 'no-key' }
  if (!userEnabled) return { sending: false, reason: 'user' }
  return { sending: true }
}

/** Local day, YYYY-MM-DD, for the once-a-day active ping. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
