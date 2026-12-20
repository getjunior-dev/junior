/**
 * Threads (.docs/redesign-b2-plan.md, .docs/v0.20.md decision 2): every chat
 * with Junior is a task the user sees ("Task" is a UI word; the code keeps
 * session/thread). A task has one of five states, computed from what is
 * happening, never set by hand, except Done, which is stored (`doneAt`):
 *
 * - you (Needs you): held on a prompt or question, or actions wait on you
 *   (`needing`). The only state that pings.
 * - working: running, starting, or Workflow runs still going.
 * - done: the user marked it done (`done_at`). A new message reopens it.
 * - blocked: waiting on something outside you and Junior: the thread said so
 *   (`blockedOn`, the junior MCP's mark_blocked) or its subprocess ended on an
 *   error (`status: 'error'`). Never pings.
 * - ready (Ready to review): idle with a finished turn, not done.
 *
 * Tasks are chats, and the sessions Junior runs on an item you handed it
 * (`kind: 'task'`, server/tasks/runner.ts: Inbox item → hand off → Task).
 *
 * Ready and blocked tasks stay in the sidebar until marked done, capped at
 * OPEN_FOR_MS (7 days) of quiet so a forgotten chat folds away on its own.
 * Pure and browser-safe; time is an argument.
 */

export type ThreadState = 'you' | 'working' | 'blocked' | 'ready' | 'done'

/** What this reads of a session (a SessionSummary fits). */
export type ThreadSession = {
  id: string
  title: string
  kind?: string
  startedBy?: string
  status: string
  waiting?: boolean
  waitingOn?: string
  workflows?: number
  updatedAt: number
  /** a job's run opened it (mode: thread) */
  jobId?: string
  /** put away: a job's run that found nothing new */
  archived?: boolean
  /** you pinned it to the sidebar */
  pinned?: boolean
  /** you marked it done (epoch ms) */
  doneAt?: number
  /** what it waits on outside you and Junior, when it said */
  blockedOn?: string
  /** the Inbox item it works on, when it was started for one */
  itemId?: string
  /** the channel (slug) it belongs to */
  channel?: string
  /** what it is doing now, while its turn runs (core/junior/doing.ts) */
  doing?: { text: string; since: number }
}

export type Thread = {
  id: string
  title: string
  state: ThreadState
  /** Junior started it from its DM */
  fromJunior: boolean
  /** waiting on a question (not a permission or a send) */
  question: boolean
  /** a job's run opened it */
  job: boolean
  updatedAt: number
  /** blocked: the reason line, when known */
  blockedOn?: string
  /** done: when */
  doneAt?: number
  /** the Inbox item it works on, when it was started for one */
  itemId?: string
  /** the channel (slug) it belongs to */
  channel?: string
  /** working: what it is doing now, and since when */
  doing?: { text: string; since: number }
}

/** How long a ready or blocked task stays in the sidebar without being marked done. */
export const OPEN_FOR_MS = 7 * 24 * 3_600_000
/** Threads a sidebar group shows before "Show all". */
export const THREADS_SHOWN = 5

const working = (s: ThreadSession) => s.status === 'running' || s.status === 'starting' || (s.workflows ?? 0) > 0
/** Sessions that are conversations: chats, not the DM, brief runs, job runs or goal leads. */
const isChat = (s: ThreadSession) => (s.kind ?? 'chat') === 'chat'
/** Sessions that are tasks: chats, plus the runs Junior does on an item you handed it (kind 'task'). */
const isTask = (s: ThreadSession) => isChat(s) || s.kind === 'task'

/** Why a blocked task is blocked, in one line: what it said, else that it stopped on an error. */
export function blockedReason(s: ThreadSession): string | undefined {
  if (s.blockedOn) return s.blockedOn
  if (s.status === 'error') return 'Stopped on an error'
  return undefined
}

/**
 * A task's state. `needs`: actions on this session wait on you (core/junior/needs.ts rows).
 * Waiting on you beats working beats done beats blocked beats ready.
 */
export function threadState(s: ThreadSession, needs = false): ThreadState {
  if (s.waiting || needs) return 'you'
  if (working(s)) return 'working'
  if (s.doneAt) return 'done'
  if (s.blockedOn || s.status === 'error') return 'blocked'
  return 'ready'
}

