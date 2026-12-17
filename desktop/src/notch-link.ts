/**
 * The notch's line to the daemon: one WebSocket to a workspace's `/ws`, the
 * same socket the web UI uses, so nothing in the server is special-cased for
 * it. It finds Junior's DM, sends the line you said there, and turns what
 * comes back into the strip's messages (notch-fold.ts).
 *
 * Loopback with no Origin header counts as local in the daemon (server/remote.ts),
 * so there is no pairing. The socket is bound to one workspace at connect;
 * `retarget` reconnects when the window in front shows another.
 *
 * No Electron in here: scripts and tests can drive it under plain Node.
 */
import { NotchFold, needsText, type DmEvent, type NotchOut } from './notch-fold.js'

/** The slice of SessionSummary the notch reads (shared/protocol/session.ts). */
type Session = {
  id: string
  title: string
  status: 'starting' | 'idle' | 'running' | 'error'
  kind?: string
  agent?: string
  workflows?: number
  waiting?: boolean
  archived?: boolean
  teamRun?: { role?: string }
}

export type Face = { name: string; colour: string; shape: string }
export type Via = 'voice' | 'notch'

export type LinkEvent =
  | NotchOut
  | { type: 'online'; online: boolean; workspace: string }
  | { type: 'face'; face: Face }
  /** working: sessions at work now, Junior's DM aside. needs: what waits on you (the tab badge's number). */
  | { type: 'counts'; working: number; needs: number }
  /** A prompt in some session waits on the user. `mine`: it is in Junior's DM. */
  | { type: 'needs'; key: string; text: string; sessionId: string; title: string; mine: boolean }
  | { type: 'resolved'; key: string }

export type SendResult = { ok: true } | { ok: false; error: string }

type Deps = {
  port: number
  /** The workspace to talk to ('' = the daemon's default). Read at each connect. */
  workspace: () => string
  emit: (e: LinkEvent) => void
  now?: () => number
}

const RETRY_MIN_MS = 1500
const RETRY_MAX_MS = 15_000
const COUNTS_EVERY_MS = 30_000

