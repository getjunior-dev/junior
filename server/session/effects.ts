import type { PermissionUpdate } from '../providers/types.js'
import type { ToolEffect } from '../../shared/protocol.js'
import { READ_VERBS, wordsOf, WRITE_VERBS } from '../../core/actions/sort.js'

/**
 * A permission rule the SDK suggested, pinned to this session. Every variant
 * of PermissionUpdate carries a `destination`, so this is a blanket rewrite,
 * nothing an "Always allow" click produces may reach a settings file.
 */
export const sessionScoped = (u: PermissionUpdate): PermissionUpdate => ({ ...u, destination: 'session' })

// Effect classifier: the heart of 'gated' mode.
//
// Before a tool runs, we place it on a blast-radius scale (read / local-write /
// external-write) so 'gated' can wave through reads and still stop on anything
// that writes. Two rules keep it safe:
//   1. Unknown ⇒ write. Only a call we can *prove* is a read runs unattended;
//      everything else prompts, so a newly connected tool is gated by default.
//   2. Any write verb wins over any read verb. A connector call is a read only
//      when its name signals a read and signals no write, so a mutating tool
//      can never sneak through on a "get"/"list" substring.
// Classification is by tool *name*, per tool, never per MCP server: Slack read
// and Slack send share one connector but must land on opposite sides.

/** Built-in tools whose only effect is reading. */
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch'])
/** Our own MCP tools that only read (the inbox, the artifacts index), never prompt for these. */
/**
 * Starting and messaging other chats: local work, since each chat's own sends stay held. Never a prompt.
 * Pinning a note (and taking one off) only writes the workspace's pins.json: never a prompt either.
 * Nor does remember / forget: they write only Junior's own memory.md, which Junior keeps without asking.
 * Nor mark_blocked: it marks only this task's own state (server/session/task-ops.ts). Nor set_status: it only words the task's sidebar line.
 * Nor the channel tools: they write only the workspace's channels/ folder (server/channels.ts).
 */
export const SESSION_TOOLS = new Set(['mcp__junior__start_session', 'mcp__junior__message_session', 'mcp__junior__answer_thread', 'mcp__junior__pin_note', 'mcp__junior__unpin', 'mcp__junior__remember', 'mcp__junior__forget', 'mcp__junior__mark_blocked', 'mcp__junior__set_status', 'mcp__junior__create_channel', 'mcp__junior__update_channel', 'mcp__junior__channel_note'])
export const JUNIOR_READ_TOOLS = new Set([
  'mcp__junior__list_work_items',
  'mcp__junior__get_work_item',
  'mcp__junior__get_session_context',
  'mcp__junior__get_workspace',
  'mcp__junior__list_artifacts',
  'mcp__junior__read_artifact',
  'mcp__junior__get_today',
  'mcp__junior__get_focus_hours',
  // A dry run of the send policy (core/actions/check.ts): it reads, never sends or queues.
  'mcp__junior__check_send',
  // Other chats, by name (server/session/spawn-ops.ts): reading where they stand.
  'mcp__junior__read_session',
  'mcp__junior__list_sessions',
  // Pinned notes: reading the list.
  'mcp__junior__list_pins',
  // Junior's work log: reading what its threads reported.
  'mcp__junior__read_work_log',
  // Junior's memory: reading memory.md.
  'mcp__junior__read_memory',
  // Channels: reading the list.
  'mcp__junior__list_channels',
  // Learnings: proposing writes only a quiet note or a card. Only the user's Keep makes one stick.
  'mcp__junior__propose_learning',
])

// Verb tokens that mark a connector call's intent: READ_VERBS / WRITE_VERBS
// and wordsOf live in core/actions/sort.ts, which sorts outbound actions by
// the same words, so the prompt's effect and the Actions page never disagree.

export function classifyEffect(toolName: string): ToolEffect {
  // Our own inbox: reading it is harmless; every other junior tool writes local
  // SQLite (create/edit/upsert/resolve).
  if (JUNIOR_READ_TOOLS.has(toolName)) return 'read'
  if (toolName.startsWith('mcp__junior__')) return 'local-write'

  if (READ_TOOLS.has(toolName)) return 'read'
  // TodoWrite is the session's own scratch list. No effect past this session.
  if (toolName === 'TodoWrite') return 'read'

  // Connector (MCP) tools reach outside this machine unless they are plainly a
  // read. `mcp__<server>__<leaf>`: classify by the leaf's verbs (rule 2).
  if (toolName.startsWith('mcp__')) {
    const words = wordsOf(toolName.slice(toolName.lastIndexOf('__') + 2))
    const isRead = words.some((w) => READ_VERBS.has(w)) && !words.some((w) => WRITE_VERBS.has(w))
    return isRead ? 'read' : 'external-write'
  }

  // Everything else built in (Write/Edit/MultiEdit/NotebookEdit and Bash)
  // touches this machine. Bash can be read-only, but its command cannot be
  // classified safely from here, so it is a write and asks.
  return 'local-write'
}
