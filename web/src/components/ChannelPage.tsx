/**
 * A channel's page (`#/channel/<slug>`, .docs/v0.20.md decision 6): a
 * standing context Junior works in. The homepage is for work: the box on top
 * starts a task in it, then its tasks by state. The side panel holds what
 * Junior knows there: instructions, files, the notes it keeps and the spot
 * where routines will live (Phase 5: set up by asking Junior).
 */
import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronRight, FileText, PanelRight, Paperclip, Pencil, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { taskGroups, type Thread, type ThreadState } from '../../../core/junior/threads.js'
import type { Channel, Project, ProjectsResponse, SessionSummary } from '../../../shared/protocol.js'
import { fileSize } from '../attachments.js'
import { addChannelFiles, removeChannelFile, uploadFile, useChannels } from '../channels.js'
import { draftStore, useChannelDraft } from '../drafts.js'
import { relTime } from '../itemUi.js'
import { usePersona } from '../junior.js'
import { useNeeding } from '../needing.js'
import type { CreateStep } from '../../../shared/protocol.js'
import { ChatComposer, type NewSession } from './ChatComposer.js'
import { Markdown } from './Markdown.js'
import { STATE_WORDS } from './ThreadCards.js'

const GROUPS: readonly [key: 'you' | 'working' | 'blocked' | 'ready' | 'doneToday', label: string, state: ThreadState][] = [
  ['you', 'Needs you', 'you'],
  ['working', 'Working', 'working'],
  ['blocked', 'Blocked', 'blocked'],
  ['ready', 'Ready to review', 'ready'],
  ['doneToday', 'Done today', 'done'],
]

export function ChannelPage({
  slug,
  sessions,
  onNavigate,
  onEdit,
  onCreate,
  createError,
  createStep,
}: {
  slug: string
  sessions: readonly SessionSummary[]
  onNavigate: (hash: string) => void
  onEdit: (c: Channel) => void
  onCreate: (draftId: string, s: NewSession) => void
  createError: { draftId: string; message: string } | null
  createStep: { draftId: string; step: CreateStep } | null
}) {
  const persona = usePersona()
  const { channels, error } = useChannels()
  const channel = channels?.find((c) => c.slug === slug) ?? null
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    void fetch('/api/projects')
      .then((r) => r.json() as Promise<ProjectsResponse>)
      .then((b) => {
        if (b.ok) setProjects(b.projects)
      })
      .catch(() => {})
  }, [])
  const project = channel?.project ? projects.find((p) => p.id === channel.project) : undefined

  const needing = useNeeding()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const groups = useMemo(() => taskGroups(sessions.filter((s) => s.channel === slug), needing, now), [sessions, slug, needing, now])
  const total = GROUPS.reduce((n, [k]) => n + groups[k].length, 0)
  const [side, setSide] = useSidePanel(slug)

  if (!channels) return <div className="page chanPage">{error ? <p className="msg error">{error}</p> : null}</div>
  if (!channel)
    return (
      <div className="page chanPage">
        <div className="inner">
          <p className="chanGone">There is no #{slug} channel. It may have been removed from the channels folder.</p>
        </div>
      </div>
    )

  const setupOnly = total === 1 && [...groups.you, ...groups.working].some((t) => t.title === setupTitle(slug))

  return (
    <div className="chanLayout">
      <div className="page chanPage">
        <div className="inner">
          <div className="pageHead chanHead">
            <div>
              <h1 className="display md">
                <span className="chanHash">#</span>
                {channel.title}
              </h1>
              <p className="sub chanSub">
                <span className="mono">#{channel.slug}</span>
                {project ? (
                  <>
                    {' · runs in '}
                    <span className="mono">{project.name}</span>
                  </>
                ) : (
                  ' · runs in the default project'
                )}
              </p>
            </div>
            <button
              type="button"
              className={`iconBtn chanSideToggle${side ? ' on' : ''}`}
              aria-pressed={side}
              aria-label={side ? 'Hide the side panel' : 'Show the side panel'}
              title={side ? 'Hide the side panel' : 'Show instructions, files and notes'}
              onClick={() => setSide(!side)}
            >
              <PanelRight size={15} aria-hidden="true" />
            </button>
          </div>

          {channel.errors?.length ? (
            <div className="notice chanErrs">
              <b>channel.md</b> has {channel.errors.length === 1 ? 'a problem' : 'problems'}: {channel.errors.join('; ')}
            </div>
          ) : null}

          <ChannelComposer slug={slug} cwd={project?.path} who={persona.name} title={channel.title} onCreate={onCreate} createError={createError} createStep={createStep} />

          <section className="chanSec" aria-label="Tasks">
            <h2 className="chanH">
              Tasks <span className="chanN">{total}</span>
            </h2>
            {total === 0 && <p className="chanEmpty">No tasks here yet. Start one above, or ask {persona.name} in its chat.</p>}
            {setupOnly && <p className="chanEmpty chanSetup">{persona.name} is setting this up. Answer its questions in the task below.</p>}
            {GROUPS.map(([key, label, state]) =>
              groups[key].length ? <TaskList key={key} label={label} state={state} rows={groups[key]} onOpen={(id) => onNavigate(id)} /> : null,
            )}
          </section>
        </div>
      </div>
      {side && <ChannelSide channel={channel} who={persona.name} onEdit={() => onEdit(channel)} onClose={() => setSide(false)} />}
    </div>
  )
}

