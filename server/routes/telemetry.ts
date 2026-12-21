import type { TelemetryResponse } from '../../shared/protocol.js'
import { errText } from '../errors.js'
import { sameOrigin } from '../remote.js'
import { markActive, recentTelemetry, setTelemetryEnabled, telemetryState, track } from '../telemetry.js'
import type { ScopedCtx } from './ctx.js'
import { readJsonBody } from './http-util.js'

/** The events a page may report; everything else the daemon sees for itself. */
const PAGE_EVENTS = new Set(['onboarding_step', 'feature_used'])

/**
 * Anonymous usage telemetry (server/telemetry.ts, TELEMETRY.md). Daemon-wide.
 *
 *   GET  /api/telemetry            state + the newest events sent
 *   POST /api/telemetry/enabled    {on}: the user's switch, this Mac only
 *   POST /api/telemetry/active     {surface}: a page opened today
 *   POST /api/telemetry/event      {event, props}: onboarding steps, features used
 */
export async function telemetryRoutes({ req, url, json, access }: ScopedCtx): Promise<boolean> {
  if (!url.pathname.startsWith('/api/telemetry')) return false
  const reply = (status: number, body: TelemetryResponse) => json(status, body)
  if (url.pathname === '/api/telemetry' && req.method === 'GET') {
    reply(200, { ok: true, state: await telemetryState(), recent: await recentTelemetry() })
    return true
  }
  if (req.method !== 'POST') return false
  if (!sameOrigin(req, access)) {
    json(403, { ok: false, error: 'cross-origin requests are not accepted' })
    return true
  }
  const action = url.pathname.slice('/api/telemetry/'.length)
  const raw = (await readJsonBody(req, 10_000).catch(() => null)) as Record<string, unknown> | null
  try {
    if (action === 'enabled') {
      if (access !== 'local') throw new Error('change this on the Mac')
      reply(200, { ok: true, state: await setTelemetryEnabled(raw?.on === true) })
      return true
    }
    if (action === 'active') {
      const surface = access !== 'local' ? 'phone' : raw?.surface === 'app' || raw?.surface === 'mini' ? raw.surface : 'web'
      markActive(surface)
      json(204, null)
      return true
    }
    if (action === 'event') {
      const event = typeof raw?.event === 'string' ? raw.event : ''
      if (!PAGE_EVENTS.has(event)) throw new Error('unknown event')
      const props = raw?.props && typeof raw.props === 'object' ? (raw.props as Record<string, string>) : {}
      track(event as 'onboarding_step' | 'feature_used', props)
      json(204, null)
      return true
    }
  } catch (err) {
    reply(400, { ok: false, error: errText(err) })
    return true
  }
  return false
}
