/**
 * A channel (`#/channel/<slug>`, .docs/v0.20.md decision 6), like Claude
 * Duet's channels: a chat with Junior about one topic, with that channel's
 * instructions, files and notes loaded. It is Junior's DM again, per channel
 * (core/junior/dms.ts): it talks and hands real work to tasks, which land in
 * the channel and report back to its chat.
 *
 * The page is always the channel's chat (App.tsx): opening a channel makes
 * its chat, empty, the first time. The side panel here is the chat's About
 * tab (where ChatSide would be): the channel's tasks, then what Junior knows
 * there.
 */
import * as Collapsible from '@radix-ui/react-collapsible'
import { ArrowUpRight, CalendarClock, ChevronRight, FileCode, FileImage, FileText, FolderGit2, ListChecks, NotebookPen, Paperclip, Pencil, Plus, ScrollText, X } from 'lucide-react'
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { taskGroups, type Thread, type ThreadState } from '../../../core/junior/threads.js'
import type { Channel, Job, Project, ProjectsResponse } from '../../../shared/protocol.js'
import { fileSize } from '../attachments.js'
import { addChannelFiles, removeChannelFile, uploadFile, useChannels } from '../channels.js'
import { store } from '../store.js'
import { useSessions } from '../hooks.js'
import { relTime } from '../itemUi.js'
import { usePersona } from '../junior.js'
import { useNeeding } from '../needing.js'
import { cronText } from '../jobUi.js'
import { useLiveJobs } from '../liveJobs.js'
import { Markdown } from './Markdown.js'
import { nextRunText } from './JobsPage.js'
import { STATE_WORDS } from './ThreadCards.js'
import { PROVIDER_LABEL, ProviderIcon } from './ProviderIcon.js'

/** "Gemini · gemini-2.5-pro": the agent a channel's tasks run on; null for Claude on its default. */
export function channelAgentText(channel: Pick<Channel, 'provider' | 'model'>): string | null {
  if (!channel.provider && !channel.model) return null
  const agent = channel.provider === 'codex' ? 'ChatGPT' : PROVIDER_LABEL[channel.provider ?? 'claude']
  return channel.model ? `${agent} · ${channel.model}` : agent
}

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
      {channelAgentText(channel) && (
        <>
          {' · on '}
          <span className="mono">{channelAgentText(channel)}</span>
        </>
      )}
    </>
  )
}

/** Channels whose chat this page already asked for, so a re-render can't ask twice. */
const asked = new Set<string>()

/** How long the page waits for the chat before it says something is wrong. */
const SLOW_MS = 5000

/**
 * A channel with no chat yet: the page asks for one (empty, nothing sent), and from then on
 * the channel's page is that chat (App.tsx). Until it arrives the page says so; if it doesn't
 * come within a few seconds, the page says why it might not have, with a retry.
 */
export function ChannelPage({ slug }: { slug: string }) {
  const { channels, error } = useChannels()
  const channel = channels?.find((c) => c.slug === slug) ?? null
  const [slow, setSlow] = useState(false)
  const ask = (s: string) => {
    asked.add(s)
    setSlow(false)
    store.send({ type: 'create_session', title: `#${s}`, cwd: '', dm: true, channel: s })
  }
  useEffect(() => {
    if (channel && !asked.has(channel.slug)) ask(channel.slug)
  }, [channel])
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(t)
  }, [slow])

  if (channels && !channel)
    return (
      <div className="page chanPage">
        <div className="inner">
          <p className="chanGone">There is no #{slug} channel. It may have been removed from the channels folder.</p>
        </div>
      </div>
    )
  if (!channel) return <div className="page chanPage">{error ? <p className="msg error">{error}</p> : null}</div>
  return (
    <div className="page chanPage">
      <div className="inner chanOpening">
        <ChannelIntro slug={slug} />
        {slow ? (
          <div className="chanStuck" role="alert">
            <p className="chanEmpty">
              This channel's chat hasn't opened. If Junior was just updated, its server may still run the old version: restart it, then try again.
            </p>
            <button type="button" className="btn sm" onClick={() => ask(channel.slug)}>
              Try again
            </button>
          </div>
        ) : (
          <p className="chanEmpty">Opening the chat…</p>
        )}
      </div>
    </div>
  )
}

