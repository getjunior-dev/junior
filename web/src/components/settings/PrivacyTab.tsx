import * as Switch from '@radix-ui/react-switch'
import { useEffect, useState } from 'react'
import type { TelemetryState } from '../../../../shared/protocol.js'
import { readTelemetry, setTelemetryOn } from '../../telemetry.js'
import { Loading, Row, Section } from './shared.js'

const WHY: Record<NonNullable<TelemetryState['reason']>, string> = {
  env: 'Off: JUNIOR_TELEMETRY=0 or DO_NOT_TRACK=1 is set on this Mac.',
  ci: 'Off: running in CI.',
  dev: 'Off: a source checkout never sends.',
  'no-key': 'Off: this build has no project key, so it sends nothing.',
  user: 'Off. Nothing is sent.',
}

/** One line of the local log, read for a person: when, what, with what. */
function lineOf(raw: string): { at: string; event: string; props: string } {
  try {
    const v = JSON.parse(raw) as { at: string; event: string; properties?: Record<string, string> }
    const props = Object.entries(v.properties ?? {})
      .map(([k, val]) => `${k}=${val}`)
      .join(' ')
    return { at: new Date(v.at).toLocaleString(), event: v.event, props }
  } catch {
    return { at: '', event: raw, props: '' }
  }
}

/**
 * Settings → Privacy (TELEMETRY.md): the anonymous usage switch, and every
 * event this Mac has sent, read from the local log, so nobody has to take
 * the doc's word for it.
 */
export function PrivacyTab() {
  const [data, setData] = useState<{ state: TelemetryState; recent: string[] } | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void readTelemetry().then(setData)
  }, [])
  if (data === undefined) return <Loading />
  if (data === null) return <div className="msg">This Junior is older than anonymous usage. Update it to see this page.</div>
  const { state, recent } = data

  const toggle = async (on: boolean) => {
    const r = await setTelemetryOn(on)
    if (typeof r === 'string') setError(r)
    else {
      setError(null)
      setData({ state: r, recent })
    }
  }

  return (
    <>
      <Section
        title="Anonymous usage"
        hint={
          <>
            Junior sends anonymous usage counts, never your code or messages: installs, days used, and which features get used. No prompts, file paths, repo names or IP addresses.{' '}
            <a href={state.doc} target="_blank" rel="noreferrer">
              See the full list
            </a>
            .
          </>
        }
      >
        <Row label="Share anonymous usage" hint={state.sending ? 'On. Thank you: it shows what to build next.' : WHY[state.reason ?? 'user']}>
          <Switch.Root className="uiSwitch" checked={state.enabled} onCheckedChange={(on) => void toggle(on)} aria-label="Share anonymous usage">
            <Switch.Thumb className="uiSwitchThumb" />
          </Switch.Root>
        </Row>
        <Row label="Install id" hint="Random, made on this Mac. Not tied to your account or your Mac.">
          <code className="privacyId">{state.installId}</code>
        </Row>
        {error && <div className="msg error">{error}</div>}
      </Section>

      <Section title="What was sent" hint={<>Every event this Mac sent, newest first. The full log is in <code>{state.log}</code>.</>}>
        {recent.length === 0 ? (
          <div className="msg">Nothing sent yet.</div>
        ) : (
          <ol className="privacyLog">
            {recent.map((raw, i) => {
              const l = lineOf(raw)
              return (
                <li key={i}>
                  <span className="privacyAt">{l.at}</span>
                  <span className="privacyEvent">{l.event}</span>
                  <span className="privacyProps">{l.props}</span>
                </li>
              )
            })}
          </ol>
        )}
      </Section>
    </>
  )
}
