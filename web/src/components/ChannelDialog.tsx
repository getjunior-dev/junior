/**
 * The channel form (.docs/v0.20.md decision 6): the one small form besides
 * talking to Junior. Name, instructions, files, an optional repo, and the
 * agent and model its chat, tasks and threads run on (ChannelAgentSelect); Create
 * makes the channel, Continue in chat makes it, opens its page and starts a
 * "Set up #slug" task there asking Junior to finish setting it up (routines
 * live there, not here). The same dialog edits a channel: prefilled, files managed on the
 * channel page.
 */
import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Channel, Project, ProjectsResponse } from '../../../shared/protocol.js'
import { SWATCHES } from '../../../core/junior/persona.js'
import { fileSize } from '../attachments.js'
import { createChannel, updateChannel, uploadFile } from '../channels.js'
import { usePersona } from '../junior.js'
import { useReturnFocus } from '../ui/returnFocus.js'
import { agentValue, ChannelAgentSelect, parseAgentValue } from './ChannelAgentSelect.js'
import { Select, SelectItem } from '../ui/Select.js'

type Picked = { key: string; name: string; bytes: number; uploadId?: string; error?: string }

export function ChannelDialog({
  open,
  onClose,
  editing,
  onCreated,
  onContinue,
}: {
  open: boolean
  onClose: () => void
  /** edit this channel instead of making one */
  editing?: Channel | null
  /** made: open it */
  onCreated: (c: Channel) => void
  /** made, and hand the rest to Junior in a setup task in the channel */
  onContinue: (c: Channel) => void
}) {
  const persona = usePersona()
  const [title, setTitle] = useState('')
  const [instructions, setInstructions] = useState('')
  const [project, setProject] = useState('')
  const [color, setColor] = useState('')
  const [agent, setAgent] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [files, setFiles] = useState<Picked[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const returnFocus = useReturnFocus(open)

  // Each time it opens: a clean draft, or the channel as it is.
  useEffect(() => {
    if (!open) return
    setTitle(editing?.title ?? '')
    setInstructions(editing?.instructions ?? '')
    setProject(editing?.project ?? '')
    setColor(editing?.color ?? '')
    setAgent(agentValue(editing?.provider, editing?.model))
    setFiles([])
    setError(null)
    setBusy(false)
    void fetch('/api/projects')
      .then((r) => r.json() as Promise<ProjectsResponse>)
      .then((b) => {
        if (b.ok) setProjects(b.projects)
      })
      .catch(() => {})
  }, [open, editing])

  const add = (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`
      setFiles((xs) => [...xs, { key, name: f.name || 'file', bytes: f.size }])
      void uploadFile(f).then((r) => setFiles((xs) => xs.map((x) => (x.key === key ? (r.ok ? { ...x, uploadId: r.id } : { ...x, error: r.error }) : x))))
    }
  }
  const uploading = files.some((f) => !f.uploadId && !f.error)

  const save = async (then: 'open' | 'chat') => {
    if (!title.trim()) {
      setError('Name the channel.')
      return
    }
    setBusy(true)
    setError(null)
    const { provider, model } = parseAgentValue(agent)
    const r = editing
      ? await updateChannel(editing.slug, { title, instructions, project, color, provider, model })
      : await createChannel({
          title,
          instructions,
          ...(project ? { project } : {}),
          ...(color ? { color } : {}),
          ...(provider !== 'claude' ? { provider } : {}),
          ...(model ? { model } : {}),
          files: files.flatMap((f) => (f.uploadId ? [f.uploadId] : [])),
        })
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    onClose()
    if (then === 'chat') onContinue(r.channel)
    else onCreated(r.channel)
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="projOverlay" />
        <Dialog.Content className="uiDialog chanDialog" aria-describedby={undefined} onCloseAutoFocus={returnFocus}>
          <Dialog.Title asChild>
            <h3>{editing ? `Edit #${editing.slug}` : 'New channel'}</h3>
          </Dialog.Title>
          <label htmlFor="ch-name">Name</label>
          <input id="ch-name" value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Billing, On-call, Docs site" autoFocus />
          <label id="ch-color-l">Colour</label>
          {/* The channel's # takes it, and so does Junior's face in the channel's chat. */}
          <RadioGroup.Root className="chSwatches" aria-labelledby="ch-color-l" value={color || 'none'} onValueChange={(v) => setColor(v === 'none' ? '' : v)} orientation="horizontal">
            <RadioGroup.Item value="none" className="chSw none" title="No colour" aria-label="No colour">
              #
            </RadioGroup.Item>
            {SWATCHES.map(([label, hex]) => (
              <RadioGroup.Item key={hex} value={hex} className="chSw" title={label} aria-label={label} style={{ color: hex }}>
                #
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
          <label htmlFor="ch-inst">Instructions</label>
          <textarea
            id="ch-inst"
            className="chInst"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save('open')
            }}
            placeholder={`What this channel is for, and how ${persona.name} should work in it.`}
            rows={6}
          />
          {!editing && (
            <>
              <label>Files</label>
              <div
                className={`chDrop${drag ? ' on' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDrag(true)
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrag(false)
                  if (e.dataTransfer.files.length) add(e.dataTransfer.files)
                }}
              >
                <button type="button" className="chPick" onClick={() => picker.current?.click()}>
                  <Paperclip size={14} aria-hidden="true" />
                  Drop files or pick them
                </button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) add(e.target.files)
                    e.target.value = ''
                  }}
                />
                {files.length > 0 && (
                  <ul className="chFiles">
                    {files.map((f) => (
                      <li key={f.key} className={f.error ? 'err' : ''}>
                        <span className="chFileName">{f.name}</span>
                        <span className="chFileMeta">{f.error ? f.error : f.uploadId ? fileSize(f.bytes) : 'uploading…'}</span>
                        <button type="button" className="chFileX" aria-label={`Remove ${f.name}`} onClick={() => setFiles((xs) => xs.filter((x) => x.key !== f.key))}>
                          <X size={12} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
          <label htmlFor="ch-repo">
            Repo <span className="hint">· optional, where its tasks run</span>
          </label>
          <Select id="ch-repo" className="chRepo" aria-label="Repo" value={project} onValueChange={setProject}>
            <SelectItem value="">No repo (the default project)</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </Select>
          <label htmlFor="ch-agent">
            Agent and model <span className="hint">· its chat, tasks and threads run on it</span>
          </label>
          <ChannelAgentSelect value={agent} onChange={setAgent} />
          {editing && (editing.provider ?? 'claude') !== parseAgentValue(agent).provider && (
            <p className="chAgentHint">New tasks run on the new agent; tasks already started keep the one they began on.</p>
          )}
          {error && <p className="chErr">{error}</p>}
          <div className="row">
            <Dialog.Close asChild>
              <button type="button" className="cancel">
                Cancel
              </button>
            </Dialog.Close>
            {!editing && (
              <button type="button" className="cancel" disabled={busy || uploading} onClick={() => void save('chat')}>
                Continue in chat
              </button>
            )}
            <button type="button" className="go" disabled={busy || uploading} onClick={() => void save('open')}>
              {editing ? 'Save' : 'Create'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