/** The first line of a channel's instructions, as plain text: what the channel is for. */
function purposeOf(instructions: string): string {
  const line = instructions.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !l.startsWith('---')) ?? ''
  return line.replace(/^[-*>]\s+/, '').replace(/[`*_]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
}

/** What a new channel's chat offers to start with: one tap sends it. */
const STARTERS: readonly [label: string, text: (title: string) => string][] = [
  ['What do you know about this channel?', (t) => `What do you know about the ${t} channel so far? Read its instructions, files and notes, and tell me in a few lines.`],
  ['Help me sharpen its instructions', (t) => `Help me sharpen the ${t} channel's instructions. Read what is there, then ask me what is missing, one message, with a suggested answer for each.`],
  ['What could run here on a schedule?', (t) => `What could you check for me in ${t} on a schedule? Suggest two or three routines, each with when it runs and what it reports.`],
]

/**
 * The top of a channel's chat, like the first screen of a Slack channel: its mark in its colour,
 * its name and what it is for, a few facts, and (while the chat is empty) three ways to start.
 */
export function ChannelIntro({ slug, empty = false, onStart, onEdit }: { slug: string; empty?: boolean; onStart?: (text: string) => void; onEdit?: (c: Channel) => void }) {
  const who = usePersona().name
  const channel = useChannels().channels?.find((c) => c.slug === slug)
  const project = useChannelProject(channel ?? null)
  if (!channel) return null
  const purpose = purposeOf(channel.instructions)
  const tint = channel.color ? ({ '--chan': channel.color } as CSSProperties) : undefined
  return (
    <div className={`chanIntro${channel.color ? ' tinted' : ''}`} style={tint}>
      <div className="chanMark" aria-hidden="true">
        #
      </div>
      <h2 className="chanIntroTitle">{channel.title}</h2>
      {purpose ? (
        <p className="chanPurpose">{purpose}</p>
      ) : (
        <p className="chanPurpose none">
          No instructions yet.{' '}
          {onEdit && (
            <button type="button" className="chanLink" onClick={() => onEdit(channel)}>
              Write them
            </button>
          )}
        </p>
      )}
      <div className="chanFacts">
        <span className="chanFact mono">#{channel.slug}</span>
        <span className="chanFact">
          <FolderGit2 size={12} aria-hidden="true" />
          {project ? project.name : 'default project'}
        </span>
        {channelAgentText(channel) && (
          <span className="chanFact" title="Its chat, tasks and threads run on this agent">
            <ProviderIcon provider={channel.provider ?? 'claude'} size={12} />
            {channelAgentText(channel)}
          </span>
        )}
        {channel.files.length > 0 && (
          <span className="chanFact">
            <Paperclip size={12} aria-hidden="true" />
            {channel.files.length} {channel.files.length === 1 ? 'file' : 'files'}
          </span>
        )}
        {channel.created && (
          <span className="chanFact">
            <CalendarClock size={12} aria-hidden="true" />
            Made {shortDay(channel.created)}
          </span>
        )}
      </div>
      {empty && onStart && (
        <div className="chanStarters">
          <p className="chanStartersH">
            Ask {who} here. It reads this channel first, and hands real work to tasks that report back.
          </p>
          {STARTERS.map(([label, text]) => (
            <button key={label} type="button" className="chanStarter" onClick={() => onStart(text(channel.title))}>
              <span>{label}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The side panel (a channel chat's About tab): the channel's tasks, then what Junior knows
 * there, each a section with its own head (icon, name, count, one action) between hairlines.
 * An empty section is one short line or the one thing to do about it, never a paragraph.
 */
export function ChannelSide({ channel, onEdit, onNavigate, onAsk, onClose }: { channel: Channel; onEdit: () => void; onNavigate: (hash: string) => void; onAsk?: (text: string) => void; onClose?: () => void }) {
  const who = usePersona().name
  const project = useChannelProject(channel)
  const sessions = useSessions()
  const needing = useNeeding()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const groups = useMemo(() => taskGroups(sessions.filter((s) => s.channel === channel.slug), needing, now), [sessions, channel.slug, needing, now])
  const total = GROUPS.reduce((n, [k]) => n + groups[k].length, 0)
  const notes = useMemo(() => noteRows(channel.notes), [channel.notes])
  const jobs = useLiveJobs(true)
  const routines = useMemo(() => (jobs ?? []).filter((j) => j.channel === channel.slug), [jobs, channel.slug])
  const askRoutine = onAsk ? () => onAsk(ROUTINE_ASK(channel.slug)) : undefined
  const picker = useRef<HTMLInputElement>(null)
  return (
    <aside className="chanSide" aria-label={`About #${channel.slug}`}>
      <div className="csHead chanSideHead">
        <span className="chanSideName">
          <span className="chanHash" {...(channel.color ? { style: { color: channel.color } } : {})}>
            #
          </span>
          {channel.slug}
        </span>
        {project && (
          <span className="chanProj mono" title={`Tasks here run in ${project.name}`}>
            <FolderGit2 size={11} aria-hidden="true" />
            {project.name}
          </span>
        )}
        <span className="chanSideTools">
          <button type="button" className="iconBtn" title="Edit channel" aria-label="Edit channel" onClick={onEdit}>
            <Pencil size={14} aria-hidden="true" />
          </button>
          {onClose && (
            <button type="button" className="iconBtn" title="Hide the sidebar (⌘⌥B)" aria-label="Hide the sidebar" onClick={onClose}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      <div className="chanSideBody">
        <Section icon={<ListChecks size={14} />} title="Tasks" count={total}>
          {total === 0 ? (
            <p className="chanNone">No tasks yet. Work {who} hands off here shows up here.</p>
          ) : (
            GROUPS.map(([key, label, state]) => (groups[key].length ? <TaskList key={key} label={label} state={state} rows={groups[key]} onOpen={(id) => onNavigate(id)} /> : null))
          )}
        </Section>

        <Section icon={<ScrollText size={14} />} title="Instructions" action={channel.instructions.trim() ? { label: 'Edit', onClick: onEdit } : undefined}>
          {channel.instructions.trim() ? (
            <Instructions text={channel.instructions} />
          ) : (
            <button type="button" className="chanCta" onClick={onEdit}>
              <Plus size={13} aria-hidden="true" /> Write instructions
              <span className="chanCtaHint">what this channel is for, and how work here is done</span>
            </button>
          )}
        </Section>

        <Section icon={<Paperclip size={14} />} title="Files" count={channel.files.length} action={channel.files.length ? { label: 'Add', onClick: () => picker.current?.click() } : undefined}>
          <Files channel={channel} picker={picker} />
        </Section>

        <Section icon={<NotebookPen size={14} />} title="Notes" count={notes.rows.length || undefined}>
          {notes.rows.length ? (
            <ul className="chanNoteList">
              {notes.rows.map((n, i) => (
                <li key={i}>
                  <span className="chanNoteT">{inlineCode(n.text)}</span>
                  {n.day && <span className="chanNoteD mono">{n.day}</span>}
                </li>
              ))}
            </ul>
          ) : notes.raw ? (
            <div className="chanNotesMd">
              <Markdown text={notes.raw} />
            </div>
          ) : (
            <p className="chanNone">{who} writes down what it learns here.</p>
          )}
        </Section>

        <Section icon={<CalendarClock size={14} />} title="Routines" count={routines.length || undefined} action={routines.length && askRoutine ? { label: 'Ask', onClick: askRoutine } : undefined}>
          {routines.length ? (
            <RoutineList rows={routines} onOpen={(id) => onNavigate(`/jobs/${encodeURIComponent(id)}`)} />
          ) : askRoutine ? (
            <button type="button" className="chanCta" onClick={askRoutine}>
              <Plus size={13} aria-hidden="true" /> Ask {who} for a routine
              <span className="chanCtaHint">something to check here on a schedule, on your Mac</span>
            </button>
          ) : (
            <p className="chanNone">Ask {who} in this chat to check something here on a schedule.</p>
          )}
        </Section>
      </div>
    </aside>
  )
}

/** One section of the panel: its head (icon, name, count, a badge or one action), then its body. */
function Section({
  icon,
  title,
  count,
  badge,
  action,
  children,
}: {
  icon: ReactNode
  title: string
  count?: number
  badge?: string
  action?: { label: string; onClick: () => void }
  children: ReactNode
}) {
  return (
    <section className="chanSec" aria-label={title}>
      <h2 className="chanSecHead">
        <span className="chanSecIcon" aria-hidden="true">
          {icon}
        </span>
        <span className="chanSecTitle">{title}</span>
        {count != null && <span className="chanSecN mono">{count}</span>}
        {badge && <span className="chanBadge">{badge}</span>}
        {action && (
          <button type="button" className="chanSecAct" onClick={action.onClick}>
            {action.label}
          </button>
        )}
      </h2>
      {children}
    </section>
  )
}

/** notes.md as rows: `- 2026-12-17 · text` lines, newest first; anything else stays markdown. */
function noteRows(md: string): { rows: { day?: string; text: string }[]; raw: string } {
  const body = md.replace(/^# .*\n+/, '').trim()
  const lines = body.split('\n').filter((l) => l.trim())
  const rows = lines.map((l) => /^-\s+(?:(\d{4}-\d{2}-\d{2})\s+·\s+)?(.+)$/.exec(l.trim()))
  if (!lines.length || rows.some((m) => !m)) return { rows: [], raw: body }
  return { rows: rows.map((m) => ({ ...(m![1] ? { day: shortDay(m![1]) } : {}), text: m![2] })).reverse(), raw: '' }
}

/** A note's `backticks` as code; the rest stays plain text. */
const inlineCode = (text: string): ReactNode[] => text.split(/(`[^`]+`)/).map((p, i) => (p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p))

/** 2026-12-17 → Dec 17 */
const shortDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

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

/** What "Ask for a routine" says in the channel's chat: Junior suggests, then asks what it needs in one message. */
const ROUTINE_ASK = (slug: string) =>
  `I'd like a routine in #${slug}: something you check here on a schedule. Suggest two or three that fit this channel, then ask what you need in one message.`

/** A routine's state as a dot: on, off, a draft waiting for review, or held by a problem in its file. */
function routineState(j: Job): { dot: string; word: string } {
  if (j.configError) return { dot: 'blocked', word: 'held' }
  if (j.draft && !j.enabled) return { dot: '', word: 'draft' }
  if (!j.enabled) return { dot: '', word: 'off' }
  return { dot: 'working', word: nextRunText(j) }
}

/** The channel's routines: name and when it runs, then its state on the right. */
function RoutineList({ rows, onOpen }: { rows: readonly Job[]; onOpen: (id: string) => void }) {
  return (
    <div className="chanGroup">
      {rows.map((j) => {
        const st = routineState(j)
        return (
          <button key={j.id} type="button" className="chanTask" onClick={() => onOpen(j.id)} title={`${j.title} · ${st.word}`}>
            <span className={`chanDot ${st.dot}`} aria-hidden="true" />
            <span className="chanTaskT">
              <span className="chanTaskTitle">{j.title}</span>
              <span className="chanRoutineWhen">{cronText(j.schedule)}</span>
            </span>
            <span className="chanAgo">{st.word}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The instructions, folded to a preview; the whole text opens in place. */
function Instructions({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.split('\n').length > 8 || text.length > 500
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
    </Collapsible.Root>
  )
}

/** A file's icon: images and code look like what they are. */
function FileIcon({ name }: { name: string }) {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const Icon = /^(png|jpe?g|gif|webp|svg)$/.test(ext) ? FileImage : /^(ts|tsx|js|jsx|json|py|go|rs|sh|sql|ya?ml|toml)$/.test(ext) ? FileCode : FileText
  return (
    <span className="chanFileTile" aria-hidden="true">
      <Icon size={13} />
    </span>
  )
}

/** The channel's files: drop anywhere on the section or pick to add, × to take one off. */
function Files({ channel, picker }: { channel: Channel; picker: RefObject<HTMLInputElement | null> }) {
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
      {channel.files.map((f) => (
        <div key={f.name} className="chanFile">
          <FileIcon name={f.name} />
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
      {(channel.files.length === 0 || busy > 0 || drag) && (
        <button type="button" className="chanCta" onClick={() => picker.current?.click()} disabled={busy > 0}>
          <Plus size={13} aria-hidden="true" /> {busy > 0 ? 'Adding…' : drag ? 'Drop to add' : 'Add files'}
          {busy === 0 && !drag && <span className="chanCtaHint">or drop them here; every task here can read them</span>}
        </button>
      )}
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
export function ChannelChatSide({ slug, onEdit, onNavigate, onAsk, onClose }: { slug: string; onEdit: (c: Channel) => void; onNavigate: (hash: string) => void; onAsk: (text: string) => void; onClose: () => void }) {
  const channel = useChannels().channels?.find((c) => c.slug === slug)
  if (!channel) return null
  return <ChannelSide channel={channel} onEdit={() => onEdit(channel)} onNavigate={onNavigate} onAsk={onAsk} onClose={onClose} />
}