export class NotchLink {
  private ws: WebSocket | null = null
  private open = false
  private stopped = false
  private retryMs = RETRY_MIN_MS
  private retryTimer: NodeJS.Timeout | undefined
  private countsTimer: NodeJS.Timeout | undefined
  private countsSoon: NodeJS.Timeout | undefined
  private expireTimer: NodeJS.Timeout | undefined
  private sessions: Session[] = []
  private workspace = ''
  private dmId = ''
  private name = 'Junior'
  private needs = 0
  private countsKey = ''
  /** A line sent before the DM existed: it rides create_session, and anything said after waits for the DM's id. */
  private creating: Promise<void> | null = null
  private created: (() => void) | null = null
  private fold: NotchFold
  private readonly now: () => number

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.fold = new NotchFold((e) => deps.emit(e))
  }

  start(): void {
    this.stopped = false
    this.connect()
    this.countsTimer = setInterval(() => void this.readCounts(), COUNTS_EVERY_MS)
    this.expireTimer = setInterval(() => this.fold.expire(this.now()), 5000)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.retryTimer)
    clearTimeout(this.countsSoon)
    clearInterval(this.countsTimer)
    clearInterval(this.expireTimer)
    this.ws?.close()
    this.ws = null
  }

  /** The window in front shows another workspace now: talk to that one. */
  retarget(): void {
    if (this.stopped || this.deps.workspace() === this.workspace) return
    this.ws?.close()
  }

  get online(): boolean {
    return this.open
  }

  /** Junior's DM, once known ('' before the first message ever sent). */
  get dm(): string {
    return this.dmId
  }

  /** Say one line to Junior. Resolves once it is on the wire, not when it is answered. */
  async send(text: string, via: Via): Promise<SendResult> {
    const line = text.trim()
    if (!line) return { ok: false, error: 'say something first' }
    if (this.creating) await Promise.race([this.creating, new Promise((r) => setTimeout(r, 8000))])
    if (!this.open || !this.ws) return { ok: false, error: `${this.name} isn’t answering. Is the server running?` }
    this.fold.sent(line, this.now())
    try {
      if (this.dmId) {
        this.ws.send(JSON.stringify({ type: 'user_message', sessionId: this.dmId, text: line, via }))
      } else {
        // No DM yet: the first message makes it (server/ws/connection.ts, `dm: true`).
        this.creating = new Promise<void>((r) => (this.created = r))
        this.ws.send(JSON.stringify({ type: 'create_session', title: this.name, cwd: '', firstMessage: line, dm: true, via }))
      }
      return { ok: true }
    } catch {
      this.fold.unsent(line)
      return { ok: false, error: `${this.name} isn’t answering. Is the server running?` }
    }
  }

  private connect(): void {
    if (this.stopped) return
    this.workspace = this.deps.workspace()
    const scope = this.workspace ? `?workspace=${encodeURIComponent(this.workspace)}` : ''
    let ws: WebSocket
    try {
      ws = new WebSocket(`ws://127.0.0.1:${this.deps.port}/ws${scope}`)
    } catch {
      return this.retry()
    }
    this.ws = ws
    ws.addEventListener('message', (e) => {
      if (this.ws !== ws) return
      try {
        this.frame(JSON.parse(String(e.data)) as Record<string, unknown>)
      } catch {
        // a frame this build doesn't understand
      }
    })
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return
      this.ws = null
      this.settleCreate()
      if (this.open) {
        this.open = false
        this.deps.emit({ type: 'online', online: false, workspace: this.workspace })
      }
      // A retarget closes the socket on purpose: reconnect at once.
      if (!this.stopped && this.deps.workspace() !== this.workspace) {
        this.dmId = ''
        this.connect()
      } else this.retry()
    })
    ws.addEventListener('error', () => {
      // 'close' follows and does the retry
    })
  }

  private retry(): void {
    if (this.stopped) return
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.connect(), this.retryMs)
    this.retryMs = Math.min(RETRY_MAX_MS, Math.round(this.retryMs * 1.6))
  }

  private settleCreate(): void {
    this.created?.()
    this.created = null
    this.creating = null
  }

  private frame(m: Record<string, unknown>): void {
    switch (m.type) {
      case 'hello': {
        this.open = true
        this.retryMs = RETRY_MIN_MS
        this.workspace = typeof m.workspaceId === 'string' ? m.workspaceId : this.workspace
        this.countsKey = ''
        this.setFace(m.persona)
        this.setSessions(m.sessions)
        this.deps.emit({ type: 'online', online: true, workspace: this.workspace })
        void this.readCounts()
        return
      }
      case 'sessions':
        this.setSessions(m.sessions)
        this.countsLater()
        return
      case 'session_created': {
        const s = m.session as Session | undefined
        if (s && s.kind === 'dm' && !s.agent) {
          this.dmId = s.id
          this.settleCreate()
        }
        return
      }
      case 'persona':
        this.setFace(m.persona)
        return
      case 'create_failed':
        if (this.creating) {
          this.settleCreate()
          this.deps.emit({ type: 'say', turn: 0, text: typeof m.message === 'string' ? m.message : 'That didn’t send.', tone: 'error' })
        }
        return
      case 'actions_changed':
      case 'inbox_changed':
        this.countsLater()
        return
      case 'session_event': {
        const sessionId = typeof m.sessionId === 'string' ? m.sessionId : ''
        const ev = m.event as DmEvent | undefined
        if (!sessionId || !ev || typeof ev !== 'object') return
        // A prompt anywhere in the workspace waits on the user, not only in the DM.
        if (ev.kind === 'permission_request') {
          const s = this.sessions.find((x) => x.id === sessionId)
          this.deps.emit({
            type: 'needs',
            key: ev.id,
            text: needsText(ev.toolName, ev.input ?? {}, ev.title, ev.description),
            sessionId,
            title: s?.title ?? '',
            mine: sessionId === this.dmId,
          })
          this.countsLater()
          return
        }
        if (ev.kind === 'permission_resolved') {
          this.deps.emit({ type: 'resolved', key: ev.id })
          this.countsLater()
          return
        }
        if (sessionId === this.dmId) this.fold.event(ev, this.now())
        return
      }
      default:
        return
    }
  }

  private setFace(raw: unknown): void {
    const p = raw as Partial<Face> | undefined
    if (!p || typeof p.name !== 'string') return
    this.name = p.name || 'Junior'
    this.deps.emit({ type: 'face', face: { name: this.name, colour: typeof p.colour === 'string' ? p.colour : '#a9cdfc', shape: typeof p.shape === 'string' ? p.shape : 'key' } })
  }

  private setSessions(raw: unknown): void {
    if (!Array.isArray(raw)) return
    this.sessions = raw as Session[]
    // Junior's own DM: kind 'dm' with no agent (core/junior/dms.ts findDm).
    const dm = this.sessions.find((s) => s.kind === 'dm' && !s.agent)
    if (dm && dm.id !== this.dmId) {
      this.dmId = dm.id
      this.settleCreate()
    }
    this.emitCounts()
  }

  private emitCounts(): void {
    // The strip itself shows the DM talking; "working" is everything else at work.
    const working = this.sessions.filter(
      (s) => s.id !== this.dmId && !s.archived && (s.status === 'running' || s.status === 'starting' || (s.workflows ?? 0) > 0),
    ).length
    // Every `sessions` frame lands here; the strip only hears a number that changed.
    const key = `${working}/${this.needs}`
    if (key === this.countsKey) return
    this.countsKey = key
    this.deps.emit({ type: 'counts', working, needs: this.needs })
  }

  private countsLater(): void {
    clearTimeout(this.countsSoon)
    this.countsSoon = setTimeout(() => void this.readCounts(), 400)
  }

  /** The same number the workspace tab's badge shows (GET /api/workspaces/needs-you). */
  private async readCounts(): Promise<void> {
    if (!this.open) return
    try {
      const res = await fetch(`http://127.0.0.1:${this.deps.port}/api/workspaces/needs-you`, { signal: AbortSignal.timeout(4000) })
      const out = (await res.json()) as { ok: boolean; counts?: Record<string, number> }
      if (!out.ok || !out.counts) return
      this.needs = out.counts[this.workspace] ?? 0
    } catch {
      // keep the last number
    }
    this.emitCounts()
  }
}
