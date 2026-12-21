import type { TelemetryState } from '../../shared/protocol.js'
import { bold, cyan, die, dim, green, tilde, yellow } from './ui.js'
import { serverPort } from './workspace.js'

const WHY: Record<NonNullable<TelemetryState['reason']>, string> = {
  env: 'JUNIOR_TELEMETRY=0 or DO_NOT_TRACK=1 is set',
  ci: 'running in CI',
  dev: 'a source checkout never sends',
  'no-key': 'this build has no project key',
  user: 'you turned it off',
}

async function viaServer(port: number, on: boolean | undefined): Promise<TelemetryState | null> {
  const res = await fetch(`http://localhost:${port}/api/telemetry${on === undefined ? '' : '/enabled'}`, on === undefined
    ? {}
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) })
  if (!res.headers.get('content-type')?.includes('json')) return null
  const r = (await res.json()) as { ok: boolean; state?: TelemetryState; error?: string }
  if (!r.ok || !r.state) die(r.error ?? 'could not reach telemetry')
  return r.state
}

/**
 * `junior telemetry [status|on|off]`. Through the running server when it's
 * up (it holds the setting in memory), else straight to the file.
 */
export async function telemetryCmd(sub: string | undefined) {
  if (sub !== undefined && sub !== 'status' && sub !== 'on' && sub !== 'off') {
    die(`telemetry takes status, on or off, e.g. ${cyan('junior telemetry off')}`)
  }
  const port = await serverPort()
  const on = sub === 'on' || sub === 'off' ? sub === 'on' : undefined
  // A server older than telemetry answers with the page, not JSON: use the file.
  const served = port ? await viaServer(port, on).catch(() => null) : null
  const mod = served ? null : await import('../telemetry.js')
  const state = served ?? (on === undefined ? await mod!.telemetryState() : await mod!.setTelemetryEnabled(on))
  const line = state.sending
    ? `${green('●')} ${bold('Anonymous usage: on')}`
    : `${yellow('○')} ${bold('Anonymous usage: off')} ${dim(`(${WHY[state.reason ?? 'user']})`)}`
  console.log(line)
  console.log(dim(`  sent under a random id, never your code or messages`))
  console.log(dim(`  what was sent: ${tilde(state.log)}`))
  console.log(dim(`  what is sent:  ${state.doc}`))
  if (state.sending) console.log(dim(`  turn it off:   ${cyan('junior telemetry off')}`))
}
