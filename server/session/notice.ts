import type { SessionEvent } from '../../shared/protocol.js'
import type { WorkspaceRuntime } from '../workspace/runtime.js'
import { broadcast } from '../ws/send.js'

/**
 * A line Junior writes into a session's transcript itself (a `notice`): through
 * the live session when one is up, else appended to its log and broadcast.
 * `thread`: the thread the line opens (a job run's line in Junior's DM).
 */
export async function sessionNotice(rt: WorkspaceRuntime, sessionId: string, text: string, thread?: string): Promise<void> {
  const live = rt.live.get(sessionId)
  if (live) return live.notice(text, thread)
  const seq = (await rt.store.events.lastSeq(sessionId)) + 1
  const event: SessionEvent = { kind: 'notice', text, ...(thread ? { thread } : {}) }
  await rt.store.events.append(sessionId, seq, event)
  broadcast(rt, { type: 'session_event', sessionId, event, at: Date.now() })
}