const ORDER: Record<ThreadState, number> = { you: 0, working: 1, blocked: 2, ready: 3, done: 4 }

function toThread(s: ThreadSession, state: ThreadState, dms: ReadonlySet<string>): Thread {
  return {
    id: s.id,
    title: s.title,
    state,
    fromJunior: !!s.startedBy && dms.has(s.startedBy),
    question: !!s.waiting && s.waitingOn === 'AskUserQuestion',
    job: !!s.jobId,
    updatedAt: s.updatedAt,
    ...(state === 'blocked' ? { blockedOn: blockedReason(s) } : {}),
    ...(s.doneAt ? { doneAt: s.doneAt } : {}),
    ...(s.itemId ? { itemId: s.itemId } : {}),
    ...(s.channel ? { channel: s.channel } : {}),
    ...(state === 'working' && s.doing ? { doing: s.doing } : {}),
  }
}

const dmIds = (sessions: readonly ThreadSession[]) => new Set(sessions.filter((s) => s.kind === 'dm').map((s) => s.id))

/** Still in front of you: on your turn, working, or ready/blocked and touched within OPEN_FOR_MS. Done and put-away ones are not. */
function isOpen(s: ThreadSession, state: ThreadState, now: number): boolean {
  if (state === 'you' || state === 'working') return true
  if (state === 'done' || s.archived) return false
  return now - s.updatedAt < OPEN_FOR_MS
}

/** The open threads, yours first, then working, blocked, ready; newest first within each. */
export function openThreads(sessions: readonly ThreadSession[], now: number): Thread[] {
  const dms = dmIds(sessions)
  return sessions
    .filter(isTask)
    .map((s) => ({ s, state: threadState(s) }))
    .filter(({ s, state }) => isOpen(s, state, now))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.s.updatedAt - a.s.updatedAt)
    .map(({ s, state }) => toThread(s, state, dms))
}

/**
 * Every thread that needs you, job runs too: the open threads on your turn,
 * plus each session the needs rows point at (`needing`: a send it drafted),
 * even one that is not held on a prompt. The DM is not a thread: Junior's row
 * carries its dot. Newest first.
 */
export function waitingThreads(sessions: readonly ThreadSession[], needing: ReadonlySet<string>, _now?: number): Thread[] {
  const dms = dmIds(sessions)
  return sessions
    .filter((s) => s.kind !== 'dm' && (isTask(s) || needing.has(s.id)))
    .filter((s) => threadState(s, needing.has(s.id)) === 'you')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => toThread(s, 'you', dms))
}

/**
 * The threads you pinned, newest first. A pin never lapses: a finished one
 * stays until you unpin it. One that needs you (on a prompt, or a row in
 * `needing`) reads 'you', so it keeps its dot here.
 */
export function pinnedThreads(sessions: readonly ThreadSession[], needing: ReadonlySet<string>): Thread[] {
  const dms = dmIds(sessions)
  return sessions
    .filter((s) => s.pinned && isTask(s))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => toThread(s, threadState(s, needing.has(s.id)), dms))
}

export type TaskGroups = {
  you: Thread[]
  working: Thread[]
  blocked: Thread[]
  ready: Thread[]
  /** marked done since `dayStart` (local midnight), newest first */
  doneToday: Thread[]
}

/** Local midnight of `now`'s day. */
export const startOfLocalDay = (now: number): number => new Date(now).setHours(0, 0, 0, 0)

/**
 * The sidebar's task groups, in the order it shows them: Needs you, Working,
 * Blocked, Ready to review, Done today. Every chat, whoever started it, each
 * run Junior does on a handed-off Inbox item (kind 'task'), and
 * each session `needing` points at (a job run with sends held). The DM is
 * never a task. Newest first within a group. `dayStart` is local midnight.
 */
export function taskGroups(sessions: readonly ThreadSession[], needing: ReadonlySet<string>, now: number, dayStart = startOfLocalDay(now)): TaskGroups {
  const dms = dmIds(sessions)
  const out: TaskGroups = { you: [], working: [], blocked: [], ready: [], doneToday: [] }
  const rows = sessions
    .filter((s) => s.kind !== 'dm' && (isTask(s) || needing.has(s.id)))
    .map((s) => ({ s, state: threadState(s, needing.has(s.id)) }))
    .sort((a, b) => (b.s.doneAt ?? b.s.updatedAt) - (a.s.doneAt ?? a.s.updatedAt))
  for (const { s, state } of rows) {
    if (state === 'done') {
      if ((s.doneAt ?? 0) >= dayStart) out.doneToday.push(toThread(s, state, dms))
      continue
    }
    if (!isOpen(s, state, now)) continue
    out[state].push(toThread(s, state, dms))
  }
  return out
}

