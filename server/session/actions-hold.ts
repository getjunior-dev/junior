import { randomUUID } from 'node:crypto'
import type { StoredSession } from '../../core/store/types.js'
import { type RoleFence, roleFenceDecision } from '../../core/sessions/role-fence.js'
import type { ToolVeto, VetoDecision } from '../providers/types.js'
import { log } from '../log.js'
import { type ActionMove, canonJson, heldEntry, heldRecord, holdable, isArgsObject, move, queuedMessage, sendDelay } from '../../core/actions/queue.js'
import { type BranchScope, cdTargets, needsBranch, selfApproval, shellVerdict } from '../../core/actions/policy.js'
import { currentBranch } from '../git.js'
import { defaultBranch } from '../worktrees.js'
import { taskRunVerdict } from '../../core/babysit/policy.js'
import { joinHeldCall, recordFor } from '../../core/actions/track.js'
import { destructiveTool, type SortedAction, unsortedAction } from '../../core/actions/sort.js'
import { shortActionId } from '../../core/actions/view.js'
import type { ActionRecord } from '../../core/actions/types.js'
import type { ActionVerb } from '../../shared/protocol.js'
import { browserGateFor, WorkspaceRuntime } from '../workspace/runtime.js'
import { actionContext, actionsChanged, sortForWorkspace, toolHints } from './actions-record.js'
import { errText } from '../errors.js'
import { invalidateInbox } from '../ws/send.js'
import { deliverSendBack, dispatchAction } from './actions-send.js'
import { protectedEdit, protectedReason } from '../../core/work/contract-apply.js'
import { readRepoContract } from '../repo-contract.js'
import os from 'node:os'
import path from 'node:path'
import { vouchCommand, type VouchScope } from '../../core/actions/vouch.js'
import { workspaceDir } from '../workspaces.js'
import { sessionNotice } from './notice.js'

// One policy (core/actions/policy.ts): in a chat, a job run or a task run, a send goes out on its own and is recorded (a Sent card, a
// line in Junior's log). Only a call that destroys work waits for the user:
// in a chat it asks (the permission card); in a run nobody watches it is held
// (core/actions/queue.ts): the agent is told "queued as #a1b2c3", and the call
// waits on a card for approve / edit / send back / reject. An approved one
// goes out through a headless one-tool run fenced to the approved args: the
// daemon never calls an MCP server itself.

/** The model that sends approved actions: cheap, and it only copies JSON into one call. */
export const DISPATCH_MODEL = 'haiku'
/** A dispatch run that hasn't finished by now is stopped (and, if the call was let through, marked unknown). */
export const DISPATCH_TIMEOUT_MS = 3 * 60_000

/** Every Claude chat: someone can answer a permission card there. */
const chatHoldsSends = (row: StoredSession): boolean => row.provider === 'claude' && row.kind === 'chat'

/** Does the policy judge this session's calls? Chats, job runs and task runs. */
const holdsActions = (rt: WorkspaceRuntime, row: StoredSession): boolean =>
  row.provider === 'claude' && (row.kind === 'job-run' || rt.taskRuns.has(row.id) || chatHoldsSends(row))

/** The branch a session's shell is on and the repo's default one: what a force push is judged against. */
async function branchScope(cwd: string): Promise<BranchScope> {
  const [current, def] = await Promise.all([currentBranch(cwd), defaultBranch(cwd).catch(() => null)])
  return { current, defaultBranch: def }
}

/** The session folder's scope, plus each folder the command cds into: `cd <worktree> && git push -f` is judged on that worktree's branch. */
async function commandScope(cwd: string, command: string): Promise<BranchScope> {
  const dirs = cdTargets(command)
  const [here, ...there] = await Promise.all([branchScope(cwd), ...dirs.map((d) => branchScope(d.startsWith('~/') ? path.join(os.homedir(), d.slice(2)) : d))])
  // A folder that isn't a checkout has no branch: leave it out, and the cd counts as unknown.
  const known = dirs.flatMap((d, i) => (there[i].current ? [[d, there[i]] as const] : []))
  return known.length ? { ...here, dirs: new Map(known) } : here
}

