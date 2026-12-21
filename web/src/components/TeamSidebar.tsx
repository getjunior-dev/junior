/**
 * The team sidebar (.docs/redesign-b2-plan.md, .docs/sidebar-concepts.html 01):
 * Search and the four places on top, then Junior pinned first, speaking one
 * line (core/junior/say.ts), then pinned tasks, then every task grouped by
 * its state (.docs/v0.20.md decision 2): Needs you, Working, Blocked, Ready to
 * review, Done today (folded). A task is a thread in code (core/junior/threads.ts).
 * Then Channels (decision 6): `# title` rows with their open tasks and an
 * orange dot when one needs you; `+` opens the channel form. The task groups
 * stay global: a task in a channel carries a small `# slug` tag.
 * Usage and Settings at the bottom.
 */
import { CalendarClock, ChevronRight, Clock, FileText, GitPullRequest, Inbox, PanelLeft, Plus, Search, Settings, Wallet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { findDm } from '../../../core/junior/dms.js'
import { juniorSays, type SayNeed } from '../../../core/junior/say.js'
import { openThreads, pinnedThreads, taskGroups, waitingThreads, THREADS_SHOWN, type Thread, type ThreadState } from '../../../core/junior/threads.js'
import { channelCounts } from '../../../core/junior/channels.js'
import { useChannels } from '../channels.js'
import type { SessionSummary } from '../../../shared/protocol.js'
import { useInbox } from '../inboxStore.js'
import { useJuniorDay, usePersona, useYouName } from '../junior.js'
import { markThreadSeen, useThreadSeen } from '../threadSeen.js'
import { setNeeding } from '../needing.js'
import { isWorking } from '../sessionModes.js'
import { setSidebarCollapsed } from '../layout.js'
import { JuniorFace } from './JuniorFace.js'
import { UpdateCard } from './UpdatePrompt.js'
import { Dots, wash } from '../ui/Dots.js'
import { ThreadPinMenu } from './PinThread.js'
import { STATE_WORDS, stateMood } from './ThreadCards.js'
import { relTime } from '../itemUi.js'
import { MOD_LABEL } from '../keys.js'

export type SidebarPlace = 'junior' | 'inbox' | 'prs' | 'artifacts' | 'jobs' | 'usage' | 'settings' | { thread: string } | { channel: string } | null

type Props = {
  sessions: readonly SessionSummary[]
  /** sends drafted and waiting for your OK */
  pendingSends: number
  /** what is in front, to mark it */
  active: SidebarPlace
  /** phone, status and help, when the top bar leaves them to the sidebar's foot */
  system?: ReactNode
  /** items in the Inbox */
  inboxCount: number
  prCount: number
  onJunior: () => void
  /** open a task full size, as a tab */
  onThread: (id: string) => void
  /** open a task beside Junior's chat */
  onThreadSide?: (id: string) => void
  onPlace: (place: 'inbox' | 'prs' | 'artifacts' | 'jobs') => void
  /** open a channel's page */
  onChannel: (slug: string) => void
  /** the channel form, to make one */
  onNewChannel: () => void
  /** the command palette (⌘K) */
  onSearch: () => void
  onUsage: () => void
  onSettings: () => void
}

/** How long "Got it. Junior has #512 now." stays before the card goes back to the state of things. */
const HANDED_OFF_MS = 4_000

const today = () => new Date().toDateString()
const HELLO_KEY = 'junior.sidebar.hello'

/** The first open of the day says hello once; read when the sidebar mounts. */
function useFirstOpenToday(): boolean {
  const [first] = useState(() => {
    try {
      const was = localStorage.getItem(HELLO_KEY)
      localStorage.setItem(HELLO_KEY, today())
      return was !== today()
    } catch {
      return false
    }
  })
  return first
}

/** A thread Junior just started: shown for a few seconds as "Got it. Junior has <title> now." */
function useHandedOff(threads: readonly Thread[], to: string): { to: string; title: string } | null {
  const seen = useRef<Set<string> | null>(null)
  const [flash, setFlash] = useState<{ to: string; title: string } | null>(null)
  useEffect(() => {
    const ids = new Set(threads.map((t) => t.id))
    if (seen.current) {
      const fresh = threads.find((t) => t.fromJunior && !seen.current!.has(t.id))
      if (fresh) setFlash({ to, title: fresh.title })
    }
    seen.current = new Set([...(seen.current ?? []), ...ids])
  }, [threads, to])
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), HANDED_OFF_MS)
    return () => clearTimeout(t)
  }, [flash])
  return flash
}

