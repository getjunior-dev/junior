/**
 * The mini chat's fold: Junior's DM events in, the window's messages out. Pure, no
 * Electron, time is an argument (tested in ../test/desktop-mini.test.ts).
 *
 * The mini chat shows two kinds of turn and nothing else:
 *  - one the mini chat started (its own message, echoed back by the daemon), and
 *  - one a thread's report woke: work Junior handed off has finished or waits
 *    on you. That is the news you are not in the app to see.
 * A turn you type in the app stays in the app, and so does a job's run.
 *
 * A reply becomes several messages, one per paragraph, each as soon as it is
 * complete; the paragraph still being written rides along as `typing`.
 */

/** The slice of a session event this fold reads (shared/protocol/wire.ts, copied: desktop can't import outside src/). */
export type DmEvent =
  | { kind: 'local_user'; text: string; from?: string; fromSession?: string; report?: true; job?: unknown }
  | { kind: 'sdk'; message: SdkMessage }
  | { kind: 'error'; message: string }
  | { kind: 'notice'; text: string; thread?: string }
  | { kind: 'permission_request'; id: string; toolName: string; input?: Record<string, unknown>; title?: string; description?: string }
  | { kind: 'permission_resolved'; id: string }
  | { kind: 'subprocess' }

type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> }
export type SdkMessage = {
  type: string
  subtype?: string
  is_error?: boolean
  result?: string
  parent_tool_use_id?: string | null
  message?: { content?: Block[] | string }
  event?: { type: string; delta?: { type: string; text?: string } }
}

export type Origin = 'mini' | 'report' | 'app'

export type MiniOut =
  /** A turn the window shows has begun. `ask` is the user's line for a mini turn. */
  | { type: 'turn'; turn: number; origin: Origin; ask: string }
  /** The paragraph being written now ('' clears it). */
  | { type: 'typing'; turn: number; text: string }
  /** One finished message. `report`: a thread's own line, shown because Junior stayed quiet about it. */
  | { type: 'say'; turn: number; text: string; tone: 'reply' | 'report' | 'error' }
  /** What Junior is doing right now, one short line. */
  | { type: 'status'; turn: number; text: string }
  | { type: 'done'; turn: number; said: number }

/** What a woken DM replies when nothing needs the user (core/junior/thread-wake.ts QUIET_REPLY). */
const QUIET = '(quiet)'
/** How long a thread's report line waits for Junior's own word on it before it is shown as is. */
export const REPORT_HOLD_MS = 45_000
/** How long the mini chat waits for the daemon to echo a line it sent. */
const ECHO_MS = 30_000

/** A reply cut at its blank lines; a fenced block stays whole. A copy of core/junior/messages.ts splitParagraphs. */
export function splitParagraphs(text: string): string[] {
  const out: string[] = []
  let cur: string[] = []
  let fenced = false
  const flush = () => {
    const s = cur.join('\n').replace(/\s+$/, '')
    if (s.trim()) out.push(s)
    cur = []
  }
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    if (!fenced && !line.trim()) flush()
    else cur.push(line)
  }
  flush()
  return out
}