/**
 * The role fence a session runs under (core/sessions/role-fence.ts), or null:
 * a brief is read-only.
 */
function roleFenceOf(row: StoredSession): RoleFence | null {
  if (row.kind === 'brief') return { write: false, role: 'brief' }
  // A session the retired goals engine started: read-only if anything revives it.
  if (row.kind === 'goal') return { write: false, role: 'lead' }
  return null
}

/**
 * What the hold knows about the call besides its name and args: the call's id,
 * and the servers its session registered in-process (core/actions/own.ts
 * ownServersOf). Only those count as Junior's own; a user's server named
 * `browser` or `task` is sorted like any other.
 */
export type HoldContext = { toolUseId?: string; own: ReadonlySet<string> }

/**
 * A session's PreToolUse veto: its role fence first, then the hold. None for a
 * session with neither. `own`: the servers it registered in-process.
 */
export function sessionVeto(rt: WorkspaceRuntime, row: StoredSession, own: ReadonlySet<string>): { veto?: ToolVeto } {
  const fence = roleFenceOf(row)
  const chat = row.kind === 'chat' && row.provider === 'claude'
  if (!fence && !chat && !holdsActions(rt, row)) return {}
  return {
    veto: async (toolName, input, ctx) => {
      const d = fence ? roleFenceDecision(fence, toolName, input) : { allow: true as const }
      if (!d.allow) {
        log('info', 'fence', `refused ${toolName} in a read-only session: ${d.reason}`, { session: row.id, workspace: rt.meta.id })
        return d
      }
      if (toolName === 'Bash' && isArgsObject(input) && selfApproval(String(input.command ?? ''))) {
        log('info', 'actions', 'refused a command that approves through junior’s API', { session: row.id, workspace: rt.meta.id })
        return { allow: false, reason: 'Only the user approves held calls, in the app.' }
      }
      // The browser on a signed-in site: a commit click asks, a password is refused (server/browser/gate.ts).
      const gate = await browserGateFor(row, { mode: 'chat' })(toolName, input)
      if (gate) return gate
      return holdIfAction(rt, row, toolName, input, { ...(ctx?.toolUseId ? { toolUseId: ctx.toolUseId } : {}), own })
    },
  }
}

/**
 * The veto a judged session gets. A send runs (the record says it went out
 * without asking); a call that destroys work, or one only the shell knows,
 * asks in a chat and is held in a run nobody watches ("queued as #…"). A held
 * command is sent from the session's folder. Everything else passes.
 */