export function TeamSidebar(p: Props) {
  const persona = usePersona()
  const you = useYouName()
  const inbox = useInbox()
  const [now, setNow] = useState(() => Date.now())
  // Ready threads age out of the list and "waited 40 minutes" moves: a slow clock is enough.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  const threads = useMemo(() => openThreads(p.sessions, now), [p.sessions, now])
  // The sessions Needs you points at (core/junior/needs.ts): held ones, and ones with sends or a plan waiting on you.
  const [dayWin] = useState(() => ({ seenAt: Date.now(), since: new Date().setHours(0, 0, 0, 0), away: false }))
  const { day } = useJuniorDay(dayWin, { open: false })
  const needing = useMemo(() => new Set((day?.needs ?? []).map((r) => r.target.id)), [day])
  useEffect(() => setNeeding(needing), [needing])
  const wasSeen = useThreadSeen()
  // The thread in front counts as looked at.
  const activeThread = p.active && typeof p.active === 'object' && 'thread' in p.active ? p.active.thread : null
  useEffect(() => {
    const t = activeThread ? threads.find((x) => x.id === activeThread) : undefined
    if (t) markThreadSeen(t.id, t.updatedAt)
  }, [activeThread, threads])
  // Every task where it is your turn, Junior's and jobs': Junior's line counts them.
  const waiting = useMemo(() => waitingThreads(p.sessions, needing, now), [p.sessions, needing, now])
  // Tasks you pinned: they stay until you unpin them. One that needs you shows here, with its dot, not again below.
  const pinned = useMemo(() => pinnedThreads(p.sessions, needing), [p.sessions, needing])
  // Every other task, by state. Pinned ones show above only.
  const groups = useMemo(() => {
    const above = new Set(pinned.map((t) => t.id))
    const g = taskGroups(p.sessions, needing, now)
    const drop = (xs: Thread[]) => xs.filter((t) => !above.has(t.id))
    return { you: drop(g.you), working: drop(g.working), blocked: drop(g.blocked), ready: drop(g.ready), doneToday: drop(g.doneToday) }
  }, [p.sessions, needing, now, pinned])
  // Channels: open tasks per channel, from every task (pinned ones too), and whether one needs you.
  const { channels } = useChannels()
  const counts = useMemo(() => channelCounts(taskGroups(p.sessions, needing, now)), [p.sessions, needing, now])
  const handedOff = useHandedOff(threads, persona.name)
  const firstOpen = useFirstOpenToday()

  // What Junior says: everything waiting on you, what broke, what runs.
  const say = useMemo(() => {
    const needs: SayNeed[] = waiting.map((t) => ({ title: t.title, question: t.question, since: t.updatedAt }))
    // A DM waiting on you counts too: it is not a thread, but it is your turn.
    for (const s of p.sessions) if (s.kind === 'dm' && s.waiting) needs.push({ title: `your chat with ${persona.name}`, question: s.waitingOn === 'AskUserQuestion', since: s.updatedAt })
    if (day) {
      // Sends from a thread are that thread's row; the rest (a DM's, a job's scan) count on their own.
      const shown = new Set(waiting.map((t) => t.id))
      for (const r of day.needs) if (r.kind === 'sends' && !shown.has(r.target.id)) needs.push({ title: r.title })
    } else for (let i = 0; i < p.pendingSends; i++) needs.push({ title: p.pendingSends === 1 ? 'An action waits for your OK' : 'an action waits for your OK' })
    const broken = threads.find((t) => t.state === 'blocked')
    const alert = inbox.alerts[0]
    const stuck = broken ? { title: `${persona.name} is blocked on ${broken.title}` } : alert ? { title: alert.title } : null
    const working = p.sessions.filter((s) => (s.kind ?? 'chat') !== 'brief' && isWorking(s)).length
    const ready = threads.filter((t) => t.state === 'ready' && t.fromJunior && !wasSeen(t.id, t.updatedAt)).map((t) => ({ title: t.title }))
    return { ...juniorSays({ you, needs, stuck, working, ready, handedOff, firstOpenToday: firstOpen, now }), needs: needs.length }
  }, [threads, waiting, day, p.sessions, p.pendingSends, inbox.alerts, persona.name, you, handedOff, firstOpen, now, wasSeen])

  const isActive = (place: SidebarPlace) => JSON.stringify(place) === JSON.stringify(p.active)
  const anyTask = pinned.length + groups.you.length + groups.working.length + groups.blocked.length + groups.ready.length + groups.doneToday.length > 0
  /** A task row's menu: open it on the side (beside Junior's chat) or in a tab, mark it done, pin it. */
  const menu = (t: Thread, pin: boolean, row: ReactElement) => (
    <ThreadPinMenu key={t.id} id={t.id} pinned={pin} onSide={p.onThreadSide ? () => p.onThreadSide!(t.id) : undefined} onTab={() => p.onThread(t.id)}>
      {row}
    </ThreadPinMenu>
  )
  const juniorDm = findDm(p.sessions)
  const juniorBusy = !!juniorDm && isWorking(juniorDm)

  return (
    <nav className="teamSide tsDotted" aria-label="Junior and its tasks">
      <Dots className="tsDots" sampler={WASH} inks={DOT_INKS} />
      <button type="button" className="tsFind" onClick={p.onSearch}>
        <Search size={14} aria-hidden="true" />
        <span className="tsGrow">Search or jump to</span>
        <kbd>{MOD_LABEL}K</kbd>
      </button>

      <div className="tsPlaces" role="group" aria-label="Places">
        <Place on={isActive('inbox')} icon={<Inbox size={17} aria-hidden="true" />} label="Inbox" count={p.inboxCount} onClick={() => p.onPlace('inbox')} />
        <Place on={isActive('prs')} icon={<GitPullRequest size={17} aria-hidden="true" />} label="PRs" title="Pull requests" count={p.prCount} onClick={() => p.onPlace('prs')} />
        <Place on={isActive('artifacts')} icon={<FileText size={17} aria-hidden="true" />} label="Artifacts" onClick={() => p.onPlace('artifacts')} />
        <Place on={isActive('jobs')} icon={<CalendarClock size={17} aria-hidden="true" />} label="Routines" onClick={() => p.onPlace('jobs')} />
      </div>

      {/* Junior: a conversation row like the ones below, pinned first and a little bigger, so it opens like they do. */}
      <button
        type="button"
        className={`tsConv tsJunior${isActive('junior') ? ' on' : ''}`}
        aria-current={isActive('junior') ? 'page' : undefined}
        onClick={p.onJunior}
      >
        <span className={`tsRing${say.needs ? ' you' : juniorBusy ? ' work' : ''}`}>
          <JuniorFace mood={say.mood} size={38} motion="follow" decorative />
        </span>
        <span className="tsT">
          <span className="tsL1">
            <b>{persona.name}</b>
            {/* No time here: Junior's line is about now, not about when the chat last moved. */}
            {juniorBusy && <Typing />}
          </span>
          <span className="tsL2" aria-live="polite">
            <span>
              {say.lead && <em>{say.lead}</em>} {say.rest}
            </span>
          </span>
        </span>
        {say.needs > 0 && (
          <span className="tsBadge" aria-label={`${say.needs} need you`}>
            {say.needs}
          </span>
        )}
      </button>

      <div className="tsScroll">
        {/* Tasks you pinned: first, in any state, until you unpin them. None pinned: no section. */}
        {pinned.length > 0 && (
          <section className="tsPinned" aria-label="Pinned">
            <div className="tsWaitHead">
              <span className="tsGrow">Pinned</span>
              <span>{pinned.length}</span>
            </div>
            {pinned.map((t) => menu(t, true, <PinnedRow t={t} who={persona.name} active={isActive({ thread: t.id })} onOpen={() => p.onThread(t.id)} />))}
          </section>
        )}

        {/* Needs you: one card under Junior, the only orange in the sidebar. Nothing waiting: no card, Junior's line already says so. */}
        {groups.you.length > 0 && (
          <section className="tsWaiting" aria-label="Needs you">
            <div className="tsWaitHead">
              <span className="tsGrow">Needs you</span>
              <span>{groups.you.length}</span>
            </div>
            <More rows={groups.you} more="tsWaitMore">
              {(t) => menu(t, false, <ThreadRow t={t} who={persona.name} active={isActive({ thread: t.id })} onOpen={() => p.onThread(t.id)} />)}
            </More>
          </section>
        )}

        {/* The rest, by state. An empty group does not show. */}
        <TaskGroup state="working" label="Working" rows={groups.working} active={activeThread} menu={menu} onOpen={p.onThread} now={now} />
        <TaskGroup state="blocked" label="Blocked" rows={groups.blocked} active={activeThread} menu={menu} onOpen={p.onThread} now={now} />
        <TaskGroup state="ready" label="Ready to review" rows={groups.ready} active={activeThread} menu={menu} onOpen={p.onThread} now={now} seen={wasSeen} />
        <TaskGroup state="done" label="Done today" rows={groups.doneToday} active={activeThread} menu={menu} onOpen={p.onThread} now={now} folded />

        {!anyTask && <p className="tsEmpty tsNoTasks">No tasks yet. Hand {persona.name} one in its chat.</p>}

        <section className="tsChannels" aria-label="Channels">
          <div className="tsLabel">
            <span className="tsGrow">Channels</span>
            <button type="button" className="tsLabelBtn" title="New channel" aria-label="New channel" onClick={p.onNewChannel}>
              <Plus size={13} aria-hidden="true" />
            </button>
          </div>
          {(channels ?? []).map((c) => {
            const n = counts.get(c.slug)
            const on = isActive({ channel: c.slug })
            return (
              <button
                key={c.slug}
                type="button"
                className={`tsThread tsChan${on ? ' on' : ''}`}
                aria-current={on ? 'page' : undefined}
                title={`#${c.slug} · ${c.title}${n ? ` · ${n.open} open${n.needsYou ? ', needs you' : ''}` : ''}`}
                onClick={() => p.onChannel(c.slug)}
              >
                <span className="tsHash" aria-hidden="true" {...(c.color ? { style: { color: c.color } } : {})}>
                  #
                </span>
                <span className="tsTitle">{c.title}</span>
                {n?.needsYou && <span className="tsChanDot" aria-label="needs you" />}
                {!!n?.open && <span className="tsChanN">{n.open}</span>}
              </button>
            )
          })}
          {channels && channels.length === 0 && (
            <button type="button" className="tsEmpty tsChanEmpty" onClick={p.onNewChannel}>
              A channel keeps instructions and files for one kind of work.
            </button>
          )}
        </section>
      </div>

      <UpdateCard />
      <div className="tsFoot">
        <button type="button" className={`tsSettings${isActive('usage') ? ' on' : ''}`} aria-current={isActive('usage') ? 'page' : undefined} onClick={p.onUsage}>
          <Wallet size={16} aria-hidden="true" />
          <span>Usage</span>
        </button>
        <button type="button" className={`tsSettings${isActive('settings') ? ' on' : ''}`} aria-current={isActive('settings') ? 'page' : undefined} onClick={p.onSettings}>
          <Settings size={16} aria-hidden="true" />
          <span>Settings</span>
        </button>
        {p.system && <span className="tsSys">{p.system}</span>}
      </div>
    </nav>
  )
}