/** Whether the text ends inside a paragraph (so its last message may still grow). */
function openEnded(text: string): boolean {
  let fenced = false
  for (const line of text.split('\n')) if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
  return fenced || !/\n\s*\n\s*$/.test(text)
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** One short line for a tool call: what Junior is doing, in the user's words. */
export function statusOf(name: string, input: Record<string, unknown> = {}): string {
  // mcp__<server>__<tool>; a server's name may hold single underscores (claude_ai_Slack).
  const parts = name.startsWith('mcp__') ? name.split('__') : []
  const server = parts[1] ?? ''
  const tool = parts.length > 2 ? parts.slice(2).join('__') : name
  if (tool === 'start_session') {
    const sessions = Array.isArray(input.sessions) ? (input.sessions as Record<string, unknown>[]) : []
    const first = sessions[0]
    const title = first ? str(first.title) || str(first.name) : ''
    const who = first ? str(first.agent) : ''
    if (sessions.length > 1) return `Starting ${sessions.length} threads…`
    return title ? `Handing it to ${who || 'a thread'}: ${cut(title, 48)}` : 'Starting a thread…'
  }
  if (tool === 'message_session') return `Messaging ${cut(str(input.name) || 'a thread', 40)}…`
  if (tool === 'read_session' || tool === 'list_sessions') return 'Checking on its threads…'
  if (tool === 'list_work_items' || tool === 'get_work_item') return 'Looking through your inbox…'
  if (tool === 'get_today' || tool === 'add_to_today' || tool === 'remove_from_today') return "Looking at today's plan…"
  if (tool === 'remember' || tool === 'pin_note' || tool === 'propose_learning') return 'Noting that down…'
  if (tool === 'read_memory' || tool === 'read_work_log' || tool === 'list_pins') return 'Checking its notes…'
  if (tool === 'draft_job' || tool === 'try_job') return 'Drafting a job…'
  if (/artifact/.test(tool)) return 'Working on a document…'
  if (/work_item/.test(tool)) return 'Updating your inbox…'
  const hay = `${server} ${tool}`.toLowerCase()
  if (/slack/.test(hay)) return 'Checking Slack…'
  if (/github|pull_request|\bpr\b/.test(hay)) return 'Checking GitHub…'
  if (/linear/.test(hay)) return 'Checking Linear…'
  if (/jira|atlassian|confluence/.test(hay)) return 'Checking Jira…'
  if (/sentry|pagerduty|rollbar/.test(hay)) return 'Checking alerts…'
  if (/browser/.test(hay)) return 'Looking at a page…'
  if (name === 'Read' || name === 'Grep' || name === 'Glob') return 'Reading files…'
  if (name === 'WebSearch' || name === 'WebFetch') return 'Searching the web…'
  if (name === 'ToolSearch') return 'Finding the right tool…'
  if (name === 'AskUserQuestion') return 'Has a question for you…'
  if (server && server !== 'junior') return `Using ${cut(server.replace(/^claude_ai_/, '').replace(/[_-]+/g, ' '), 30)}…`
  return 'Working…'
}

/** What a prompt asks, in one line. */
export function needsText(toolName: string, input: Record<string, unknown>, title?: string, description?: string): string {
  if (toolName === 'AskUserQuestion') {
    const qs = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : []
    const q = qs[0] ? str(qs[0].question) : ''
    if (q) return qs.length > 1 ? `${q} (and ${qs.length - 1} more)` : q
    return 'Junior has a question for you.'
  }
  return title || description || `Junior wants to use ${toolName.replace(/^mcp__.+?__/, '').replace(/_/g, ' ')} and waits for your OK.`
}

type Turn = { id: number; origin: Origin; shown: boolean; live: string; emitted: number; said: number; typing: string }

export class MiniFold {
  private turn: Turn | null = null
  private seq = 0
  /** Lines the mini chat sent that the daemon hasn't echoed yet. */
  private pending: { text: string; at: number }[] = []
  /** A thread's report line, held for Junior's own word on it. */
  private held: { text: string; at: number }[] = []

  constructor(private readonly out: (e: MiniOut) => void) {}

  /** The mini chat sent this line: its echo opens a turn the window shows. */
  sent(text: string, now: number): void {
    this.pending = [...this.pending.filter((p) => now - p.at < ECHO_MS), { text: text.trim(), at: now }]
  }

  /** The line never reached the daemon: don't mistake a later message for it. */
  unsent(text: string): void {
    const i = this.pending.findIndex((p) => p.text === text.trim())
    if (i >= 0) this.pending.splice(i, 1)
  }

  event(ev: DmEvent, now: number): void {
    switch (ev.kind) {
      case 'local_user':
        return this.open(ev, now)
      case 'notice':
        return this.notice(ev.text, now)
      case 'error':
        if (this.turn?.shown) {
          this.out({ type: 'say', turn: this.turn.id, text: ev.message, tone: 'error' })
          this.turn.said++
          this.close()
        }
        return
      // Prompts are the link's (mini-link.ts): any session's prompt waits on the user, not only the DM's.
      case 'sdk':
        return this.sdk(ev.message, now)
      default:
        return
    }
  }

  /** Report lines whose wake never came, or came and said nothing. Call it now and then. */
  expire(now: number): void {
    if (!this.held.length || this.turn?.origin === 'report') return
    const due = this.held.filter((h) => now - h.at >= REPORT_HOLD_MS)
    if (!due.length) return
    this.held = this.held.filter((h) => now - h.at < REPORT_HOLD_MS)
    this.report(due.map((d) => d.text))
  }

  private open(ev: Extract<DmEvent, { kind: 'local_user' }>, now: number): void {
    // A turn that never closed (the daemon restarted mid-reply): close it before the next.
    if (this.turn) this.close()
    let origin: Origin = 'app'
    if (ev.report) origin = 'report'
    else if (!ev.from && !ev.fromSession && !ev.job) {
      const i = this.pending.findIndex((p) => p.text === ev.text.trim() && now - p.at < ECHO_MS)
      if (i >= 0) {
        this.pending.splice(i, 1)
        origin = 'mini'
      }
    }
    const turn: Turn = { id: ++this.seq, origin, shown: origin !== 'app', live: '', emitted: 0, said: 0, typing: '' }
    this.turn = turn
    // A report's turn is announced only once it has something to say.
    if (origin === 'mini') this.out({ type: 'turn', turn: turn.id, origin, ask: ev.text })
  }

  private notice(text: string, now: number): void {
    // "… is waiting on you in "…"." is a thread's prompt: the link shows the prompt itself.
    if (/ is waiting on you in "/.test(text)) return
    // "Reviewer replied in "…": …" is a thread's report (core/junior/threads.ts threadReportLine).
    if (/ replied in "/.test(text)) {
      this.held.push({ text, at: now })
      return
    }
    // Anything else right after the mini chat's own line is about that line ("Not sent: …").
    if (this.pending.some((p) => now - p.at < 5000)) this.out({ type: 'say', turn: this.seq, text, tone: 'error' })
  }

  private sdk(m: SdkMessage, _now: number): void {
    const t = this.turn
    if (!t || !t.shown) return
    // A subagent's stream is not Junior talking.
    if (m.parent_tool_use_id) return
    if (m.type === 'stream_event') {
      const d = m.event?.type === 'content_block_delta' ? m.event.delta : undefined
      if (d?.type !== 'text_delta' || !d.text) return
      t.live += d.text
      this.flow(t, false)
      return
    }
    if (m.type === 'assistant') {
      const content = Array.isArray(m.message?.content) ? m.message.content : []
      for (const b of content) {
        if (b.type === 'text' && typeof b.text === 'string') {
          // The committed block is the whole truth: whatever the stream hasn't shown of it goes out now.
          t.live = b.text
          this.flow(t, true)
          t.live = ''
          t.emitted = 0
        } else if (b.type === 'tool_use' && b.name) {
          this.announce(t)
          this.out({ type: 'status', turn: t.id, text: statusOf(b.name, b.input ?? {}) })
        }
      }
      return
    }
    if (m.type === 'result') {
      if (t.live) this.flow(t, true)
      if (m.is_error && !t.said) this.say(t, str(m.result) || 'That turn ended with an error.', 'error')
      this.close()
    }
  }

  /** Send out the paragraphs that are complete; the open one rides as `typing`. */
  private flow(t: Turn, final: boolean): void {
    const parts = splitParagraphs(t.live)
    const open = !final && openEnded(t.live)
    const complete = open ? parts.slice(0, -1) : parts
    for (let i = t.emitted; i < complete.length; i++) this.say(t, complete[i], 'reply')
    t.emitted = Math.max(t.emitted, complete.length)
    const typing = open ? (parts[parts.length - 1] ?? '') : ''
    // "(quiet)" is never shown, not even half-written.
    const shown = QUIET.startsWith(typing.trim().toLowerCase()) ? '' : typing
    if (shown !== t.typing) {
      if (shown) this.announce(t)
      t.typing = shown
      this.out({ type: 'typing', turn: t.id, text: shown })
    }
  }

  private say(t: Turn, text: string, tone: 'reply' | 'error'): void {
    if (text.trim().toLowerCase() === QUIET) return
    this.announce(t)
    if (t.typing) {
      t.typing = ''
      this.out({ type: 'typing', turn: t.id, text: '' })
    }
    t.said++
    this.out({ type: 'say', turn: t.id, text, tone })
  }

  /** A report's turn shows up only when it speaks. */
  private announced = new Set<number>()
  private announce(t: Turn): void {
    if (t.origin !== 'report' || this.announced.has(t.id)) return
    this.announced.add(t.id)
    this.out({ type: 'turn', turn: t.id, origin: 'report', ask: '' })
  }

  private close(): void {
    const t = this.turn
    if (!t) return
    this.turn = null
    if (!t.shown) return
    if (t.typing) this.out({ type: 'typing', turn: t.id, text: '' })
    if (t.origin === 'report') {
      // Junior spoke for the reports it was woken with: their own lines are not needed. Quiet: they are the news.
      const held = this.held.map((h) => h.text)
      this.held = []
      if (!t.said && held.length) return this.report(held)
      if (!t.said) return
    }
    this.out({ type: 'done', turn: t.id, said: t.said })
  }

  private report(lines: string[]): void {
    const id = ++this.seq
    this.out({ type: 'turn', turn: id, origin: 'report', ask: '' })
    for (const text of lines) this.out({ type: 'say', turn: id, text, tone: 'report' })
    this.out({ type: 'done', turn: id, said: lines.length })
  }
}