export async function holdIfAction(rt: WorkspaceRuntime, row: StoredSession, toolName: string, input: unknown, ctx: HoldContext): Promise<VetoDecision> {
  if (!holdsActions(rt, row)) return { allow: true }
  const guarded = await protectedPathVeto(rt, row, toolName, input)
  if (guarded) return guarded
  if (!holdable(toolName)) return { allow: true }
  const args = isArgsObject(input) ? input : {}
  // A thread Junior started (from its DM or a routine) works while you're away: what destroys work is held, and the thread carries on.
  // Only a chat you started asks and waits for you.
  const watched = chatHoldsSends(row) && !rt.taskRuns.has(row.id) && !row.startedBy
  const sort = sortForWorkspace(rt, ctx.own)
  // A babysit task's shell (core/babysit/policy.ts): pushes only to its PR's branch, and none from a read-only task.
  const taskRun = rt.taskRuns.get(row.id)
  if (taskRun && toolName === 'Bash') {
    let v
    try {
      v = taskRunVerdict(String(args.command ?? ''), taskRun.scope, (part) => sort('Bash', { command: part }))
    } catch {
      v = { verdict: 'allow' as const }
    }
    if (v.verdict === 'refuse') {
      log('info', 'tasks', `refused in a task session: ${v.reason}`, { session: row.id, workspace: rt.meta.id })
      return { allow: false, reason: v.reason }
    }
  }
  // Why this call waits for the user, or null when it may run.
  let waits: { why: string; sorted: SortedAction } | null = null
  if (toolName === 'Bash') {
    const command = String(args.command ?? '')
    let v: ReturnType<typeof shellVerdict>
    try {
      const scope = needsBranch(command) ? await commandScope(row.cwd, command) : { current: null, defaultBranch: null }
      v = shellVerdict(command, scope, (part) => sort('Bash', { command: part }))
    } catch (err) {
      log('warn', 'actions', `could not judge a command against the policy, asking: ${errText(err)}`, { session: row.id, workspace: rt.meta.id })
      v = { verdict: 'unknown' }
    }
    if (v.verdict === 'local') return { allow: true }
    if (v.verdict === 'send') return sentWithoutAsking(taskRun)
    // Junior's own mess (core/actions/vouch.ts): a scratch folder, build cache, a worktree it made. It clears it without asking you.
    // A routine's shell stays fenced to reads.
    if (v.verdict === 'destroys' && row.kind !== 'job-run') {
      const j = vouchCommand(command, vouchScope(rt, row))
      if (j.ok) {
        log('info', 'actions', `Junior allowed a command: ${j.why}`, { session: row.id, workspace: rt.meta.id })
        void sessionNotice(rt, row.id, `${rt.persona.name} let this run without asking you: ${j.why}.`).catch(() => {})
        return { allow: true, sure: `${rt.persona.name} allowed it: ${j.why}.` }
      }
    }
    const why = v.verdict === 'destroys' ? `This command ${v.why}` : 'Only the shell knows what this command runs'
    if (watched) {
      log('info', 'actions', `asked the user: ${why}`, { session: row.id, workspace: rt.meta.id })
      return { allow: false, ask: true, reason: `${why}, so it needs your OK.` }
    }
    // A job's shell is fenced to reads, and a held command needs the folder it ran in: refuse it.
    if (row.kind === 'job-run') return { allow: false, reason: `${why}. A routine run can't wait for the user's OK: report it instead.` }
    waits = { why, sorted: unsortedAction(toolName, args) }
  } else {
    if (!toolName.startsWith('mcp__')) return { allow: true }
    let sorted: SortedAction | null
    try {
      sorted = sort(toolName, args)
    } catch (err) {
      // Fail closed: a call we can't judge waits for the user, like a destructive one.
      log('warn', 'actions', `could not sort a call, it waits: ${errText(err)}`, { session: row.id, tool: toolName, workspace: rt.meta.id })
      sorted = unsortedAction(toolName, args)
      waits = { why: 'Junior could not tell what this call does', sorted }
    }
    if (!sorted) return { allow: true }
    // A read-only task (a first pass, an answer's draft, a plan) sends nothing: it hands in.
    if (taskRun?.scope.readOnly) {
      log('info', 'tasks', `refused a send in a read-only task: ${sorted.summary}`, { session: row.id, workspace: rt.meta.id })
      return { allow: false, reason: 'This task is read-only: nothing is sent from here. Hand in with your submit tool.' }
    }
    const destroys = destructiveTool(toolName, toolHints(rt, toolName), ctx.own)
    if (destroys) waits = { why: `This call ${destroys}`, sorted }
    if (!waits) return sentWithoutAsking(taskRun)
    if (watched) return { allow: false, ask: true, reason: `${waits.why}, so it needs your OK.` }
  }
  return holdForUser(rt, row, toolName, args, waits.sorted, ctx)
}

/** What counts as Junior's own to throw away, for this session: the temp dirs and the workspace's worktrees. */
export function vouchScope(rt: WorkspaceRuntime, row: StoredSession): VouchScope {
  const tmp = os.tmpdir()
  return {
    cwd: row.cwd,
    scratch: [...new Set(['/tmp', '/private/tmp', tmp, tmp.startsWith('/var/') ? `/private${tmp}` : tmp])],
    owned: [path.join(workspaceDir(rt.meta.id), 'worktrees')],
    home: os.homedir(),
  }
}