/** The dots behind the whole sidebar: faint at the top, gathering toward the bottom. One picture, drawn once. */
const WASH = wash(4)
const DOT_INKS = ['--dot-wash-top', '--dot-wash-bottom']

/** "Running npm test · 3 min": the minutes show once a step has run a full one. */
const doingLine = (d: { text: string; since: number }, now: number) => {
  const m = Math.floor((now - d.since) / 60_000)
  return m >= 1 ? `${d.text} · ${m} min` : d.text
}

const ago = (ms: number) => (Date.now() - ms < 45_000 ? 'now' : relTime(ms))

/** A task's channel, small, after its title. */
function ChanTag({ slug }: { slug: string }) {
  return (
    <span className="tsChanTag" title={`In #${slug}`}>
      #{slug}
    </span>
  )
}

function Typing() {
  return (
    <span className="tsTyping" aria-label="replying">
      <i />
      <i />
      <i />
    </span>
  )
}

/** One of the four places: an icon, its name, and a count when there is something to look at. */
function Place({ on, icon, label, title, count, onClick }: { on: boolean; icon: ReactNode; label: string; title?: string; count?: number; onClick: () => void }) {
  return (
    <button type="button" className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} title={title ?? label} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {!!count && <small>{count}</small>}
    </button>
  )
}

