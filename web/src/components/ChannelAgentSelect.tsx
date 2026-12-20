/**
 * The channel form's agent and model: one select, grouped by agent (Claude,
 * then each other agent connected in this workspace: ChatGPT models through
 * Codex, Gemini, Grok Build). Each group opens with the agent's own default,
 * then its models as the agent lists them. The channel's chat and every task
 * and thread in it run on what is picked here.
 *
 * The value is `provider:model` ('' = Claude, its default model), split back
 * by `parseAgentValue`. An agent that isn't connected is not offered: the
 * hint below points to Settings → Providers.
 */
import type { ModelOption, ProviderId } from '../../../shared/protocol.js'
import { PROVIDER_IDS } from '../../../shared/protocol.js'
import { useWorkspaceId, useWorkspaces } from '../hooks.js'
import { useProviderModels } from '../models.js'
import { openSettings } from '../settings.js'
import { Select, SelectGroup, SelectItem, SelectLabel, SelectSeparator } from '../ui/Select.js'
import { PROVIDER_LABEL, PROVIDER_VENDOR } from './ProviderIcon.js'

export const agentValue = (provider: ProviderId | undefined, model: string | undefined): string =>
  !provider || provider === 'claude' ? (model ? `claude:${model}` : '') : `${provider}:${model ?? ''}`

export function parseAgentValue(v: string): { provider: ProviderId; model: string } {
  if (!v) return { provider: 'claude', model: '' }
  const i = v.indexOf(':')
  const p = v.slice(0, i) as ProviderId
  return { provider: PROVIDER_IDS.includes(p) ? p : 'claude', model: v.slice(i + 1) }
}

/** One agent's group: its default, then its models. Its own component so each runs its own models hook. */
function AgentGroup({ provider, current }: { provider: ProviderId; current: string }) {
  const { pickable, status } = useProviderModels(provider, current || undefined)
  // Claude lists its own "Default" row: that row is the agent's default here, not a second one.
  const ownDefault = pickable.find((m) => m.id === 'default')
  const listed = pickable.filter((m) => m !== ownDefault)
  const models: ModelOption[] = current && !listed.some((m) => m.id === current) ? [...listed, { id: current, name: current, description: '', efforts: [] }] : listed
  const group = provider === 'codex' ? 'ChatGPT · Codex' : PROVIDER_LABEL[provider]
  // Each row says its agent too: the closed select shows the picked row alone.
  const name = provider === 'codex' ? 'ChatGPT' : PROVIDER_LABEL[provider]
  return (
    <SelectGroup>
      <SelectLabel>
        {group} <span className="chAgentVendor">{PROVIDER_VENDOR[provider]}</span>
      </SelectLabel>
      <SelectItem value={agentValue(provider, undefined)} description={status === 'loading' && !models.length ? 'loading models…' : status === 'error' && !models.length ? 'models unavailable: is it signed in?' : undefined}>
        {name} · {ownDefault?.name ?? 'default model'}
      </SelectItem>
      {models.map((m) => (
        <SelectItem key={m.id} value={agentValue(provider, m.id)}>
          {name} · {m.name}
        </SelectItem>
      ))}
    </SelectGroup>
  )
}

export function ChannelAgentSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const workspaces = useWorkspaces()
  const workspaceId = useWorkspaceId()
  const workspace = workspaces.find((w) => w.id === workspaceId)
  const picked = parseAgentValue(value)
  // Claude always; every other agent once it's connected here (and the channel's own, even if it was since disconnected).
  const agents = PROVIDER_IDS.filter((p) => p === 'claude' || p === picked.provider || workspace?.providers?.find((w) => w.id === p)?.connected)
  const others = PROVIDER_IDS.filter((p) => p !== 'claude' && !agents.includes(p))
  return (
    <>
      <Select id="ch-agent" className="chRepo" aria-label="Agent and model" value={value} onValueChange={onChange}>
        {agents.map((p, i) => (
          <div key={p}>
            {i > 0 && <SelectSeparator />}
            <AgentGroup provider={p} current={picked.provider === p ? picked.model : ''} />
          </div>
        ))}
      </Select>
      {others.length > 0 && (
        <p className="chAgentHint">
          {others.map((p) => (p === 'codex' ? 'ChatGPT' : PROVIDER_LABEL[p])).join(', ')}: install and sign in from{' '}
          <button type="button" className="linkBtn" onClick={() => openSettings('providers')}>
            Settings → Providers
          </button>
          , then pick their models here.
        </p>
      )}
    </>
  )
}
