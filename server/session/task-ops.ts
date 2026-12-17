/**
 * Tasks (.docs/v0.20.md decision 2): the two stored bits of a task's state.
 * Done is set by the user (Mark done / Reopen); blocked_on by the thread
 * itself (the junior MCP's mark_blocked) or by its subprocess ending on an
 * error. A new turn clears both (live-session.ts sendMessage). The state
 * itself is derived in core/junior/threads.ts.
 */
import type { StoredSession } from '../../core/store/types.js'
import { broadcastSessionList } from '../ws/send.js'
import type { WorkspaceRuntime } from '../workspace/runtime.js'

/** The longest reason line kept. */
const REASON_MAX = 160

export const clipReason = (s: string): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > REASON_MAX ? `${one.slice(0, REASON_MAX - 1).trimEnd()}…` : one
}

/** Mark a task done (now) or reopen it. */
export async function setThreadDone(rt: WorkspaceRuntime, row: StoredSession, done: boolean, now = Date.now()): Promise<void> {
  if (done === !!row.doneAt) return
  const at = done ? now : null
  await rt.store.sessions.setDone(row.id, at)
  if (at) row.doneAt = at
  else delete row.doneAt
  broadcastSessionList(rt)
}

/** Record what a task is blocked on (or clear it with null). */
export async function setThreadBlocked(rt: WorkspaceRuntime, row: StoredSession, reason: string | null): Promise<void> {
  const next = reason ? clipReason(reason) : null
  if ((row.blockedOn ?? null) === next) return
  await rt.store.sessions.setBlockedOn(row.id, next)
  if (next) row.blockedOn = next
  else delete row.blockedOn
  broadcastSessionList(rt)
}

/** A new turn starts: a done task reopens, and whatever it was blocked on is in the past. */
export async function threadTurnStarts(rt: WorkspaceRuntime, row: StoredSession): Promise<void> {
  if (row.doneAt) await setThreadDone(rt, row, false)
  if (row.blockedOn) await setThreadBlocked(rt, row, null)
}
