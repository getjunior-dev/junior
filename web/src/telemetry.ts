/**
 * Anonymous usage telemetry (TELEMETRY.md), as the page sees it. The daemon
 * is the only sender: the page reports the few things only it sees (opened
 * today, a tour step, a feature) and the daemon decides whether they go out.
 */
import type { TelemetryResponse, TelemetryState } from '../../shared/protocol.js'
import { isDesktop } from './desktop.js'

const post = (path: string, body: unknown) =>
  fetch(`/api/telemetry/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Someone opened Junior: the daemon counts at most one a day. */
export function pingActive(): void {
  void post('active', { surface: isDesktop ? 'app' : 'web' }).catch(() => {})
}

export function reportOnboardingStep(step: 'meet' | 'team' | 'setup' | 'done'): void {
  void post('event', { event: 'onboarding_step', props: { step } }).catch(() => {})
}

export async function readTelemetry(): Promise<{ state: TelemetryState; recent: string[] } | null> {
  try {
    const r = (await (await fetch('/api/telemetry')).json()) as TelemetryResponse
    return r.ok ? { state: r.state, recent: r.recent ?? [] } : null
  } catch {
    return null // an older daemon
  }
}

export async function setTelemetryOn(on: boolean): Promise<TelemetryState | string> {
  try {
    const r = (await (await post('enabled', { on })).json()) as TelemetryResponse
    return r.ok ? r.state : r.error
  } catch (err) {
    return String(err)
  }
}
