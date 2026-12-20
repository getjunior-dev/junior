/**
 * A channel (`#/channel/<slug>`, .docs/v0.20.md decision 6), like Claude
 * Duet's channels: a chat with Junior about one topic, with that channel's
 * instructions, files and notes loaded. It is Junior's DM again, per channel
 * (core/junior/dms.ts): it talks and hands real work to tasks, which land in
 * the channel and report back to its chat.
 *
 * Before the first message the page is this start view: the channel's name
 * and the box. After it, the page is the channel's chat (App.tsx), and the
 * side panel here is its About tab (ChatSide): the channel's tasks, then
 * what Junior knows there.
 */
import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronRight, FileText, Paperclip, Pencil, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { taskGroups, type Thread, type ThreadState } from '../../../core/junior/threads.js'
import type { Channel, CreateStep, Project, ProjectsResponse } from '../../../shared/protocol.js'
import { fileSize } from '../attachments.js'
import { addChannelFiles, removeChannelFile, uploadFile, useChannels } from '../channels.js'
import { draftStore, useChannelDraft } from '../drafts.js'
import { useSessions } from '../hooks.js'
import { relTime } from '../itemUi.js'
import { usePersona } from '../junior.js'
import { useNeeding } from '../needing.js'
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

/** The project a channel runs in, once /api/projects answers. */
function useChannelProject(channel: Channel | null): Project | undefined {
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    void fetch('/api/projects')
      .then((r) => r.json() as Promise<ProjectsResponse>)
      .then((b) => {
        if (b.ok) setProjects(b.projects)
      })
      .catch(() => {})
  }, [])
  return channel?.project ? projects.find((p) => p.id === channel.project) : undefined
}

/** "#billing · runs in api" */
export function ChannelSub({ channel }: { channel: Channel }) {
  const project = useChannelProject(channel)
  return (
    <>
      <span className="mono">#{channel.slug}</span>
      {project ? (
        <>
          {' · runs in '}
          <span className="mono">{project.name}</span>
        </>
      ) : (
        ' · runs in the default project'
      )}
    </>
  )
}

/** A channel before its first message: its name, the box, and the side panel. */
export function ChannelPage({
  slug,
  onEdit,
  onCreate,
  onNavigate,
  createError,
  createStep,
}: {
  slug: string
  onEdit: (c: Channel) => void
  onCreate: (draftId: string, s: NewSession, dm: true) => void
  onNavigate: (hash: string) => void
  createError: { draftId: string; message: string } | null
  createStep: { draftId: string; step: CreateStep } | null
}) {
  const persona = usePersona()
  const { channels, error } = useChannels()
  const channel = channels?.find((c) => c.slug === slug) ?? null
  const project = useChannelProject(channel)
  const draft = useChannelDraft(slug, project?.path)

  if (!channels) return <div className="page chanPage">{error ? <p className="msg error">{error}</p> : null}</div>
  if (!channel)
    return (
      <div className="page chanPage">
        <div className="inner">
          <p className="chanGone">There is no #{slug} channel. It may have been removed from the channels folder.</p>
        </div>
      </div>
    )

  return (
    <div className="chanLayout">
      <div className="chanStart">
        <div className="chanStartHead">
          <h1 className="display md">
            <span className="chanHash">#</span>
            {channel.title}
          </h1>
          <p className="sub chanSub">
            <ChannelSub channel={channel} />
          </p>
          {channel.errors?.length ? (
            <div className="notice chanErrs">
              <b>channel.md</b> has {channel.errors.length === 1 ? 'a problem' : 'problems'}: {channel.errors.join('; ')}
            </div>
          ) : null}
        </div>
        {draft && (
          <ChatComposer
            key={draft.id}
            placeholder={`Message ${persona.name} in #${channel.slug}…`}
            draft={draft}
            onChange={(patch) => draftStore.update(draft.id, patch)}
            onCreate={(s) => onCreate(draft.id, { ...s, title: `#${channel.slug}`, channel: slug }, true)}
            error={createError?.draftId === draft.id ? createError : null}
            step={createStep?.draftId === draft.id ? createStep.step : null}
          />
        )}
        <p className="chanEmpty chanHint">
          This is your chat with {persona.name} about {channel.title}. It knows the instructions and files on the right, and hands real work to tasks that report back here.
        </p>
      </div>
      <ChannelSide channel={channel} onEdit={() => onEdit(channel)} onNavigate={onNavigate} />
    </div>
  )
}

/**
 * The side panel: the channel's tasks by state, then what Junior knows there
 * (instructions, files, its notes) and its routines. `onClose` when it can be hidden.
 */
export function ChannelSide({ channel, onEdit, onNavigate, onClose }: { channel: Channel; onEdit: () => void; onNavigate: (hash: string) => void; onClose?: () => void }) {
  const who = usePersona().name
  const sessions = useSessions()
  const needing = useNeeding()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const groups = useMemo(() => taskGroups(sessions.filter((s) => s.channel === channel.slug), needing, now), [sessions, channel.slug, needing, now])
  const total = GROUPS.reduce((n, [k]) => n + groups[k].length, 0)
  return (
    <aside className="chanSide" aria-label={`About #${channel.slug}`}>
      <div className="csHead">
        <span className="t">About</span>
        <button type="button" className="btn sm chanEdit" onClick={onEdit}>
          <Pencil size={12} aria-hidden="true" /> Edit
        </button>
        {onClose && (
          <button type="button" className="iconBtn" title="Hide the sidebar (⌘⌥B)" aria-label="Hide the sidebar" onClick={onClose}>
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="chanSideBody">
        <section className="chanSec" aria-label="Tasks">
          <h2 className="chanH">
            Tasks <span className="chanN">{total}</span>
          </h2>
          {total === 0 && <p className="chanEmpty">None yet. Ask {who} in this chat; it hands real work to tasks, and they show here.</p>}
          {GROUPS.map(([key, label, state]) =>
            groups[key].length ? <TaskList key={key} label={label} state={state} rows={groups[key]} onOpen={(id) => onNavigate(id)} /> : null,
          )}
        </section>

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

/** A channel's chat's About tab (App.tsx puts it where ChatSide would be). */
export function ChannelChatSide({ slug, onEdit, onNavigate, onClose }: { slug: string; onEdit: (c: Channel) => void; onNavigate: (hash: string) => void; onClose: () => void }) {
  const channel = useChannels().channels?.find((c) => c.slug === slug)
  if (!channel) return null
  return <ChannelSide channel={channel} onEdit={() => onEdit(channel)} onNavigate={onNavigate} onClose={onClose} />
}

/** A channel's chat opens with its About tab showing, once; after that the sidebar is the user's to hide. */
export function useChannelSideOnce(sessionId: string | undefined, open: (id: string) => void): void {
  useEffect(() => {
    if (!sessionId) return
    const key = `junior.chanSideSeen.${sessionId}`
    try {
      if (localStorage.getItem(key)) return
      localStorage.setItem(key, '1')
    } catch {
      return
    }
    open(sessionId)
  }, [sessionId, open])
}
