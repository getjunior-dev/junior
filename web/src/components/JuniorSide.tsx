/**
 * Junior's side panel (its chat's About tab, where ChatSide would be): the same
 * panel a channel's chat has (ChannelSide), for Junior itself. How it replies,
 * what it remembers (memory.md), what it learned about how you work, the skills
 * you taught it, and its routines (the ones that report to its chat, not a
 * channel's). Each a section with a head (icon, name, count, one action); an
 * empty one is one short line or the one thing to do about it.
 */
import { BookOpen, CalendarClock, Lightbulb, MessageSquareQuote, NotebookPen, Pencil, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Job } from '../../../core/job/types.js'
import type { MemoryLine } from '../../../core/junior/memory.js'
import type { MemoryResponse } from '../../../shared/protocol.js'
import { cronText } from '../jobUi.js'
import { usePersona } from '../junior.js'
import { useLearnings } from '../learnings.js'
import { useLibrary } from '../library.js'
import { useLiveJobs } from '../liveJobs.js'
import { openNotebook } from '../settings.js'
import { nextRunText } from './JobsPage.js'
import { JuniorFace } from './JuniorFace.js'

/** What the panel's asks say in Junior's chat: it suggests, then asks what it needs in one message. */
const ROUTINE_ASK = "I'd like a routine: something you check for me on a schedule. Suggest two or three that fit my work, then ask what you need in one message."
const SKILL_ASK = "I'd like to teach you a skill: something I do often, written down so every chat can use it. Ask me what it is, then save it to this workspace's library."
const STYLE_ASK = (style?: string) =>
  style
    ? `I want to change how you reply to me. Right now it's: "${style}". Ask me what I'd like instead, then save it with set_reply_style.`
    : 'I want to tell you how to reply to me. Ask me what I like (length, tone, format), then save it with set_reply_style.'

/** Memory lines shown before "Show all". */
const MEMORY_SHOWN = 8

function useMemory(): MemoryLine[] | null {
  const [lines, setLines] = useState<MemoryLine[] | null>(null)
  useEffect(() => {
    let live = true
    fetch('/api/memory')
      .then((r) => r.json() as Promise<MemoryResponse>)
      .then((b) => live && setLines(b.ok ? b.lines : []))
      .catch(() => live && setLines([]))
    return () => {
      live = false
    }
  }, [])
  return lines
}