/** A send the policy lets out on its own: the record says so (core/actions/track.ts allowedBy). */
const sentWithoutAsking = (taskRun: unknown): VetoDecision => ({ allow: true, sure: taskRun ? 'Sent without asking, from the task.' : 'Sent without asking: every send goes out and is logged.' })

/** File a destructive call from a run nobody watches as a held card, and tell the agent it is queued. */
function holdForUser(rt: WorkspaceRuntime, row: StoredSession, toolName: string, args: Record<string, unknown>, sorted: SortedAction, ctx: HoldContext): VetoDecision {
  // The same call with the same args, still waiting: name the action already filed.
  const key = `${row.id}\u0000${toolName}\u0000${canonJson(args)}`
  const dup = rt.heldCalls.get(key)
  if (dup) {
    // The repeat is the same action: its call joins the record already waiting, so no second row appears.
    const again = ctx.toolUseId
    if (again) {
      void onActionChain(rt, () => joinHeldCall(rt.store.actions, row.id, again, dup))
        .then(() => actionsChanged(rt, new Set([row.id])))
        .catch((err) => log('warn', 'actions', `could not join a repeated held call: ${errText(err)}`, { session: row.id, workspace: rt.meta.id }))
    }
    return { allow: false, reason: queuedMessage(dup) }
  }
  const toolUseId = ctx.toolUseId || `held-${randomUUID()}`
  const id = `${row.id}:${toolUseId}`
  rt.heldCalls.set(key, id)
  const now = Date.now()
  const base = recordFor(actionContext(rt, row), toolUseId, toolName, args, sorted, now)
  void onActionChain(rt, async () => {
    // The call's message may have been recorded as an attempt already: hold that record.
    const existing = await rt.store.actions.byCall(row.id, toolUseId)
    const rec = heldRecord(existing ?? base, args, now)
    await rt.store.actions.put(rec)
    await rt.store.actions.addHistory(heldEntry(rec, args, now))
    log('info', 'actions', `held for approval: ${rec.summary} (#${shortActionId(rec.id)})`, { session: row.id, action: rec.id, tool: toolName, workspace: rt.meta.id })
  })
    .then(() => {
      actionsChanged(rt, new Set([row.id]))
      invalidateInbox(rt)
    })
    .catch((err) => log('warn', 'actions', `could not hold an action: ${errText(err)}`, { session: row.id, workspace: rt.meta.id }))
  return { allow: false, reason: queuedMessage(id) }
}

/** The tools whose calls can change a file: only these are checked against the repo's protected paths. */
const MAY_EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash'])

/**
 * The repo contract's protected paths (core/work/contract.ts): an edit to one
 * asks in a chat and is refused in a job or task run, where nobody is there to
 * answer. The contract is read from the repo the session's folder sits in.
 * A contract that can't be read protects nothing: the edit is left to the
 * other checks, as it was before the repo had a contract.
 */
export async function protectedPathVeto(rt: WorkspaceRuntime, row: StoredSession, toolName: string, input: unknown): Promise<VetoDecision | null> {
  if (!MAY_EDIT.has(toolName) || !row.cwd) return null
  const ask = row.kind === 'chat' && !rt.taskRuns.has(row.id)
  try {
    const { root, contract } = await readRepoContract(row.cwd)
    const hit = protectedEdit(contract, root, row.cwd, toolName, input)
    if (!hit) return null
    log('info', 'contract', `${ask ? 'asked about' : 'refused'} an edit to protected ${hit.path} (${hit.glob})`, { session: row.id, tool: toolName, workspace: rt.meta.id })
    return { allow: false, reason: protectedReason(hit, ask), ...(ask ? { ask: true } : {}) }
  } catch (err) {
    log('warn', 'contract', `could not check an edit against the repo contract: ${errText(err)}`, { session: row.id, workspace: rt.meta.id })
    return null
  }
}

