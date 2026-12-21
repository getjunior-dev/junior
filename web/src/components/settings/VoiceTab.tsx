import * as Switch from '@radix-ui/react-switch'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { DEFAULT_VOICE_MODEL, VOICE_MODELS, type VoiceModel } from '../../../../core/voice/models.js'
import { cancelVoiceDownload, removeVoiceModel, setVoiceOn, useVoice, useVoiceModel } from '../../voice.js'
import { Loading, Row, Section } from './shared.js'

const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

/**
 * Settings → Voice (.docs/voice-typing.md): turn voice typing on, which
 * downloads a speech model to this Mac once, and pick how big a model.
 * Every Junior window on this Mac shares the setup.
 */
export function VoiceTab() {
  const v = useVoice()
  const [error, setError] = useState<string | null>(null)
  if (!v) return <Loading />

  const run = async (p: Promise<string | null>) => setError(await p)
  const dl = v.download
  const current = VOICE_MODELS.find((m) => m.id === v.model)!

  if (v.unsupported) {
    return (
      <Section title="Voice typing">
        <div className="msg">{v.unsupported}</div>
      </Section>
    )
  }

  return (
    <>
      <Section
        title="Voice typing"
        hint="Talk instead of typing, in every chat and the mini chat. Junior turns your voice into text on this Mac. The audio never leaves it."
      >
        <Row
          label="Turn on"
          hint={
            v.enabled && v.ready
              ? `On, with the ${current.label} model.`
              : v.enabled
                ? 'On once the model is downloaded.'
                : `Turning it on downloads the ${current.label} model (${mb(current.bytes)}), once.`
          }
        >
          <Switch.Root className="uiSwitch" checked={v.enabled} onCheckedChange={(on) => void run(setVoiceOn(on))} aria-label="Voice typing">
            <Switch.Thumb className="uiSwitchThumb" />
          </Switch.Root>
        </Row>
        {dl && <DownloadRow dl={dl} onCancel={() => void run(cancelVoiceDownload())} onRetry={() => void run(useVoiceModel(dl.model))} />}
        {error && <div className="msg error">{error}</div>}
      </Section>

      <Section title="Model" hint="Bigger models hear names and numbers better and take longer to answer. You can switch any time.">
        <div className="voiceModels">
          {VOICE_MODELS.map((m) => (
            <ModelRow
              key={m.id}
              m={m}
              inUse={v.enabled && v.model === m.id}
              picked={v.model === m.id}
              have={v.installed.includes(m.id)}
              downloading={dl?.model === m.id && !dl.error}
              onUse={() => void run(useVoiceModel(m.id))}
              onRemove={() => void run(removeVoiceModel(m.id))}
            />
          ))}
        </div>
      </Section>

      <Section title="How to talk to Junior">
        <ul className="voiceHow">
          <li>
            Click the mic next to Send, or press <kbd>⌥</kbd> <kbd>Space</kbd> in the box. Do it again to stop.
          </li>
          <li>
            In the mini chat: <kbd>⌥</kbd> <kbd>J</kbd>, then <kbd>⌥</kbd> <kbd>Space</kbd>.
          </li>
          <li>What you said lands in the box, not sent. Fix a word if you need to, then Enter. Esc while listening throws it away.</li>
        </ul>
      </Section>
    </>
  )
}

function DownloadRow({
  dl,
  onCancel,
  onRetry,
}: {
  dl: NonNullable<ReturnType<typeof useVoice>>['download'] & {}
  onCancel: () => void
  onRetry: () => void
}) {
  const m = VOICE_MODELS.find((x) => x.id === dl.model)!
  const pct = Math.floor((dl.received / dl.total) * 100)
  if (dl.error) {
    return (
      <div className="voiceDl">
        <div className="msg error">
          The {m.label} model didn’t download: {dl.error}
        </div>
        <button type="button" className="btn sm" onClick={onRetry}>
          Try again
        </button>
      </div>
    )
  }
  return (
    <div className="voiceDl" role="status" aria-live="polite">
      <div className="voiceDlText">
        Downloading the {m.label} model · {pct}% of {mb(dl.total)}
      </div>
      <div className="voiceBar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      <button type="button" className="btn sm ghost" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

function ModelRow({
  m,
  inUse,
  picked,
  have,
  downloading,
  onUse,
  onRemove,
}: {
  m: VoiceModel
  inUse: boolean
  picked: boolean
  have: boolean
  downloading: boolean
  onUse: () => void
  onRemove: () => void
}) {
  return (
    <div className="voiceModel" data-in-use={inUse || undefined}>
      <div className="lbl">
        <b>
          {m.label}
          {m.id === DEFAULT_VOICE_MODEL && <span className="voiceTag">recommended</span>}
        </b>
        <small>{m.note}</small>
      </div>
      <span className="voiceSize">{mb(m.bytes)}</span>
      <div className="voiceActs">
        {inUse && have ? (
          <span className="voiceInUse">
            <Check size={13} aria-hidden="true" />
            In use
          </span>
        ) : downloading ? (
          <span className="voiceInUse">Downloading…</span>
        ) : (
          <button type="button" className="btn sm" onClick={onUse}>
            {have ? 'Use' : picked ? 'Download' : 'Download and use'}
          </button>
        )}
        {have && !downloading && (
          <button type="button" className="btn sm ghost" onClick={onRemove} title={`Delete the ${m.label} model from this Mac`}>
            Remove
          </button>
        )}
      </div>
    </div>
  )
}