export function JuniorSide({ onNavigate, onAsk, onClose }: { onNavigate: (hash: string) => void; onAsk: (text: string) => void; onClose: () => void }) {
  const persona = usePersona()
  const who = persona.name
  const memory = useMemory()
  const { learnings } = useLearnings()
  const skills = useLibrary('skill', 0).list
  const agents = useLibrary('agent', 0).list
  const jobs = useLiveJobs(true)
  const [allMemory, setAllMemory] = useState(false)

  const learned = useMemo(() => {
    const mine = (learnings ?? []).filter((l) => l.scope === 'global' || l.scope.startsWith('agent:'))
    return [...mine.filter((l) => l.status === 'kept'), ...mine.filter((l) => l.status === 'proposed')]
  }, [learnings])
  // What you taught it: the workspace's own library, skills then subagents.
  const taught = useMemo(() => (skills && agents ? [...skills.entries, ...agents.entries].filter((e) => e.source === 'workspace') : null), [skills, agents])
  // Its routines: the ones that report to its chat, not to a channel's.
  const routines = useMemo(() => (jobs ? jobs.filter((j) => !j.channel) : null), [jobs])
  const newest = useMemo(() => (memory ? [...memory].reverse() : []), [memory])
  const shownMemory = allMemory ? newest : newest.slice(0, MEMORY_SHOWN)

  return (
    <aside className="chanSide jrSide" aria-label={`About ${who}`}>
      <div className="csHead chanSideHead">
        <span className="chanSideName jrSideName">
          <JuniorFace size={20} motion="still" decorative />
          {who}
        </span>
        <span className="chanSideTools">
          <button type="button" className="iconBtn" title={`Edit ${who}`} aria-label={`Edit ${who}`} onClick={() => onNavigate('/junior/about')}>
            <Pencil size={14} aria-hidden="true" />
          </button>
          <button type="button" className="iconBtn" title="Hide the sidebar (⌘⌥B)" aria-label="Hide the sidebar" onClick={onClose}>
            <X size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className="chanSideBody">
        <Section icon={<MessageSquareQuote size={14} />} title="How I reply" action={persona.replyStyle ? { label: 'Change', onClick: () => onAsk(STYLE_ASK(persona.replyStyle)) } : undefined}>
          {persona.replyStyle ? (
            <p className="jrSideText">{persona.replyStyle}</p>
          ) : (
            <button type="button" className="chanCta" onClick={() => onAsk(STYLE_ASK())}>
              <Plus size={13} aria-hidden="true" /> Tell {who} how to reply
              <span className="chanCtaHint">length, tone, format</span>
            </button>
          )}
        </Section>

        <Section icon={<NotebookPen size={14} />} title="Memory" count={memory?.length || undefined}>
          {memory === null ? (
            <p className="chanNone">Looking…</p>
          ) : memory.length === 0 ? (
            <p className="chanNone">{who} keeps facts here that still matter next week.</p>
          ) : (
            <>
              <ul className="chanNoteList">
                {shownMemory.map((l, i) => (
                  <li key={i}>
                    <span className="chanNoteT">{l.text}</span>
                    {l.day && <span className="chanNoteD mono">{shortDay(l.day)}</span>}
                  </li>
                ))}
              </ul>
              {newest.length > MEMORY_SHOWN && (
                <button type="button" className="chanMore" onClick={() => setAllMemory((v) => !v)}>
                  {allMemory ? 'Show less' : `Show all ${newest.length}`}
                </button>
              )}
              <p className="jrSideFoot">Tell {who} to forget a line, or edit memory.md by hand.</p>
            </>
          )}
        </Section>

        <Section icon={<Lightbulb size={14} />} title="Learned about you" count={learned.length || undefined} action={learned.length ? { label: 'All', onClick: openNotebook } : undefined}>
          {learned.length === 0 ? (
            <p className="chanNone">Nothing yet. When you correct {who}, it proposes a note here.</p>
          ) : (
            <ul className="chanNoteList">
              {learned.map((l) => (
                <li key={l.id} title={l.status === 'proposed' ? 'Proposed: keep or forget it where it was proposed' : undefined}>
                  <span className="chanNoteT">{l.text}</span>
                  {l.status === 'proposed' && <span className="chanNoteD mono">proposed</span>}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section icon={<BookOpen size={14} />} title="Skills" count={taught?.length || undefined} action={taught?.length ? { label: 'Teach', onClick: () => onAsk(SKILL_ASK) } : undefined}>
          {taught === null ? (
            <p className="chanNone">Looking…</p>
          ) : taught.length === 0 ? (
            <button type="button" className="chanCta" onClick={() => onAsk(SKILL_ASK)}>
              <Plus size={13} aria-hidden="true" /> Teach {who} a skill
              <span className="chanCtaHint">something you do often, usable in every chat</span>
            </button>
          ) : (
            <div className="chanGroup">
              {taught.map((e) => (
                <button key={e.path} type="button" className="chanTask" title={e.description || e.path} onClick={() => onNavigate(`/settings/${e.kind === 'skill' ? 'skills' : 'agents'}`)}>
                  <span className="chanTaskT">
                    <span className="chanTaskTitle">{e.name.replace(/^junior:/, '')}</span>
                    {e.description && <span className="jrSideWhen">{e.description}</span>}
                  </span>
                  {e.kind === 'agent' && <span className="chanAgo">agent</span>}
                </button>
              ))}
            </div>
          )}
        </Section>

        <Section icon={<CalendarClock size={14} />} title="Routines" count={routines?.length || undefined} action={routines?.length ? { label: 'Ask', onClick: () => onAsk(ROUTINE_ASK) } : undefined}>
          {routines === null ? (
            <p className="chanNone">Looking…</p>
          ) : routines.length === 0 ? (
            <button type="button" className="chanCta" onClick={() => onAsk(ROUTINE_ASK)}>
              <Plus size={13} aria-hidden="true" /> Ask {who} for a routine
              <span className="chanCtaHint">something to check on a schedule, on your Mac</span>
            </button>
          ) : (
            <div className="chanGroup">
              {routines.map((j) => {
                const st = routineState(j)
                return (
                  <button key={j.id} type="button" className="chanTask" onClick={() => onNavigate(`/jobs/${encodeURIComponent(j.id)}`)} title={`${j.title} · ${st.word}`}>
                    <span className={`chanDot ${st.dot}`} aria-hidden="true" />
                    <span className="chanTaskT">
                      <span className="chanTaskTitle">{j.title}</span>
                      <span className="jrSideWhen">{cronText(j.schedule)}</span>
                    </span>
                    <span className="chanAgo">{st.word}</span>
                  </button>
                )
              })}
            </div>
          )}
        </Section>
      </div>
    </aside>
  )
}

/** One section of the panel: its head (icon, name, count, one action), then its body. */
function Section({ icon, title, count, action, children }: { icon: ReactNode; title: string; count?: number; action?: { label: string; onClick: () => void }; children: ReactNode }) {
  return (
    <section className="chanSec" aria-label={title}>
      <h2 className="chanSecHead">
        <span className="chanSecIcon" aria-hidden="true">
          {icon}
        </span>
        <span className="chanSecTitle">{title}</span>
        {count != null && <span className="chanSecN mono">{count}</span>}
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

/** A routine's state as a dot: on, off, a draft waiting for review, or held by a problem in its file. */
function routineState(j: Job): { dot: string; word: string } {
  if (j.configError) return { dot: 'blocked', word: 'held' }
  if (j.draft && !j.enabled) return { dot: 'you', word: 'draft' }
  if (!j.enabled) return { dot: '', word: 'off' }
  return { dot: 'working', word: nextRunText(j) }
}

/** 2026-12-17 → Dec 17; anything else as it is. */
const shortDay = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : day)