/** Run `fn` on the workspace's action chain, after every write queued before it, before any after. */
export function onActionChain<T>(rt: WorkspaceRuntime, fn: () => Promise<T>): Promise<T> {
  const run = rt.actionChain.then(fn)
  rt.actionChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** A held call that left the queue: an agent repeating it is a new action from now on. */
function forgetHeld(rt: WorkspaceRuntime, actionId: string): void {
  for (const [k, id] of rt.heldCalls) if (id === actionId) rt.heldCalls.delete(k)
}

/**
 * One move on a queued action (core/actions/queue.ts `move`), stored with its
 * history line. The effects that follow a move, a send timer, notes to the
 * drafting session, the inbox's "my turn", are the caller's.
 */
export async function moveAction(rt: WorkspaceRuntime, id: string, m: ActionMove, now = Date.now()): Promise<ActionRecord> {
  const next = await onActionChain(rt, async () => {
    const rec = await rt.store.actions.get(id)
    if (!rec) throw new Error('no such action')
    const r = move(rec, m, now)
    if (!r.ok) throw new Error(r.error)
    await rt.store.actions.put(r.next)
    await rt.store.actions.addHistory(r.entry)
    return r.next
  })
  if (next.status !== 'needs_you') forgetHeld(rt, id)
  actionsChanged(rt, new Set([next.sessionId]))
  return next
}

/** Arm (or re-arm) the timer that sends an approved action at its time. */
export function armDispatch(rt: WorkspaceRuntime, rec: ActionRecord): void {
  disarmDispatch(rt, rec.id)
  if (rec.status !== 'scheduled') return
  const delay = sendDelay(rec, Date.now())
  if (delay === 0) {
    void dispatchAction(rt, rec.id)
    return
  }
  const t = setTimeout(() => {
    rt.actionTimers.delete(rec.id)
    void dispatchAction(rt, rec.id)
  }, delay + 50)
  t.unref()
  rt.actionTimers.set(rec.id, t)
}

export function disarmDispatch(rt: WorkspaceRuntime, id: string): void {
  const t = rt.actionTimers.get(id)
  if (t) clearTimeout(t)
  rt.actionTimers.delete(id)
}

/** A user's verb on a queued action, with what follows it. */
export async function actionVerbOp(rt: WorkspaceRuntime, verb: ActionVerb, raw: unknown): Promise<ActionRecord> {
  const r = (raw ?? {}) as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  if (!id || id.length > 400) throw new Error('need the action id')
  let m: ActionMove
  switch (verb) {
    case 'approve': {
      if (r.args !== undefined && !isArgsObject(r.args)) throw new Error('args must be a JSON object')
      // Kept exactly as sent: the edited args are what goes out, word for word.
      m = r.args !== undefined ? { type: 'approve', args: r.args as Record<string, unknown> } : { type: 'approve' }
      break
    }
    case 'undo':
      m = { type: 'undo' }
      break
    case 'send-back': {
      if (typeof r.notes !== 'string' || !r.notes.trim()) throw new Error('send back needs notes: say what to change')
      m = { type: 'send_back', notes: r.notes }
      break
    }
    case 'reject': {
      if (r.reason !== undefined && typeof r.reason !== 'string') throw new Error('reason must be text')
      m = { type: 'reject', reason: typeof r.reason === 'string' ? r.reason : '' }
      break
    }
    case 'retry':
      m = { type: 'retry' }
      break
  }
  const next = await moveAction(rt, id, m)
  if (next.status === 'scheduled') armDispatch(rt, next)
  else disarmDispatch(rt, id)
  if (verb === 'send-back') void deliverSendBack(rt, next)
  if (verb !== 'retry') invalidateInbox(rt)
  log('info', 'actions', `${verb}: ${next.summary} (#${shortActionId(next.id)}) → ${next.status}`, { action: id, workspace: rt.meta.id })
  return next
}