/**
 * Junior's threads, whoever started them: the tab band's menu lists them all.
 * Live = open (see openThreads, needing counts as yours); earlier = the rest,
 * done ones included. A job run that found nothing new is left out. Each list
 * is ordered yours first, newest first within a state.
 */
export function juniorThreads(sessions: readonly ThreadSession[], needing: ReadonlySet<string>, now: number): { live: Thread[]; earlier: Thread[] } {
  const dms = dmIds(sessions)
  const all = sessions.filter((s) => isTask(s) && !s.archived).map((s) => ({ s, state: threadState(s, needing.has(s.id)) }))
  const rows = (xs: typeof all): Thread[] =>
    xs.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.s.updatedAt - a.s.updatedAt).map(({ s, state }) => toThread(s, state, dms))
  return { live: rows(all.filter((x) => isOpen(x.s, x.state, now))), earlier: rows(all.filter((x) => !isOpen(x.s, x.state, now))) }
}

/**
 * The Task an Inbox item became: the newest task session started for it (a
 * chat dispatched on it, or a run Junior does on it once you handed it off),
 * with its state. Null while none exists: a hand-off on a PR arms its watch,
 * and the Task appears only once the watch starts a run. Briefs and job runs
 * only read the item; they are not its Task.
 */
export function itemTask(sessions: readonly ThreadSession[], itemId: string, needing: ReadonlySet<string> = new Set()): { id: string; state: ThreadState } | null {
  let best: ThreadSession | null = null
  for (const s of sessions) if (s.itemId === itemId && isTask(s) && (!best || s.updatedAt > best.updatedAt)) best = s
  return best ? { id: best.id, state: threadState(best, needing.has(best.id)) } : null
}

export type JuniorStatus = { state: 'you' | 'working' | 'idle'; line: string; threads: number }

/**
 * Junior's row: its DM and its threads together. Waiting on you first ("1
 * question for you"), then work in flight ("Working on 2 threads"), else
 * `description`.
 */
export function juniorStatus(sessions: readonly ThreadSession[], description: string): JuniorStatus {
  const mine = sessions.filter((s) => isChat(s) || s.kind === 'dm')
  const waiting = mine.filter((s) => s.waiting)
  const busy = mine.filter((s) => !s.waiting && working(s) && s.kind !== 'dm')
  const chatting = mine.some((s) => s.kind === 'dm' && !s.waiting && working(s))
  const threads = mine.filter((s) => s.kind !== 'dm').length
  if (waiting.length) {
    const questions = waiting.filter((s) => s.waitingOn === 'AskUserQuestion').length
    const line = questions === waiting.length ? `${questions} question${questions === 1 ? '' : 's'} for you` : `${waiting.length} thing${waiting.length === 1 ? '' : 's'} for you`
    return { state: 'you', line, threads }
  }
  if (busy.length) return { state: 'working', line: `Working on ${busy.length} thread${busy.length === 1 ? '' : 's'}`, threads }
  if (chatting) return { state: 'working', line: 'Replying to you', threads }
  return { state: 'idle', line: description, threads }
}

/** The longest first sentence a thread's report quotes before it cuts. */
const REPORT_MAX = 180

/** The first sentence of a reply, plain text, cut at REPORT_MAX. '' when it said nothing. */
export function threadReportSentence(said: string): string {
  const plain = said
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const first = /^(.+?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain
  return first.length > REPORT_MAX ? `${first.slice(0, REPORT_MAX - 1).trimEnd()}…` : first
}

/**
 * The line Junior's chat gets when a thread it started finishes a turn: who,
 * which thread, and the first sentence of what it said, plain text. A notice,
 * not a message: it is shown, never fed back to the model.
 */
export function threadReportLine(who: string, title: string, said: string): string {
  const cut = threadReportSentence(said)
  return cut ? `${who} replied in "${title}": ${cut}` : `${who} replied in "${title}".`
}