/** A list that shows THREADS_SHOWN rows, then "Show all N". */
function More({ rows, more, children }: { rows: readonly Thread[]; more: string; children: (t: Thread) => ReactElement }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, THREADS_SHOWN)
  return (
    <>
      {shown.map(children)}
      {rows.length > THREADS_SHOWN && (
        <button type="button" className={more} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </>
  )
}

/**
 * One state's tasks, one line each: a state mark in the left slot (where a channel has its #),
 * the routine clock when a routine's run opened it, the title, and what a blocked one waits on.
 * A working task says what it is doing now under its title, in grey (core/junior/doing.ts).
 * A ready task you haven't opened yet is bright, with a filled mark. `folded` starts shut (Done today).
 */
function TaskGroup({
  state,
  label,
  rows,
  active,
  menu,
  onOpen,
  folded = false,
  seen,
  now,
}: {
  state: Exclude<ThreadState, 'you'>
  label: string
  rows: readonly Thread[]
  active: string | null
  menu: (t: Thread, pinned: boolean, row: ReactElement) => ReactElement
  onOpen: (id: string) => void
  folded?: boolean
  /** ready tasks: whether you've opened this one since it last moved */
  seen?: (id: string, updatedAt: number) => boolean
  /** the sidebar's clock, for a working task's "· 3 min" */
  now: number
}) {
  const [open, setOpen] = useState(!folded)
  if (!rows.length) return null
  return (
    <section className={`tsGroup ${state}`} aria-label={label}>
      {folded ? (
        <button type="button" className="tsLabel tsFoldLabel" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronRight size={12} className={`tsChev${open ? ' open' : ''}`} aria-hidden="true" />
          <span className="tsGrow">
            {label}
            <span className="tsN">{rows.length}</span>
          </span>
        </button>
      ) : (
        <div className="tsLabel">
          <span className="tsGrow">
            {label}
            <span className="tsN">{rows.length}</span>
          </span>
        </div>
      )}
      {open && (
        <More rows={rows} more="tsWaitMore">
          {(t) => {
            const fresh = state === 'ready' && !!seen && !seen(t.id, t.updatedAt)
            return menu(
              t,
              false,
              <button
                type="button"
                className={`tsThread tsTaskRow ${state}${t.blockedOn || t.doing ? ' why' : ''}${fresh ? ' fresh' : ''}${state === 'done' ? ' dim' : ''}${active === t.id ? ' on' : ''}`}
                aria-current={active === t.id ? 'page' : undefined}
                title={`${t.title} · ${STATE_WORDS[t.state]}${t.blockedOn ? `: ${t.blockedOn}` : ''}${t.doing ? `: ${t.doing.text}` : ''}${fresh ? ', new' : ''}`}
                onClick={() => onOpen(t.id)}
              >
                <span className="tsState" aria-hidden="true" />
                {t.job && <Clock size={11} className="tsJob" aria-label="a routine's run" />}
                <span className="tsTT">
                  <span className="tsTitle">{t.title}</span>
                  {t.blockedOn && <span className="tsWhy">{t.blockedOn}</span>}
                  {t.doing && <span className="tsNowLine">{doingLine(t.doing, now)}</span>}
                </span>
                {t.channel && <ChanTag slug={t.channel} />}
              </button>,
            )
          }}
        </More>
      )}
    </section>
  )
}

type RowProps = { t: Thread; who: string; active: boolean; onOpen: () => void } & Omit<ComponentProps<'button'>, 'onClick'>

/** A thread waiting on you: Junior's face, the title, how long it has waited, and who asks. */
function ThreadRow({ t, who, active, onOpen, ...rest }: RowProps) {
  const [hover, setHover] = useState(false)
  return (
    <button
      {...rest}
      type="button"
      className={`tsWaitRow${active ? ' on' : ''}`}
      aria-current={active ? 'page' : undefined}
      title={`${t.title} · ${who}${t.job ? ', from a routine' : ''}${t.question ? ' asks you a question' : ' waits on you'}`}
      onClick={onOpen}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <JuniorFace mood={hover ? 'done' : 'needs'} size={24} motion={hover ? 'follow' : 'still'} decorative />
      <span className="tsT">
        <span className="tsL1">
          {t.job && <Clock size={11} className="tsJob" aria-label="a routine's run" />}
          <b>{t.title}</b>
          {t.channel && <ChanTag slug={t.channel} />}
          <small>{ago(t.updatedAt)}</small>
        </span>
        <span className="tsL2">
          <span>{t.question ? `${who} asks` : `${who} waits for your OK`}</span>
        </span>
      </span>
    </button>
  )
}

/**
 * A pinned thread: the title, and where it stands. Needs you: the orange dot. Working:
 * the typing dots. Finished: dimmed, and it stays until you unpin it.
 */
function PinnedRow({ t, who, active, onOpen, ...rest }: RowProps) {
  const [hover, setHover] = useState(false)
  const mood = hover ? 'done' : stateMood(t.state)
  return (
    <button
      {...rest}
      type="button"
      className={`tsWaitRow tsPinRow${active ? ' on' : ''}${t.state === 'ready' || t.state === 'done' ? ' dim' : ''}`}
      aria-current={active ? 'page' : undefined}
      title={`${t.title} · ${who} · ${STATE_WORDS[t.state]}. Right-click to unpin.`}
      onClick={onOpen}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <span className={`tsRing${t.state === 'you' ? ' you' : ''}`}>
        <JuniorFace mood={mood} size={24} motion={hover ? 'follow' : 'still'} decorative />
      </span>
      <span className="tsT">
        <span className="tsL1">
          {t.job && <Clock size={11} className="tsJob" aria-label="a routine's run" />}
          <b>{t.title}</b>
          {t.channel && <ChanTag slug={t.channel} />}
          {t.state === 'working' && <Typing />}
        </span>
        <span className="tsL2">
          <span>
            {who} · <span className={t.state === 'working' ? 'work' : t.state === 'blocked' ? 'blocked' : ''}>{STATE_WORDS[t.state]}</span>
          </span>
        </span>
      </span>
    </button>
  )
}

/**
 * The collapsed sidebar: a rail. Junior's face with how many things need you, the four places with
 * their counts, Settings at the bottom. ⌘\ or the title bar's toggle brings the sidebar back.
 */
export function TeamRail(p: {
  needs: number
  active: SidebarPlace
  /** items in the Inbox */
  inboxCount: number
  prCount: number
  onJunior: () => void
  onPlace: (place: 'inbox' | 'prs' | 'artifacts' | 'jobs') => void
  onUsage: () => void
  onSettings: () => void
  /** phone, status and help, when the top bar leaves them to the rail's foot */
  system?: ReactNode
}) {
  const persona = usePersona()
  const [hover, setHover] = useState(false)
  const on = (place: SidebarPlace) => JSON.stringify(place) === JSON.stringify(p.active)
  const place = (key: 'inbox' | 'prs' | 'artifacts' | 'jobs', icon: ReactNode, label: string, title: string, count?: number) => (
    <button type="button" className={`trItem${on(key) ? ' on' : ''}`} aria-current={on(key) ? 'page' : undefined} title={title} onClick={() => p.onPlace(key)}>
      {icon}
      <span>{label}</span>
      {!!count && <small>{count}</small>}
    </button>
  )
  return (
    <nav className="sideRail tsDotted" aria-label="Junior and the places">
      <Dots className="tsDots" sampler={WASH} inks={DOT_INKS} />
      <button
        type="button"
        className={`trItem trJunior${on('junior') ? ' on' : ''}`}
        aria-current={on('junior') ? 'page' : undefined}
        title={p.needs ? `${persona.name}: ${p.needs} need you` : `${persona.name}: all clear`}
        onClick={p.onJunior}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
      >
        <JuniorFace mood={hover ? 'done' : p.needs ? 'needs' : 'hello'} size={30} motion={hover ? 'follow' : 'still'} decorative />
        {p.needs > 0 && <small className="you">{p.needs}</small>}
      </button>
      <span className="trSep" aria-hidden="true" />
      {place('inbox', <Inbox size={18} aria-hidden="true" />, 'Inbox', 'Inbox', p.inboxCount)}
      {place('prs', <GitPullRequest size={18} aria-hidden="true" />, 'PRs', 'Pull requests', p.prCount)}
      {place('artifacts', <FileText size={18} aria-hidden="true" />, 'Artifacts', 'Artifacts')}
      {place('jobs', <CalendarClock size={18} aria-hidden="true" />, 'Routines', 'Routines')}
      <span className="tsGrow" />
      {p.system && <span className="tsSys col">{p.system}</span>}
      <button type="button" className="trItem" title={`Show the sidebar (${MOD_LABEL}\\)`} aria-label="Show the sidebar" onClick={() => setSidebarCollapsed(false)}>
        <PanelLeft size={18} aria-hidden="true" />
      </button>
      <button type="button" className={`trItem${on('usage') ? ' on' : ''}`} aria-current={on('usage') ? 'page' : undefined} title="Usage" aria-label="Usage" onClick={p.onUsage}>
        <Wallet size={18} aria-hidden="true" />
      </button>
      <button type="button" className={`trItem${on('settings') ? ' on' : ''}`} aria-current={on('settings') ? 'page' : undefined} title="Settings" aria-label="Settings" onClick={p.onSettings}>
        <Settings size={18} aria-hidden="true" />
      </button>
    </nav>
  )
}