/** The title of the task that sets a new channel up ("Continue in chat" in the form). */
export function setupTitle(slug: string): string {
  return `Set up #${slug}`
}

/** Open or hidden, per channel; open until hidden once. */
function useSidePanel(slug: string): [boolean, (open: boolean) => void] {
  const key = `junior.chanSide.${slug}`
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== '0'
    } catch {
      return true
    }
  })
  const set = (o: boolean) => {
    setOpen(o)
    try {
      localStorage.setItem(key, o ? '1' : '0')
    } catch {
      /* private mode: open/hidden lasts the visit */
    }
  }
  return [open, set]
}

/** The side panel: what Junior knows in this channel (instructions, files, its notes) and its routines. */
function ChannelSide({ channel, who, onEdit, onClose }: { channel: Channel; who: string; onEdit: () => void; onClose: () => void }) {
  return (
    <aside className="chanSide" aria-label="About this channel">
      <div className="csHead">
        <span className="t">About</span>
        <button type="button" className="btn sm chanEdit" onClick={onEdit}>
          <Pencil size={12} aria-hidden="true" /> Edit
        </button>
        <button type="button" className="iconBtn" title="Hide the side panel" aria-label="Hide the side panel" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="chanSideBody">
        <section className="chanSec" aria-label="Instructions">
          <h2 className="chanH">Instructions</h2>
          <Instructions text={channel.instructions} path={channel.path} who={who} />
        </section>

        <section className="chanSec" aria-label="Files">
          <h2 className="chanH">
            Files <span className="chanN">{channel.files.length}</span>
          </h2>
          <Files channel={channel} who={who} />
        </section>

        <section className="chanSec" aria-label="Notes">
          <h2 className="chanH">Notes</h2>
          {channel.notes.trim() ? (
            <div className="chanNotes">
              <Markdown text={channel.notes.replace(/^# .*\n+/, '')} />
            </div>
          ) : (
            <p className="chanEmpty">{who} keeps notes here as it works in this channel: conventions, gotchas, where things live.</p>
          )}
        </section>

        {/* Phase 5 builds routines; until then this spot says where they come from. */}
        <section className="chanSec chanRoutines" aria-label="Routines">
          <h2 className="chanH">Routines</h2>
          <p className="chanEmpty">Routines are set up by asking {who}: tell it what to check and when, and it runs here on that schedule. Coming soon.</p>
        </section>
      </div>
    </aside>
  )
}

/** The page's box: a task in this channel, the same composer a new tab has. */
function ChannelComposer({
  slug,
  cwd,
  who,
  title,
  onCreate,
  createError,
  createStep,
}: {
  slug: string
  cwd?: string
  who: string
  title: string
  onCreate: (draftId: string, s: NewSession) => void
  createError: { draftId: string; message: string } | null
  createStep: { draftId: string; step: CreateStep } | null
}) {
  const draft = useChannelDraft(slug, cwd)
  if (!draft) return null
  return (
    <div className="chanCompose">
      <ChatComposer
        key={draft.id}
        placeholder={`Hand ${who} a task in ${title}…`}
        draft={draft}
        onChange={(patch) => draftStore.update(draft.id, patch)}
        onCreate={(s) => onCreate(draft.id, { ...s, channel: slug })}
        error={createError?.draftId === draft.id ? createError : null}
        step={createStep?.draftId === draft.id ? createStep.step : null}
      />
    </div>
  )
}

function TaskList({ label, state, rows, onOpen }: { label: string; state: ThreadState; rows: readonly Thread[]; onOpen: (id: string) => void }) {
  return (
    <div className={`chanGroup ${state}`}>
      <div className="chanGroupH">
        {label} <span className="chanN">{rows.length}</span>
      </div>
      {rows.map((t) => (
        <button key={t.id} type="button" className="chanTask" onClick={() => onOpen(t.id)} title={`${t.title} · ${STATE_WORDS[t.state]}`}>
          <span className={`chanDot ${t.state}`} aria-hidden="true" />
          <span className="chanTaskT">
            <span className="chanTaskTitle">{t.title}</span>
            {t.blockedOn && <span className="chanWhy">{t.blockedOn}</span>}
          </span>
          <span className="chanAgo">{relTime(t.doneAt ?? t.updatedAt)}</span>
        </button>
      ))}
    </div>
  )
}

/** The instructions, folded to a preview; the whole text opens in place. */
function Instructions({ text, path, who }: { text: string; path: string; who: string }) {
  const [open, setOpen] = useState(false)
  if (!text.trim()) return <p className="chanEmpty">None yet. Edit the channel, or ask {who} to write them.</p>
  const long = text.split('\n').length > 8 || text.length > 600
  return (
    <Collapsible.Root open={open || !long} onOpenChange={setOpen}>
      <div className={`chanInst${!open && long ? ' folded' : ''}`}>
        <Markdown text={text} />
      </div>
      {long && (
        <Collapsible.Trigger asChild>
          <button type="button" className="chanMore">
            <ChevronRight size={12} className={`tsChev${open ? ' open' : ''}`} aria-hidden="true" />
            {open ? 'Show less' : 'Show all'}
          </button>
        </Collapsible.Trigger>
      )}
      <p className="chanPath mono" title={path}>
        <FileText size={11} aria-hidden="true" /> channel.md
      </p>
    </Collapsible.Root>
  )
}

/** The channel's files: drop or pick to add, × to take one off. */
function Files({ channel, who }: { channel: Channel; who: string }) {
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const add = async (list: FileList | File[]) => {
    const fs = Array.from(list)
    if (!fs.length) return
    setErr(null)
    setBusy((n) => n + fs.length)
    const ids: string[] = []
    for (const f of fs) {
      const r = await uploadFile(f)
      if (r.ok) ids.push(r.id)
      else setErr(r.error)
    }
    if (ids.length) {
      const r = await addChannelFiles(channel.slug, ids)
      if (!r.ok) setErr(r.error)
    }
    setBusy((n) => n - fs.length)
  }
  return (
    <div
      className={`chanFiles${drag ? ' on' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void add(e.dataTransfer.files)
      }}
    >
      {channel.files.length === 0 && <p className="chanEmpty">No files. {who} lists them to every task here and reads one when it needs it.</p>}
      {channel.files.map((f) => (
        <div key={f.name} className="chanFile">
          <FileText size={12} className="chanFileIcon" aria-hidden="true" />
          <span className="chanFileName" title={f.path}>
            {f.name}
          </span>
          <span className="chanFileMeta">{fileSize(f.bytes)}</span>
          <button
            type="button"
            className="chanFileX"
            aria-label={`Remove ${f.name}`}
            title="Remove from this channel"
            onClick={() => void removeChannelFile(channel.slug, f.name).then((r) => !r.ok && setErr(r.error))}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className="chanAdd" onClick={() => picker.current?.click()} disabled={busy > 0}>
        <Paperclip size={13} aria-hidden="true" />
        {busy > 0 ? 'Adding…' : 'Add files, or drop them here'}
      </button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void add(e.target.files)
          e.target.value = ''
        }}
      />
      {err && <p className="chErr">{err}</p>}
    </div>
  )
}
